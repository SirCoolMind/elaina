import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { AgyAskChunk, AgyAskInput, AgyAskResult, AgyMessage, AgyStatus } from '@proj-airi/stage-shared/agy'

import type { AgyReply } from './cli'
import type { AgyProcess } from './process'
import type { TurnTools } from './tool-server'

import process from 'node:process'

import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler, defineStreamInvokeHandler, toStreamHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { agyAsk, agyCancel, agyForgetSessions, agyGetStatus, agyOpenLogin } from '@proj-airi/stage-shared/agy'
import { app } from 'electron'

import { ask, isMissingConversation, isSignedIn, listModels, locateAgy, openLogin } from './cli'
import { AgyHistory, newMessages } from './history'
import { openAgyProcess } from './process'
import { composeInstructions, composePrompt } from './prompt'
import { AgyToolServer } from './tool-server'
import { AgyTurn } from './turn'

/** The permissions of the tools that the CLI brings itself. The character must not reach files, commands, or the web with them. */
const BUILT_IN_TOOLS = ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)']
/** A process without messages ends after this time, because it holds memory. */
const IDLE_LIMIT_MS = 15 * 60_000
/** An idle process answers the next message of its chat sooner, but it holds memory, so only the newest ones stay. */
const MAX_IDLE = 2
const NOT_INSTALLED = 'The Antigravity CLI (agy.exe) is not installed.'

function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** The tool results at the end of a request. They answer the calls of a turn that waits. */
function trailingToolResults(messages: AgyMessage[]): AgyMessage[] {
  return messages.slice(messages.findLastIndex(message => message.role !== 'tool') + 1)
}

/** An open CLI process with the tools that it knows. */
interface Host {
  /** The session, the model, and the tools. A change of one needs a new process. */
  key: string
  process: AgyProcess
  /** The turn that receives the tool calls. A host without a turn is idle. */
  turn?: AgyTurn
  idleTimer?: NodeJS.Timeout
  close: () => Promise<void>
}

type OnText = (text: string) => void

/**
 * Answers chat requests with the official Antigravity CLI of the user.
 *
 * The CLI owns the account. This service only starts the program and reads its output, and never reads credentials.
 * Each chat session continues one CLI conversation, so a turn sends only the messages that the CLI does not know.
 * Each chat has its own process, so several chats can work at the same time, for example sub-chats. The processes of the
 * newest chats stay open, so the next answer starts sooner. A one-off request has its own process.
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
  /** What receives the words of each turn. Each request of a turn sets its own. */
  private readonly readers = new Map<AgyTurn, OnText>()
  private readonly history: AgyHistory
  /** The open process of each session. The session that was used last is at the end. */
  private readonly hosts = new Map<string, Host>()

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

  /** Ends all open processes. */
  async dispose(): Promise<void> {
    await Promise.all([...this.hosts.keys()].map(sessionId => this.closeHost(sessionId)))
  }

  private async closeHost(sessionId: string): Promise<void> {
    const host = this.hosts.get(sessionId)
    this.hosts.delete(sessionId)
    clearTimeout(host?.idleTimer)
    await host?.close()
  }

  /** Keeps the process of a session for its next message, and ends the idle processes that are too old. */
  private async rest(sessionId: string, host: Host): Promise<void> {
    if (this.hosts.get(sessionId) !== host)
      return
    host.idleTimer = setTimeout(() => void this.closeHost(sessionId), IDLE_LIMIT_MS)
    host.idleTimer.unref()
    const idle = [...this.hosts].filter(([, host]) => !host.turn).map(([sessionId]) => sessionId)
    await Promise.all(idle.slice(0, -MAX_IDLE).map(sessionId => this.closeHost(sessionId)))
  }

  async forget(sessionIds: string[]): Promise<void> {
    await this.history.remove(sessionIds)
  }

  async ask(input: AgyAskInput, onText: OnText = () => {}): Promise<AgyAskResult> {
    const results = trailingToolResults(input.messages)
    const paused = [...this.open].find(turn => results.some(result => turn.awaits(result.toolCallId)))
    const turn = paused ?? new AgyTurn()
    this.running.set(input.requestId, turn)
    // The words of this request only. A turn with tools has one request before and one after each call.
    let text = ''
    this.readers.set(turn, (delta) => {
      text += delta
      onText(delta)
    })
    try {
      if (paused)
        paused.resume(results)
      else
        await this.start(turn, input)
      const step = await turn.next()
      if ('call' in step)
        return { text, calls: [step.call] }
      turn.signal.throwIfAborted()
      const reply = { ...step.reply, text: text.trim() || step.reply.text }
      await this.remember(input, reply)
      return { text: text || reply.text, model: step.reply.model ?? input.model, usage: step.reply.usage }
    }
    finally {
      this.running.delete(input.requestId)
      if (turn.ended)
        this.readers.delete(turn)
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
      if (sessionId) {
        turn.start(signal => this.converse(path, sessionId, input, turn, signal), end)
        return
      }
      const workspace = await this.openWorkspace(input, (tool, args) => turn.call(tool, args))
      release = workspace.close
      turn.signal.throwIfAborted()
      const prompt = composePrompt({ instructions: composeInstructions(input.system, input.tools), messages: input.messages })
      turn.start(signal => ask(path, { ...workspace.options, prompt, model: input.model, signal }), end)
    }
    catch (error) {
      await end()
      throw error
    }
  }

  /**
   * Prepares the directory where the CLI runs. It is empty except for the tools and the permissions of this process, so the
   * files and the rules of other projects stay out of the conversation.
   */
  private async openWorkspace(input: AgyAskInput, call: TurnTools['call']) {
    const name = createHash('sha256').update(input.sessionId ?? randomUUID()).digest('hex').slice(0, 16)
    const cwd = join(this.dataDirectory, 'agy-workspace', name)
    const settingsPath = join(cwd, 'permissions.json')
    const mcpPath = join(cwd, '.agents', 'mcp_config.json')
    await mkdir(join(cwd, '.agents'), { recursive: true })
    const hasTools = input.tools.length > 0
    await writeFile(settingsPath, JSON.stringify({ permissions: { allow: hasTools ? ['mcp(airi/*)'] : [], deny: hasTools ? BUILT_IN_TOOLS : [...BUILT_IN_TOOLS, 'mcp(*)'] } }))
    const server = hasTools ? await this.tools.open({ tools: input.tools, call }) : undefined
    if (server)
      await writeFile(mcpPath, JSON.stringify({ mcpServers: { airi: { serverUrl: server.url, timeoutSeconds: 3600 } } }))
    return {
      options: { cwd, settingsPath },
      close: async () => {
        server?.close()
        // The CLI can hold the directory for a moment.
        if (!input.sessionId)
          await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        else
          await rm(mcpPath, { force: true }).catch(() => {})
      },
    }
  }

  /** Returns the open process of the session when it fits this request. Otherwise it ends that process and starts another one. */
  private async openHost(path: string, sessionId: string, input: AgyAskInput, conversationId: string | undefined, turn: AgyTurn): Promise<Host> {
    const key = hashOf(JSON.stringify([input.model, input.tools]))
    const current = this.hosts.get(sessionId)
    if (current && !current.process.ended && current.key === key && conversationId && current.process.conversationId === conversationId) {
      clearTimeout(current.idleTimer)
      current.turn = turn
      this.hosts.delete(sessionId)
      this.hosts.set(sessionId, current)
      return current
    }
    await this.closeHost(sessionId)
    const host: Partial<Host> = { key, turn }
    const workspace = await this.openWorkspace(input, (tool, args) => {
      if (!host.turn)
        throw new Error('No message waits for this tool.')
      return host.turn.call(tool, args)
    })
    const process = openAgyProcess(path, { ...workspace.options, model: input.model, conversationId })
    const opened = Object.assign(host, {
      process,
      close: async () => {
        process.close()
        await workspace.close()
      },
    }) as Host
    this.hosts.set(sessionId, opened)
    return opened
  }

  private async converse(path: string, sessionId: string, input: AgyAskInput, turn: AgyTurn, signal: AbortSignal): Promise<AgyReply> {
    const instructions = composeInstructions(input.system, input.tools)
    const thread = await this.history.get(sessionId)
    const added = thread?.conversation_id ? newMessages(thread.messages, input.messages) : undefined
    const startedAt = performance.now()
    const send = async (conversationId: string | undefined, prompt: string) => {
      const host = await this.openHost(path, sessionId, input, conversationId, turn)
      try {
        const reply = await host.process.ask(prompt, { signal, onText: delta => this.readers.get(turn)?.(delta) })
        return { ...reply, conversationId: reply.conversationId ?? host.process.conversationId }
      }
      finally {
        if (host.turn === turn)
          host.turn = undefined
        await this.rest(sessionId, host)
      }
    }
    const startNew = () => send(undefined, composePrompt({ instructions, messages: input.messages }))

    let reply: AgyReply
    if (thread?.conversation_id && added) {
      try {
        reply = await send(thread.conversation_id, composePrompt({
          instructions: thread.instructions_hash === hashOf(instructions) ? undefined : instructions,
          messages: added,
        }))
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
    if (!reply.text)
      throw new Error('The agy CLI returned an empty reply.')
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
  defineStreamInvokeHandler(context, agyAsk, toStreamHandler<AgyAskInput, AgyAskChunk>(async ({ payload, emit }) => {
    try {
      emit({ result: await service.ask(payload, delta => emit({ delta })) })
    }
    catch (error) {
      emit({ error: errorMessageFrom(error) ?? 'The agy CLI failed.' })
    }
  }))
  app.once('before-quit', () => void service.dispose())
  defineInvokeHandler(context, agyCancel, ({ requestId }) => service.cancel(requestId))
  defineInvokeHandler(context, agyForgetSessions, ({ sessionIds }) => service.forget(sessionIds))
}
