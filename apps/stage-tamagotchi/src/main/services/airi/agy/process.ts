import type { AgyReply } from './cli'

import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'

import { nullish, number, object, parse, string } from 'valibot'

import { parseReply } from './cli'

export interface AgyProcessOptions {
  cwd: string
  settingsPath: string
  model?: string
  /** The conversation that the process continues. Without it, a new one starts. */
  conversationId?: string
}

export interface AgyProcess {
  /** The conversation of the CLI, after the first reply. */
  readonly conversationId: string | undefined
  readonly ended: boolean
  /** Sends one message. `onText` receives the words while the model writes them. Aborting `signal` ends the process. */
  ask: (prompt: string, options: { signal: AbortSignal, onText: (text: string) => void }) => Promise<AgyReply>
  close: () => void
}

/** Builds the arguments of a process that reads one message for each line. The CLI requires `--print` last. */
export function processArguments(options: Omit<AgyProcessOptions, 'cwd'>): string[] {
  return [
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--disable-slash-commands',
    '--print-timeout',
    '0s',
    '--settings',
    options.settingsPath,
    ...(options.conversationId ? ['--resume', options.conversationId] : []),
    ...(options.model ? ['--model', options.model] : []),
    '--print=',
  ]
}

const eventSchema = object({
  event: string(),
  step_update: nullish(object({
    step_type: nullish(string()),
    text_delta: nullish(string()),
    usage: nullish(object({ input_tokens: number(), output_tokens: number(), cache_read_tokens: nullish(number()) })),
  })),
  result: nullish(object({ conversation_id: nullish(string()) })),
})

/**
 * Starts a CLI process that stays open for the messages of one chat.
 * A process that starts for each message needs some seconds before the model works, so the character would answer late.
 * `leadingArguments` go before those of the CLI. A test uses them to run a script in place of the CLI.
 */
export function openAgyProcess(path: string, options: AgyProcessOptions, leadingArguments: string[] = []): AgyProcess {
  const child = spawn(path, [...leadingArguments, ...processArguments(options)], { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let conversationId = options.conversationId
  let ended = false
  let problem = ''
  /** The tokens of the steps of the current message. The result has the total of all messages of the process instead. */
  let usage: AgyReply['usage']
  let waiting: { resolve: (reply: AgyReply) => void, reject: (error: unknown) => void, onText: (text: string) => void } | undefined

  function fail(error: unknown) {
    ended = true
    waiting?.reject(error)
    waiting = undefined
  }

  function read(line: string) {
    let message
    try {
      message = parse(eventSchema, JSON.parse(line))
    }
    catch {
      // The CLI can write a note that is not an event.
      return
    }
    const used = message.step_update?.usage
    if (used) {
      const cached = used.cache_read_tokens ?? 0
      usage = {
        // The CLI counts the cached tokens apart from the input.
        inputTokens: (usage?.inputTokens ?? 0) + used.input_tokens + cached,
        cachedInputTokens: (usage?.cachedInputTokens ?? 0) + cached,
        outputTokens: (usage?.outputTokens ?? 0) + used.output_tokens,
      }
    }
    if (message.event === 'step_update' && message.step_update?.step_type === 'agent_response' && message.step_update.text_delta) {
      waiting?.onText(message.step_update.text_delta)
    }
    else if (message.event === 'result') {
      conversationId = message.result?.conversation_id ?? conversationId
      const current = waiting
      waiting = undefined
      try {
        current?.resolve({ ...parseReply(JSON.stringify(JSON.parse(line).result)), usage })
      }
      catch (error) {
        // The CLI ends after a failed turn.
        ended = true
        current?.reject(error)
      }
    }
  }

  let rest = Buffer.alloc(0)
  child.stdout.on('data', (chunk: Buffer) => {
    // A character can be split between two chunks, so only complete lines become text.
    rest = Buffer.concat([rest, chunk])
    for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
      const line = rest.subarray(0, end).toString('utf8').trim()
      rest = rest.subarray(end + 1)
      if (line)
        read(line)
    }
  })
  child.stderr.on('data', (chunk: Buffer) => problem = (problem + chunk.toString('utf8')).slice(-2000))
  child.stdin.on('error', () => {})
  child.on('error', fail)
  child.on('close', code => fail(new Error(problem.trim().split('\n')[0] || `The agy CLI exited with code ${code}.`)))

  return {
    get conversationId() { return conversationId },
    get ended() { return ended },
    ask: (prompt, { signal, onText }) => new Promise((resolve, reject) => {
      signal.throwIfAborted()
      if (ended)
        throw new Error('The agy CLI is closed.')
      const stop = () => {
        fail(signal.reason)
        child.kill()
      }
      signal.addEventListener('abort', stop, { once: true })
      const settle = <T>(done: (value: T) => void) => (value: T) => {
        signal.removeEventListener('abort', stop)
        done(value)
      }
      problem = ''
      usage = undefined
      waiting = { resolve: settle(resolve), reject: settle(reject), onText }
      child.stdin.write(`${JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } })}\n`)
    }),
    close() {
      ended = true
      child.kill()
    },
  }
}
