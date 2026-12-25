import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { AgyAskInput, AgyAskResult, AgyMessage, AgyStatus } from '@proj-airi/stage-shared/agy'

import type { AgyReply } from './cli'

import process from 'node:process'

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { agyAsk, agyCancel, agyForgetSessions, agyGetStatus, agyOpenLogin } from '@proj-airi/stage-shared/agy'
import { app } from 'electron'

import { ask, isMissingConversation, isSignedIn, listModels, locateAgy, openLogin } from './cli'
import { AgyHistory, newMessages } from './history'
import { composeInstructions, composePrompt } from './prompt'
import { AgyToolServer } from './tool-server'
import { AgyTurn } from './turn'

/** The permissions of the tools that the CLI brings itself. The character must not reach files, commands, or the web with them. */
const BUILT_IN_TOOLS = ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)']
const NOT_INSTALLED = 'The Antigravity CLI (agy.exe) is not installed.'

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** The tool results at the end of a request. They answer the calls of a turn that waits. */
function trailingToolResults(messages: AgyMessage[]): AgyMessage[] {
  return messages.slice(messages.findLastIndex(message => message.role !== 'tool') + 1)
}

/**
 * Answers chat requests with the official Antigravity CLI of the user.
 *
 * The CLI owns the account. This service only starts the program and reads its output, and never reads credentials.
 * Each chat session continues one CLI conversation, so a turn sends only the messages that the CLI does not know.
 * The CLI calls the tools of the app through MCP. Its own file, command, and web tools are off.
 */
export class AgyService {
  private readonly log = useLogg('agy').useGlobalConfig()
  private readonly tools = new AgyToolServer()
  /** The turn that each request waits for. */
  private readonly running = new Map<string, AgyTurn>()
  /** The turns that did not end yet, also while they wait for a tool result. */
  private readonly open = new Set<AgyTurn>()
  /** The open turn of each session. A session runs one turn at a time, because its turns share one CLI conversation. */
  private readonly sessions = new Map<string, AgyTurn>()
  private readonly history: AgyHistory

  constructor(private readonly dataDirectory: string) {
    this.history = new AgyHistory(join(dataDirectory, 'assistant_history.json'))
  }

  async status(): Promise<AgyStatus> {
    const path = await locateAgy()
    if (!path)
      return { installed: false, signedIn: false, models: [], error: NOT_INSTALLED }
    try {
      if (!await isSignedIn(path))
        return { installed: true, signedIn: false, models: [] }
    }
    catch (error) {
      return { installed: true, signedIn: false, models: [], error: errorMessageFrom(error) }
    }
    try {
      return { installed: true, signedIn: true, models: await listModels(path) }
    }
    catch (error) {
      return { installed: true, signedIn: true, models: [], error: errorMessageFrom(error) }
    }
  }

  async login(): Promise<void> {
    await openLogin(await this.requirePath())
  }

  cancel(requestId: string): void {
    this.running.get(requestId)?.cancel()
  }

  async forget(sessionIds: string[]): Promise<void> {
    await this.history.remove(sessionIds)
  }

  async ask(input: AgyAskInput): Promise<AgyAskResult> {
    const results = trailingToolResults(input.messages)
    const paused = [...this.open].find(turn => results.some(result => turn.awaits(result.toolCallId)))
    const turn = paused ?? new AgyTurn()
    this.running.set(input.requestId, turn)
    try {
      if (paused)
        paused.resume(results)
      else
        await this.start(turn, input)
      const step = await turn.next()
      if ('call' in step)
        return { text: '', calls: [step.call] }
      turn.signal.throwIfAborted()
      await this.remember(input, step.reply)
      return { text: step.reply.text, model: step.reply.model ?? input.model, usage: step.reply.usage }
    }
    finally {
      this.running.delete(input.requestId)
    }
  }

  private async requirePath(): Promise<string> {
    const path = await locateAgy()
    if (!path)
      throw new Error(NOT_INSTALLED)
    return path
  }

  private async start(turn: AgyTurn, input: AgyAskInput): Promise<void> {
    const { sessionId } = input
    if (sessionId) {
      // A new message replaces a turn that still waits for a tool result, for example after the user pressed stop.
      this.sessions.get(sessionId)?.cancel()
      this.sessions.set(sessionId, turn)
    }
    this.open.add(turn)
    let release = async () => {}
    const end = async () => {
      this.open.delete(turn)
      if (sessionId && this.sessions.get(sessionId) === turn)
        this.sessions.delete(sessionId)
      await release()
    }
    try {
      const path = await this.requirePath()
      const workspace = await this.openWorkspace(turn, input)
      release = workspace.close
      turn.signal.throwIfAborted()
      turn.start(signal => this.run(path, input, { ...workspace.options, signal }), end)
    }
    catch (error) {
      await end()
      throw error
    }
  }

  /**
   * Prepares the directory where the CLI runs. It is empty except for the tools and the permissions of this turn, so the
   * files and the rules of other projects stay out of the conversation.
   */
  private async openWorkspace(turn: AgyTurn, input: AgyAskInput) {
    const name = createHash('sha256').update(input.sessionId ?? randomUUID()).digest('hex').slice(0, 16)
    const cwd = join(this.dataDirectory, 'agy-workspace', name)
    const settingsPath = join(cwd, 'permissions.json')
    const mcpPath = join(cwd, '.agents', 'mcp_config.json')
    await mkdir(join(cwd, '.agents'), { recursive: true })
    const hasTools = input.tools.length > 0
    await writeFile(settingsPath, JSON.stringify({ permissions: { allow: hasTools ? ['mcp(airi/*)'] : [], deny: hasTools ? BUILT_IN_TOOLS : [...BUILT_IN_TOOLS, 'mcp(*)'] } }))
    const server = hasTools ? await this.tools.open({ tools: input.tools, call: (tool, args) => turn.call(tool, args) }) : undefined
    if (server)
      await writeFile(mcpPath, JSON.stringify({ mcpServers: { airi: { serverUrl: server.url, timeoutSeconds: 3600 } } }))
    return {
      options: { cwd, settingsPath },
      close: async () => {
        server?.close()
        // A later turn of the session writes its own files, and the CLI can hold the directory for a moment.
        if (!input.sessionId)
          await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        else if (!this.sessions.has(input.sessionId))
          await rm(mcpPath, { force: true }).catch(() => {})
      },
    }
  }

  private async run(path: string, input: AgyAskInput, options: { cwd: string, settingsPath: string, signal: AbortSignal }): Promise<AgyReply> {
    const instructions = composeInstructions(input.system, input.tools)
    const thread = input.sessionId ? await this.history.get(input.sessionId) : undefined
    const added = thread?.conversation_id ? newMessages(thread.messages, input.messages) : undefined
    const startNew = () => ask(path, { ...options, prompt: composePrompt({ instructions, messages: input.messages }), model: input.model })

    const startedAt = performance.now()
    let reply: AgyReply
    if (thread?.conversation_id && added) {
      const prompt = composePrompt({
        instructions: thread.instructions_hash === hashOf(instructions) ? undefined : instructions,
        messages: added,
      })
      try {
        reply = await ask(path, { ...options, prompt, conversationId: thread.conversation_id, model: input.model })
      }
      catch (error) {
        if (!isMissingConversation(error))
          throw error
        // The user can delete a CLI conversation outside the app. The full conversation is still here.
        this.log.withError(error).warn('Cannot resume the CLI conversation. A new one starts with the full history.')
        reply = await startNew()
      }
    }
    else {
      reply = await startNew()
    }
    this.log.withFields({ resumed: reply.conversationId === thread?.conversation_id, seconds: Math.round((performance.now() - startedAt) / 1000) }).log('The CLI replied.')
    return reply
  }

  private async remember(input: AgyAskInput, reply: AgyReply): Promise<void> {
    if (!input.sessionId)
      return
    const firstMessage = input.messages.find(message => message.role === 'user')?.text ?? ''
    await this.history.save({
      id: input.sessionId,
      conversation_id: reply.conversationId,
      model: reply.model ?? input.model,
      title: firstMessage.split('\n[Context]\n')[0].slice(0, 80),
      updated_at: Date.now(),
      instructions_hash: hashOf(composeInstructions(input.system, input.tools)),
      // The pictures of tool results stay out of the file.
      messages: [...input.messages, { role: 'assistant' as const, text: reply.text }].map(({ role, text }) => ({ role, text })),
    })
  }
}

/** Registers the CLI service on the main IPC context. */
export function setupAgy(context: ReturnType<typeof createContext>['context']) {
  const service = new AgyService(join(process.env.LOCALAPPDATA ?? app.getPath('userData'), 'airi'))
  defineInvokeHandler(context, agyGetStatus, () => service.status())
  defineInvokeHandler(context, agyOpenLogin, () => service.login())
  defineInvokeHandler(context, agyAsk, input => service.ask(input))
  defineInvokeHandler(context, agyCancel, ({ requestId }) => service.cancel(requestId))
  defineInvokeHandler(context, agyForgetSessions, ({ sessionIds }) => service.forget(sessionIds))
}
