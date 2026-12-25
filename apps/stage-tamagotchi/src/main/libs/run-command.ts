import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { platform } from 'node:process'

export interface CommandResult {
  code: number | null
  stdout: string
  stderr: string
}

export interface CommandOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  timeoutMs?: number
  /** Text for the standard input. */
  input?: string
  /** Stops the children of the program too when the signal or the time limit ends it. */
  stopTree?: boolean
}

/** Runs a program with an argument array. No shell reads the arguments. */
export function runCommand(file: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const signals = [
      ...(options.timeoutMs ? [AbortSignal.timeout(options.timeoutMs)] : []),
      ...(options.signal ? [options.signal] : []),
    ]
    const signal = signals.length ? AbortSignal.any(signals) : undefined
    // Windows ends only the program itself, so a script such as pnpm leaves its children behind.
    const stopTree = options.stopTree && platform === 'win32'
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      signal: stopTree ? undefined : signal,
      stdio: ['pipe', 'pipe', 'pipe'],
      // Sets CREATE_NO_WINDOW on Windows.
      windowsHide: true,
    })
    // A program that ends before it reads its input closes the pipe. Its exit code gives the reason.
    child.stdin.on('error', () => {})
    child.stdin.end(options.input)
    const stop = () => {
      if (child.pid)
        spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
    }
    if (stopTree) {
      if (signal?.aborted)
        stop()
      signal?.addEventListener('abort', stop, { once: true })
    }
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop)
      if (stopTree && signal?.aborted)
        return reject(signal.reason)
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      })
    })
  })
}
