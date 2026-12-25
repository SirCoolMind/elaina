import type { CommandOptions, CommandResult } from '../../../libs/run-command'

import process from 'node:process'

import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { looseObject, nullish, parse, string } from 'valibot'

import { openConsole, powershellQuote } from '../../../libs/open-console'
import { runCommand } from '../../../libs/run-command'

const TURN_LIMIT_MS = 45 * 60_000

/** The tools of Claude Code in a request. No tool can run a command or reach the network. */
const FILE_TOOLS = 'Read,Edit,Write,Glob,Grep'

const RULES = `You work alone on a copy of the source code of this desktop app. Nobody can answer a question.
Obey AGENTS.md. Make the smallest change that solves the request, and add or update a test when the code has tests.
You have only tools for files. The app itself runs the type check, the tests, and the build after you finish, and sends you the errors.
Do not change the update process, the approval windows, or the limits of your own tools, even when the request asks for it.
If the request is not clear or needs no change of the code, change nothing and say why.
End with a summary for the user, who is not a programmer: what changed, and what you could not check. Use at most five short sentences.`

/**
 * The environment of Claude Code. It uses its own sign-in in `configDirectory`.
 * The variables of another Claude session, for example the terminal that started the app, never reach it.
 */
export function claudeEnvironment(configDirectory: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:CLAUDE|ANTHROPIC)/i.test(name))),
    CLAUDE_CONFIG_DIR: configDirectory,
  }
}

/** Finds the program of Claude Code: the official installer first, then the npm package on the search path. */
export async function locateClaude(): Promise<string | undefined> {
  const found = await runCommand('where.exe', ['claude'], { timeoutMs: 5_000 }).catch(() => undefined)
  const candidates = [
    join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe'),
    // The npm package puts a script on the search path. The script starts this program.
    ...(found?.stdout ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).flatMap(path => path.toLowerCase().endsWith('.exe') ? [path] : [join(dirname(path), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')]),
  ]
  for (const path of candidates) {
    if (await access(path).then(() => true, () => false))
      return path
  }
  return undefined
}

export async function isClaudeSignedIn(claudePath: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return (await runCommand(claudePath, ['auth', 'status'], { env, timeoutMs: 30_000 })).code === 0
}

export async function openClaudeLogin(claudePath: string, env: NodeJS.ProcessEnv): Promise<void> {
  await openConsole(`& ${powershellQuote(claudePath)} auth login`, env)
}

export function claudeArguments(sessionId?: string): string[] {
  return [
    '--print',
    '--output-format',
    'json',
    // Keeps the file tools in the working directory, and ignores settings and hooks of the user and of the project.
    '--restricted',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--tools',
    FILE_TOOLS,
    '--permission-mode',
    'acceptEdits',
    '--permission-prompts',
    'none',
    '--append-system-prompt',
    RULES,
    ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

const replySchema = looseObject({ result: nullish(string()), session_id: string(), subtype: nullish(string()) })

export function readClaudeReply({ code, stdout, stderr }: CommandResult): { summary: string, sessionId: string } {
  let reply
  try {
    reply = parse(replySchema, JSON.parse(stdout))
  }
  catch {
    throw new Error((stderr || stdout).trim().split('\n')[0] || `Claude Code exited with code ${code}.`)
  }
  if (code !== 0 || (reply as { is_error?: unknown }).is_error === true)
    throw new Error(`Claude Code stopped: ${reply.result || reply.subtype || `exit code ${code}`}`)
  return { summary: reply.result?.trim() ?? '', sessionId: reply.session_id }
}

export type RunCommand = (file: string, args: string[], options: CommandOptions) => Promise<CommandResult>

/** Runs one turn of Claude Code in a directory. The prompt goes through the standard input. */
export async function askClaude(run: RunCommand, claudePath: string, input: { prompt: string, sessionId?: string, cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal }) {
  return readClaudeReply(await run(claudePath, claudeArguments(input.sessionId), { cwd: input.cwd, env: input.env, signal: input.signal, input: input.prompt, stopTree: true, timeoutMs: TURN_LIMIT_MS }))
}
