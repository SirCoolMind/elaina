import type { FixRequest } from '../../../../shared/eventa/laptop'
import type { CommandOptions, CommandResult } from '../../../libs/run-command'

import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Fixer } from '.'
import { runCommand } from '../../../libs/run-command'
import { claudeArguments, claudeEnvironment, readClaudeReply } from './claude'
import { hasOnlyBrowserTests, workspacesOf } from './workspace'

const FILE = 'packages/demo/index.ts'

let directory: string
let root: string
let items: FixRequest[]
let turns: Array<{ prompt: string, args: string[] }>
/** What the stand-in for Claude Code writes in each turn. Null writes nothing. */
let edits: Array<string | null>
/** The result of each type check. */
let typeChecks: string[]
let answers: boolean[]

const git = async (...args: string[]) => (await runCommand('git', args, { cwd: root })).stdout.trim()

/** Git is real. Claude Code and pnpm are stand-ins, because they need an account and many minutes. */
async function run(file: string, args: string[], options: CommandOptions): Promise<CommandResult> {
  if (file === 'git')
    return runCommand(file, args, options)
  if (file === 'claude') {
    const edit = edits[turns.length]
    turns.push({ prompt: options.input ?? '', args })
    if (edit === undefined)
      return new Promise((_, reject) => options.signal?.addEventListener('abort', () => reject(options.signal?.reason)))
    if (edit !== null)
      await writeFile(join(options.cwd!, FILE), edit)
    return { code: 0, stdout: JSON.stringify({ result: `Turn ${turns.length}.`, session_id: 's1' }), stderr: '' }
  }
  const problem = args.includes('typecheck') ? typeChecks.shift() : undefined
  return { code: problem ? 1 : 0, stdout: problem ?? '', stderr: '' }
}

function createFixer(options: { signedIn?: boolean } = {}) {
  const finished = vi.fn<(item: FixRequest) => void>()
  const signIn = vi.fn(async () => {})
  const update = vi.fn(async () => {})
  const confirm = vi.fn(async () => answers.shift() ?? true)
  const fixer = new Fixer({
    run,
    root,
    directory: join(directory, 'copy'),
    env: {},
    locate: async () => 'claude',
    isSignedIn: async () => options.signedIn ?? true,
    signIn,
    confirm,
    read: () => items,
    write: next => items = next,
    finished,
    update,
  })
  return { fixer, finished, signIn, update, confirm }
}

const request = { title: 'Fix the demo', request: 'The demo must return 2.' }

beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'airi-fixer-')))
  root = join(directory, 'app')
  items = []
  turns = []
  edits = []
  typeChecks = []
  answers = []
  await mkdir(join(root, 'packages/demo'), { recursive: true })
  await writeFile(join(root, FILE), 'export default 1\n')
  await git('init', '--quiet')
  await git('config', 'user.name', 'Test')
  await git('config', 'user.email', 'user@example.com')
  await git('config', 'core.autocrlf', 'false')
  await git('add', '--all')
  await git('commit', '--quiet', '-m', 'first')
})
afterEach(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }))

describe('fixer', () => {
  it('starts nothing without a sign-in or without the permission of the user', async () => {
    const signedOut = createFixer({ signedIn: false })
    expect(await signedOut.fixer.request(request)).toContain('needs a sign-in')
    expect(signedOut.signIn).toHaveBeenCalledOnce()

    answers = [false]
    const { fixer, confirm } = createFixer()
    expect(await fixer.request(request)).toContain('did not allow')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(request.title), expect.stringContaining(request.request), 'Send')
    expect(items).toEqual([])
    expect(turns).toEqual([])
  })

  it('sends the errors of the checks back, and leaves the app as it is until the user keeps the change', async () => {
    edits = ['export default "2"\n', 'export default 2\n']
    typeChecks = ['TS2322: not a number', '']
    const { fixer, finished, update } = createFixer()
    await fixer.request(request)
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce(), 20_000)

    expect(turns[1].prompt).toContain('TS2322')
    expect(turns[1].args).toEqual(expect.arrayContaining(['--resume', 's1']))
    const [item] = items
    expect(item).toMatchObject({ state: 'ready', summary: 'Turn 2.', files: [FILE], step: '' })
    expect(await readFile(join(root, FILE), 'utf8')).toBe('export default 1\n')

    answers = [false]
    expect(await fixer.finish({ id: item.id, action: 'keep' })).toContain('still waits')
    expect(await readFile(join(root, FILE), 'utf8')).toBe('export default 1\n')

    await fixer.finish({ id: item.id, action: 'keep' })
    expect(await readFile(join(root, FILE), 'utf8')).toBe('export default 2\n')
    expect(items[0].state).toBe('kept')
    expect(update).toHaveBeenCalledOnce()
  }, 40_000)

  it('refuses to keep a change over open work or a conflict, and changes nothing', async () => {
    edits = ['export default 2\n']
    const { fixer, finished, update } = createFixer()
    await fixer.request(request)
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce(), 20_000)
    const { id } = items[0]

    await writeFile(join(root, FILE), 'export default 3\n')
    await expect(fixer.finish({ id, action: 'keep' })).rejects.toThrow('not committed')
    await git('commit', '--quiet', '--all', '-m', 'other')
    await expect(fixer.finish({ id, action: 'keep' })).rejects.toThrow('does not fit')
    expect(await git('status', '--porcelain')).toBe('')
    expect(await readFile(join(root, FILE), 'utf8')).toBe('export default 3\n')
    expect(items[0].state).toBe('ready')
    expect(update).not.toHaveBeenCalled()
  }, 40_000)

  it('stops the work and deletes its branch, and then takes the next request', async () => {
    const { fixer, finished } = createFixer()
    await fixer.request(request)
    await vi.waitFor(() => expect(turns).toHaveLength(1), 20_000)
    expect(await fixer.request(request)).toContain('already works')
    await expect(fixer.finish({ id: items[0].id, action: 'keep' })).rejects.toThrow('ready')

    await fixer.finish({ id: items[0].id, action: 'discard' })
    expect(items[0].state).toBe('discarded')
    expect(finished).not.toHaveBeenCalled()
    expect(await git('branch', '--list', 'elaina/*')).toBe('')

    edits = [null, null]
    await fixer.request(request)
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce(), 20_000)
    expect(items[0]).toMatchObject({ state: 'failed', summary: 'Claude Code changed nothing. Turn 2.' })
  }, 40_000)

  it('gives up after three tries', async () => {
    edits = ['a\n', 'b\n', 'c\n']
    typeChecks = ['bad', 'bad', 'bad']
    const { fixer, finished } = createFixer()
    await fixer.request(request)
    await vi.waitFor(() => expect(finished).toHaveBeenCalledOnce(), 20_000)
    expect(turns).toHaveLength(3)
    expect(items[0].state).toBe('failed')
  }, 40_000)

  it('marks a request that the end of the app stopped', () => {
    items = [{ id: 'a', ...request, state: 'working', step: 'x', summary: '', files: [], base: '', branch: 'elaina/fix-a', createdAt: 0 }]
    createFixer()
    expect(items[0]).toMatchObject({ state: 'failed', step: '' })
  })
})

describe('claude code', () => {
  it('gets file tools only, and no variable of another session', () => {
    const args = claudeArguments()
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Edit,Write,Glob,Grep')
    expect(args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config']))
    expect(claudeEnvironment('/home/user/claude', { PATH: 'p', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CONFIG_DIR: 'x' })).toEqual({ PATH: 'p', CLAUDE_CONFIG_DIR: '/home/user/claude' })
  })

  it('reads a reply and a failure', () => {
    expect(readClaudeReply({ code: 0, stdout: '{"result":" Done. ","session_id":"s"}', stderr: '' })).toEqual({ summary: 'Done.', sessionId: 's' })
    expect(() => readClaudeReply({ code: 1, stdout: '{"is_error":true,"result":"Usage limit reached","session_id":"s"}', stderr: '' })).toThrow('Usage limit reached')
    expect(() => readClaudeReply({ code: 1, stdout: '', stderr: 'unknown option\nmore' })).toThrow('unknown option')
  })
})

describe('checks', () => {
  it('takes only plain workspace names', () => {
    expect(workspacesOf(['packages/ui/src/a.ts', 'packages/ui/b.ts', 'README.md', 'packages/a&calc/x.ts'])).toEqual(['packages/ui'])
  })

  it('knows a workspace with browser tests only', () => {
    expect(hasOnlyBrowserTests('provider: playwright()')).toBe(true)
    expect(hasOnlyBrowserTests('projects: [ playwright() ]')).toBe(false)
  })
})

it.runIf(process.platform === 'win32')('stops the children of a program on Windows', async () => {
  const mark = join(directory, 'mark')
  const abort = new AbortController()
  const child = `setTimeout(() => require('node:fs').writeFileSync(${JSON.stringify(mark)}, ''), 2500)`
  const result = runCommand('cmd.exe', ['/d', '/c', 'node', '-e', child.replaceAll('"', '\'')], { signal: abort.signal, stopTree: true })
  setTimeout(() => abort.abort(new Error('stopped')), 700)
  await expect(result).rejects.toThrow('stopped')
  await new Promise(resolve => setTimeout(resolve, 2600))
  await expect(access(mark)).rejects.toThrow()
}, 10_000)
