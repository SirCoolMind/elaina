import type { AgyMessage, AgyToolCall } from '@proj-airi/stage-shared/agy'

import type { AgyReply } from './cli'

import { randomUUID } from 'node:crypto'

/** The longest time that the CLI can work without a reply or a tool call. */
const WORK_LIMIT_MS = 180_000
/** The longest time that a tool call can wait for its result, for example for an answer of the user. */
const TOOL_LIMIT_MS = 30 * 60_000

/**
 * One run of the CLI, which can pause for tool results.
 *
 * The CLI owns the tool loop: it calls a tool and waits. The chat runtime of the app runs the tool, so the chat shows
 * the call and asks for approval as for every provider. {@link next} returns either the call or the final reply.
 */
export class AgyTurn {
  private readonly controller = new AbortController()
  private readonly waiting = new Map<string, (result: AgyMessage) => void>()
  private readonly queue: AgyToolCall[] = []
  private wake: (() => void) | undefined
  private timer: NodeJS.Timeout | undefined
  private reply: Promise<{ reply: AgyReply }> | undefined
  ended = false

  get signal(): AbortSignal {
    return this.controller.signal
  }

  /** Starts the run. `onEnd` runs one time, after the CLI stopped. */
  start(run: (signal: AbortSignal) => Promise<AgyReply>, onEnd: () => Promise<void>): void {
    this.limit(WORK_LIMIT_MS)
    this.reply = run(this.signal).then(reply => ({ reply })).finally(async () => {
      this.ended = true
      clearTimeout(this.timer)
      await onEnd()
    })
    // A cancelled turn has no reader.
    this.reply.catch(() => {})
  }

  /** Receives a tool call of the CLI and resolves with its result. */
  call(name: string, args: unknown): Promise<AgyMessage> {
    return new Promise((resolve, reject) => {
      const id = `agy_${randomUUID()}`
      this.waiting.set(id, resolve)
      this.signal.addEventListener('abort', () => reject(this.signal.reason), { once: true })
      this.queue.push({ id, name, arguments: JSON.stringify(args) })
      this.wake?.()
    })
  }

  awaits(callId: string | undefined): boolean {
    return !this.ended && callId !== undefined && this.waiting.has(callId)
  }

  /** Hands tool results to the CLI, which then goes on. */
  resume(results: AgyMessage[]): void {
    for (const result of results) {
      const resolve = result.toolCallId ? this.waiting.get(result.toolCallId) : undefined
      if (!resolve || !result.toolCallId)
        continue
      this.waiting.delete(result.toolCallId)
      resolve(result)
    }
    this.limit(WORK_LIMIT_MS)
  }

  async next(): Promise<{ call: AgyToolCall } | { reply: AgyReply }> {
    if (!this.reply)
      throw new Error('The turn did not start.')
    const queued = new Promise<void>(resolve => this.wake = resolve)
    if (this.queue.length === 0) {
      const ended = await Promise.race([this.reply, queued]).catch((error) => {
        // The error of a stopped program does not say why it stopped.
        this.signal.throwIfAborted()
        throw error
      })
      if (ended)
        return ended
    }
    this.limit(TOOL_LIMIT_MS)
    return { call: this.queue.shift()! }
  }

  cancel(reason?: Error): void {
    this.controller.abort(reason)
  }

  private limit(milliseconds: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.cancel(new Error('The agy CLI took too long.')), milliseconds)
  }
}
