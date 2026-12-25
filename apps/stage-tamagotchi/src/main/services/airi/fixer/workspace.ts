import type { RunCommand } from './claude'

import process from 'node:process'

import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const PACKAGE_DIRECTORY = /^(?:apps|packages|plugins|services|integrations)\/[\w.-]+(?=\/)/
const DESKTOP_APP = 'apps/stage-tamagotchi'
const INSTALL_LIMIT_MS = 15 * 60_000
const CHECK_LIMIT_MS = 20 * 60_000
/** The errors are at the end of the output, so only the end goes back to Claude Code. */
const PROBLEM_LENGTH = 6_000

/** Reads the workspaces that hold the changed files. Only plain names come back, because they become arguments. */
export function workspacesOf(files: string[]): string[] {
  return [...new Set(files.flatMap(file => PACKAGE_DIRECTORY.exec(file)?.[0] ?? []))]
}

/** Whether a Vitest configuration has only browser tests. They need a browser that this computer may not have. */
export function hasOnlyBrowserTests(config: string): boolean {
  return config.includes('playwright') && !config.includes('projects:')
}

const ANSI = /\u001B\[[\d;?]*[A-Z]/gi

/**
 * The separate copy of the source code where Claude Code works. It is a Git worktree, and it stays for the next request,
 * because the first installation takes more than a minute. A result lives in its own branch.
 */
export class FixWorkspace {
  constructor(private readonly options: { run: RunCommand, root: string, directory: string, signal: AbortSignal }) {}

  private async git(args: string[], cwd = this.options.directory): Promise<string> {
    const result = await this.options.run('git', ['-c', 'core.longpaths=true', ...args], { cwd, signal: this.options.signal, stopTree: true, timeoutMs: CHECK_LIMIT_MS })
    if (result.code !== 0)
      throw new Error((result.stderr || result.stdout).replaceAll(ANSI, '').trim().slice(-PROBLEM_LENGTH) || `git ${args[0]} exited with code ${result.code}.`)
    return result.stdout.trim()
  }

  /** Runs pnpm with fixed arguments. Returns the output when it fails. */
  private async pnpm(args: string[], cwd: string, timeoutMs = CHECK_LIMIT_MS): Promise<string | undefined> {
    const directory = join(this.options.directory, cwd)
    const env = { ...process.env, CI: 'true', NODE_OPTIONS: '--no-experimental-webstorage' }
    // On Windows, pnpm is a script, and only cmd.exe can start it.
    const result = process.platform === 'win32'
      ? await this.options.run('cmd.exe', ['/d', '/c', 'pnpm', ...args], { cwd: directory, env, signal: this.options.signal, stopTree: true, timeoutMs })
      : await this.options.run('pnpm', args, { cwd: directory, env, signal: this.options.signal, timeoutMs })
    return result.code === 0 ? undefined : `${result.stdout}\n${result.stderr}`.replaceAll(ANSI, '').trim().slice(-PROBLEM_LENGTH)
  }

  /** Puts the copy at the current commit of the app, on a new branch. Returns the commit. */
  async prepare(branch: string): Promise<string> {
    const base = await this.git(['rev-parse', 'HEAD'], this.options.root)
    if (await access(join(this.options.directory, '.git')).then(() => true, () => false)) {
      await this.git(['checkout', '--quiet', '--force', '-B', branch, base])
      // Installed packages are ignored files, so they stay.
      await this.git(['clean', '-fdq'])
    }
    else {
      await this.git(['worktree', 'prune'], this.options.root)
      await this.git(['worktree', 'add', '--quiet', '-B', branch, this.options.directory, base], this.options.root)
    }
    const problem = await this.pnpm(['install', '--frozen-lockfile', '--prefer-offline'], '.', INSTALL_LIMIT_MS)
    if (problem)
      throw new Error(`The copy of the source code has no packages: ${problem.slice(-300)}`)
    return base
  }

  async changedFiles(base: string): Promise<string[]> {
    await this.git(['add', '--all'])
    return (await this.git(['diff', '--cached', '--name-only', base])).split('\n').filter(Boolean)
  }

  /** Commits the change, which also runs the lint hook of the repository. Then runs the checks. Returns the first problem. */
  async check(base: string, title: string, files: string[], report: (step: string) => void): Promise<string | undefined> {
    report('checking the code style')
    if (await this.git(['diff', '--cached', '--name-only'])) {
      try {
        await this.git(['commit', '--quiet', '-m', `fix: ${title}`, '-m', 'Assisted-by: claude-code'])
      }
      catch (error) {
        this.options.signal.throwIfAborted()
        return `The commit hook with the lint failed:\n${(error as Error).message}`
      }
    }

    const workspaces = workspacesOf(files)
    report('checking the types')
    const types = await this.pnpm(['exec', 'turbo', 'run', 'typecheck', '--concurrency=2', '--output-logs=errors-only', ...new Set([DESKTOP_APP, ...workspaces].map(path => `--filter=./${path}`))], '.')
    if (types)
      return `The type check failed:\n${types}`

    report('running the tests')
    for (const workspace of workspaces) {
      const config = await readFile(join(this.options.directory, workspace, 'vitest.config.ts'), 'utf8').catch(() => undefined)
      if (!config || hasOnlyBrowserTests(config))
        continue
      const tests = await this.pnpm(['exec', 'vitest', 'run', '--changed', base, '--passWithNoTests', ...config.includes('playwright') ? ['--project=!browser'] : []], workspace)
      if (tests)
        return `The tests of ${workspace} failed:\n${tests}`
    }

    report('building the app')
    const build = await this.pnpm(['exec', 'electron-vite', 'build'], DESKTOP_APP)
    return build && `The build failed:\n${build}`
  }

  /** Adds a finished branch to the code that the app runs from. A conflict changes nothing. */
  async keep(branch: string, title: string): Promise<void> {
    const { root } = this.options
    if (await this.git(['status', '--porcelain', '--untracked-files=no'], root))
      throw new Error('The project folder has changes that are not committed. Commit them first, then keep this change.')
    try {
      await this.git(['merge', '--no-ff', '--quiet', '-m', `fix: ${title}`, '-m', 'Assisted-by: claude-code', branch], root)
    }
    catch (error) {
      await this.git(['merge', '--abort'], root).catch(() => {})
      throw new Error(`The change does not fit the current code any more, so nothing changed. ${(error as Error).message.split('\n')[0]}`)
    }
  }

  async discard(branch: string): Promise<void> {
    // A branch that a worktree has checked out cannot be deleted.
    if (await this.git(['branch', '--show-current']).catch(() => '') === branch) {
      await this.git(['reset', '--quiet', '--hard'])
      await this.git(['checkout', '--quiet', '--detach'])
    }
    await this.git(['branch', '-D', branch], this.options.root)
  }
}
