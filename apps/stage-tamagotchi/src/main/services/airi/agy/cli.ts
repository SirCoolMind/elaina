import type { AgyModel } from '@proj-airi/stage-shared/agy'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

import { errorMessageFrom } from '@moeru/std'

/** The CLI stops a turn itself after this time. */
const PRINT_TIMEOUT_SECONDS = 120
/** Ends a CLI that does not obey its own limit. */
const WATCHDOG_MS = (PRINT_TIMEOUT_SECONDS + 15) * 1000
const PROBE_TIMEOUT_MS = 45_000

interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
}

interface CommandOptions {
  cwd?: string
  signal?: AbortSignal
  timeoutMs: number
}

/** Runs a program with an argument array. No shell reads the arguments. */
export function runCommand(file: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const signals = [AbortSignal.timeout(options.timeoutMs), ...(options.signal ? [options.signal] : [])]
    const child = spawn(file, args, {
      cwd: options.cwd,
      shell: false,
      signal: AbortSignal.any(signals),
      stdio: ['ignore', 'pipe', 'pipe'],
      // Sets CREATE_NO_WINDOW on Windows.
      windowsHide: true,
    })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', code => resolve({
      code,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }))
  })
}

/** Finds the official CLI: the default install directory first, then the search path. */
export async function locateAgy(): Promise<string | undefined> {
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData) {
    const installed = join(localAppData, 'agy', 'bin', 'agy.exe')
    if (await access(installed).then(() => true, () => false))
      return installed
  }
  if (process.platform !== 'win32')
    return undefined
  const found = await runCommand('where.exe', ['agy.exe'], { timeoutMs: 5_000 }).catch(() => undefined)
  return found?.code === 0 ? found.stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean) : undefined
}

export async function isSignedIn(agyPath: string): Promise<boolean> {
  return (await runCommand(agyPath, ['login', '--status'], { timeoutMs: PROBE_TIMEOUT_MS })).code === 0
}

/**
 * Reads the output of `agy models`.
 *
 * Before:
 * - "Fetching available models...\ngemini-x-low\tGemini X (Low)"
 *
 * After:
 * - [{ id: "gemini-x-low", name: "Gemini X (Low)" }]
 */
export function parseModels(stdout: string): AgyModel[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*([\w.:/-]+)(?:\t+|\s{2,})(\S.*)$/.exec(line)
    return match ? [{ id: match[1], name: match[2].trim() }] : []
  })
}

export async function listModels(agyPath: string): Promise<AgyModel[]> {
  const result = await runCommand(agyPath, ['models'], { timeoutMs: PROBE_TIMEOUT_MS })
  if (result.code !== 0)
    throw new Error(result.stderr.trim() || `agy models exited with code ${result.code}`)
  return parseModels(result.stdout)
}

export interface AgyReply {
  text: string
  conversationId?: string
  model?: string
  usage?: { inputTokens: number, outputTokens: number }
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

/**
 * Reads the output of a print turn. CLI 1.6 names the reply `response`, and other versions name it `result`.
 * Output that is not JSON is the reply itself.
 */
export function parseReply(stdout: string): AgyReply {
  let data: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(stdout)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return { text: stdout.trim() }
    data = parsed as Record<string, unknown>
  }
  catch {
    return { text: stdout.trim() }
  }

  const status = stringOf(data.status)
  const text = [data.result, data.response].find(value => typeof value === 'string')
  if (data.is_error === true || (status && status.toUpperCase() !== 'SUCCESS'))
    throw new Error(stringOf(data.error) ?? stringOf(text) ?? `The agy CLI reported the status ${status}.`)

  const usage = data.usage as { input_tokens?: unknown, output_tokens?: unknown } | undefined
  return {
    text: typeof text === 'string' ? text.trim() : '',
    conversationId: stringOf(data.conversation_id),
    model: stringOf(data.model),
    usage: typeof usage?.input_tokens === 'number' && typeof usage.output_tokens === 'number'
      ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens }
      : undefined,
  }
}

/** Builds the arguments of one print turn. The CLI requires this order, with the prompt last. */
export function askArguments(input: { prompt: string, conversationId?: string, model?: string }): string[] {
  return [
    '--output-format',
    'json',
    '--disable-slash-commands',
    '--print-timeout',
    `${PRINT_TIMEOUT_SECONDS}s`,
    ...(input.conversationId ? ['--resume', input.conversationId] : []),
    ...(input.model ? ['--model', input.model] : []),
    `--print=${input.prompt}`,
  ]
}

/** Reads the reason of a failed turn. The CLI adds long lists, for example of models, after the first line. */
function failureOf(result: CommandResult): Error {
  let reason = result.stderr.trim()
  try {
    parseReply(result.stdout)
  }
  catch (error) {
    reason = errorMessageFrom(error) ?? reason
  }
  return new Error(reason.split('\n')[0].trim() || `The agy CLI exited with code ${result.code}.`)
}

/** Whether the CLI no longer has the conversation that `--resume` names. */
export function isMissingConversation(error: unknown): boolean {
  return /conversation .*not found/i.test(errorMessageFrom(error) ?? '')
}

export async function ask(agyPath: string, input: { prompt: string, conversationId?: string, model?: string, cwd: string, signal?: AbortSignal }): Promise<AgyReply> {
  const result = await runCommand(agyPath, askArguments(input), { cwd: input.cwd, signal: input.signal, timeoutMs: WATCHDOG_MS })
  if (result.code !== 0)
    throw failureOf(result)
  const reply = parseReply(result.stdout)
  if (!reply.text)
    throw new Error('The agy CLI returned an empty reply.')
  return reply
}

function powershellQuote(value: string) {
  return `'${value.replaceAll('\'', '\'\'')}'`
}

/** Opens a visible PowerShell window that runs `agy login` and stays open. */
export async function openLogin(agyPath: string): Promise<void> {
  const loginArguments = `-NoProfile -NoExit -Command "& ${powershellQuote(agyPath)} login"`
  // A console child of a GUI process inherits no usable console handles. `Start-Process` gives the login its own window.
  const result = await runCommand('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Start-Process -FilePath powershell.exe -ArgumentList ${powershellQuote(loginArguments)}`,
  ], { timeoutMs: 15_000 })
  if (result.code !== 0)
    throw new Error(result.stderr.trim() || 'Cannot open the sign-in window.')
}
