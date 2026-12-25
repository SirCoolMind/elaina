import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { AgyAskInput, AgyAskResult, AgyStatus } from '@proj-airi/stage-shared/agy'

import process from 'node:process'

import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { agyAsk, agyCancel, agyForgetSessions, agyGetStatus, agyOpenLogin } from '@proj-airi/stage-shared/agy'
import { app } from 'electron'

import { ask, isMissingConversation, isSignedIn, listModels, locateAgy, openLogin } from './cli'
import { AgyHistory, newMessages } from './history'
import { composeInstructions, composePrompt } from './prompt'

const NOT_INSTALLED = 'The Antigravity CLI (agy.exe) is not installed.'

/**
 * Answers chat requests with the official Antigravity CLI of the user.
 *
 * The CLI owns the account. This service only starts the program and reads its output, and never reads credentials.
 * Each chat session continues one CLI conversation, so a turn sends only the messages that the CLI does not know.
 */
export class AgyService {
  private readonly log = useLogg('agy').useGlobalConfig()
  private readonly running = new Map<string, AbortController>()
  /** The last turn of each session. A session runs one turn at a time, because its turns share one CLI conversation. */
  private readonly turns = new Map<string, Promise<unknown>>()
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
    this.running.get(requestId)?.abort()
  }

  async forget(sessionIds: string[]): Promise<void> {
    await this.history.remove(sessionIds)
  }

  async ask(input: AgyAskInput): Promise<AgyAskResult> {
    const controller = new AbortController()
    this.running.set(input.requestId, controller)
    const { sessionId } = input
    const previous = sessionId ? this.turns.get(sessionId) : undefined
    const turn = (previous ?? Promise.resolve()).catch(() => {}).then(() => {
      controller.signal.throwIfAborted()
      return this.runTurn(input, controller.signal)
    })
    if (sessionId)
      this.turns.set(sessionId, turn)
    try {
      return await turn
    }
    finally {
      this.running.delete(input.requestId)
      if (sessionId && this.turns.get(sessionId) === turn)
        this.turns.delete(sessionId)
    }
  }

  private async requirePath(): Promise<string> {
    const path = await locateAgy()
    if (!path)
      throw new Error(NOT_INSTALLED)
    return path
  }

  private async runTurn(input: AgyAskInput, signal: AbortSignal): Promise<AgyAskResult> {
    const path = await this.requirePath()
    // An empty directory keeps the files and the rules of other projects out of the conversation.
    const cwd = join(this.dataDirectory, 'agy-workspace')
    await mkdir(cwd, { recursive: true })

    const instructions = composeInstructions(input.system, input.tools)
    const instructionsHash = createHash('sha256').update(instructions).digest('hex')
    const thread = input.sessionId ? await this.history.get(input.sessionId) : undefined
    const added = thread?.conversation_id ? newMessages(thread.messages, input.messages) : undefined
    const startNew = () => ask(path, { prompt: composePrompt({ instructions, messages: input.messages }), model: input.model, cwd, signal })

    const startedAt = performance.now()
    let reply: Awaited<ReturnType<typeof ask>>
    if (thread?.conversation_id && added) {
      const prompt = composePrompt({
        instructions: thread.instructions_hash === instructionsHash ? undefined : instructions,
        messages: added,
      })
      try {
        reply = await ask(path, { prompt, conversationId: thread.conversation_id, model: input.model, cwd, signal })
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
    signal.throwIfAborted()
    this.log.withFields({ resumed: reply.conversationId === thread?.conversation_id, seconds: Math.round((performance.now() - startedAt) / 1000) }).log('The CLI replied.')

    if (input.sessionId) {
      const firstMessage = input.messages.find(message => message.role === 'user')?.text ?? ''
      await this.history.save({
        id: input.sessionId,
        conversation_id: reply.conversationId,
        model: reply.model ?? input.model,
        title: firstMessage.split('\n[Context]\n')[0].slice(0, 80),
        updated_at: Date.now(),
        instructions_hash: instructionsHash,
        messages: [...input.messages, { role: 'assistant', text: reply.text }],
      })
    }
    return { text: reply.text, model: reply.model ?? input.model, usage: reply.usage }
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
