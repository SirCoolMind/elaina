import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface CommandOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** Bytes for the standard input of the program. */
  input?: Buffer
  signal?: AbortSignal
  timeoutMs?: number
}

/** Runs a program with an argument array. No shell reads the arguments. */
export function runCommand(file: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const signals = [
      ...(options.timeoutMs ? [AbortSignal.timeout(options.timeoutMs)] : []),
      ...(options.signal ? [options.signal] : []),
    ]
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      signal: signals.length ? AbortSignal.any(signals) : undefined,
      stdio: [options.input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      // Sets CREATE_NO_WINDOW on Windows.
      windowsHide: true,
    })
    // A program can stop before it reads everything. Its exit code then tells the reason.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout?.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', code => resolve({
      code,
      stdout: Buffer.concat(stdout).toString('utf8'),
      stderr: Buffer.concat(stderr).toString('utf8'),
    }))
  })
}
