import type { InferOutput } from 'valibot'

import type { FixRequest, laptopTools } from '../../../../shared/eventa/laptop'
import type { RunCommand } from './claude'

import { errorMessageFrom } from '@moeru/std'
import { nanoid } from 'nanoid'

import { askClaude } from './claude'
import { FixWorkspace } from './workspace'

/** The first turn, and the turns that get the errors of the checks. */
const TURNS = 3
const KEPT_REQUESTS = 20

export interface FixerOptions {
  run: RunCommand
  /** The Git repository that the app runs from. */
  root: string
  /** The separate copy of it. */
  directory: string
  env: NodeJS.ProcessEnv
  locate: () => Promise<string | undefined>
  isSignedIn: (claudePath: string) => Promise<boolean>
  signIn: (claudePath: string) => Promise<void>
  confirm: (message: string, detail: string, allow: string) => Promise<boolean>
  read: () => FixRequest[]
  write: (items: FixRequest[]) => void
  finished: (item: FixRequest) => void
  /** Closes the app, builds it, and opens it again. */
  update: () => Promise<void>
}

/** Hands requests about the app itself to Claude Code, one at a time. The user allows the start and the end of each request. */
export class Fixer {
  private current?: { id: string, abort: AbortController, done: Promise<void> }
  private asking = false

  constructor(private readonly options: FixerOptions) {
    // The work ends with the app, so a request that still works after a start has no worker.
    if (options.read().some(item => item.state === 'working'))
      options.write(options.read().map(item => item.state === 'working' ? { ...item, state: 'failed', step: '', summary: 'The app closed before the work ended.' } : item))
  }

  private patch(id: string, change: Partial<FixRequest>): FixRequest {
    const items = this.options.read().map(item => item.id === id ? { ...item, ...change } : item)
    this.options.write(items)
    return items.find(item => item.id === id)!
  }

  private workspace(signal: AbortSignal) {
    const { run, root, directory } = this.options
    return new FixWorkspace({ run, root, directory, signal })
  }

  status() {
    return this.options.read().map(({ id, title, state, step, summary, files }) => ({ id, title, state, step: step || undefined, summary, files }))
  }

  async request(input: InferOutput<typeof laptopTools.request_fix.schema>): Promise<string> {
    if (this.current || this.asking)
      return 'Claude Code already works on a request, or a window waits for the user. Only one request runs at a time.'
    this.asking = true
    try {
      const claudePath = await this.options.locate()
      if (!claudePath)
        return 'Claude Code is not installed on this laptop. Nothing started.'
      if (!await this.options.isSignedIn(claudePath)) {
        if (await this.options.confirm('Sign in to Claude Code for Elaina?', 'Elaina uses its own sign-in, one time. A window opens and the browser asks for your Claude account. The work counts toward the usage of that account.', 'Sign in'))
          await this.options.signIn(claudePath)
        return 'Claude Code needs a sign-in first, so nothing started. After the sign-in, the user must ask again.'
      }
      if (!await this.options.confirm(`Send this to Claude Code? ${input.title}`, `${input.request}\n\nClaude Code reads and changes a separate copy of the source code, and uses your Claude account. Then the app runs the checks on that copy, which runs the changed code. Your app stays as it is until you keep the change.`, 'Send'))
        return 'The user did not allow it. Nothing started.'

      const id = nanoid(6).replaceAll(/[^a-z0-9]/gi, 'x').toLowerCase()
      const item: FixRequest = { id, ...input, state: 'working', step: 'preparing a copy of the source code', summary: '', files: [], base: '', branch: `elaina/fix-${id}`, createdAt: Date.now() }
      this.options.write([item, ...this.options.read()].slice(0, KEPT_REQUESTS))
      const abort = new AbortController()
      this.current = { id, abort, done: this.work(item, claudePath, abort.signal) }
      return `Claude Code started. The id is ${id}. It takes about 10 to 40 minutes, and the app tells you when it ends.`
    }
    finally {
      this.asking = false
    }
  }

  private async work(item: FixRequest, claudePath: string, signal: AbortSignal): Promise<void> {
    let end: Partial<FixRequest>
    try {
      end = await this.solve(item, claudePath, signal)
    }
    catch (error) {
      end = { state: 'failed', summary: errorMessageFrom(error) ?? 'The work stopped.' }
    }
    this.current = undefined
    // The user stopped it and knows the result.
    if (!signal.aborted)
      this.options.finished(this.patch(item.id, { ...end, step: '' }))
  }

  private async solve({ id, title, request, branch }: FixRequest, claudePath: string, signal: AbortSignal): Promise<Partial<FixRequest>> {
    const { run, directory, env } = this.options
    const report = (step: string) => {
      signal.throwIfAborted()
      this.patch(id, { step })
    }
    const workspace = this.workspace(signal)
    const base = await workspace.prepare(branch)
    this.patch(id, { base })

    let prompt = `# ${title}\n\n${request}`
    let sessionId: string | undefined
    let problem: string | undefined
    let files: string[] = []
    for (let turn = 0; turn < TURNS; turn++) {
      report(turn ? 'Claude Code corrects the errors of the checks' : 'Claude Code changes the code')
      const reply = await askClaude(run, claudePath, { prompt, sessionId, cwd: directory, env, signal })
      sessionId = reply.sessionId
      files = await workspace.changedFiles(base)
      this.patch(id, { files, summary: reply.summary })
      if (!files.length)
        return { state: 'failed', summary: `Claude Code changed nothing. ${reply.summary}` }
      problem = await workspace.check(base, title, files, report)
      if (!problem)
        return { state: 'ready' }
      prompt = `The checks of your change failed. Correct your change, and end again with the full summary for the user.\n\n${problem}`
    }
    return { state: 'failed', summary: `The checks still fail after ${TURNS} tries, so the change cannot be kept. ${problem?.split('\n')[0] ?? ''}` }
  }

  async finish({ id, action }: InferOutput<typeof laptopTools.finish_fix.schema>): Promise<string> {
    const item = this.options.read().find(entry => entry.id === id)
    if (!item)
      throw new Error('There is no request with this id. Call fix_status.')
    if (item.state === 'kept' || item.state === 'discarded')
      return `This request is already ${item.state}.`
    const workspace = this.workspace(new AbortController().signal)

    if (action === 'keep') {
      if (item.state !== 'ready')
        throw new Error('Only a change that is ready can be kept.')
      if (this.current)
        return 'Claude Code works on another request now. Wait for its end, because the app must close.'
      const shown = item.files.slice(0, 12)
      const rest = item.files.length - shown.length
      if (!await this.options.confirm(`Add this change to Elaina? ${item.title}`, `${item.summary}\n\nChanged files:\n${shown.join('\n')}${rest ? `\nand ${rest} more` : ''}\n\nElaina closes, builds the app again in a window, and opens after some minutes. If the build fails, the version from before opens.`, 'Add and restart'))
        return 'The user did not allow it. The change still waits.'
      await workspace.keep(item.branch, item.title)
      this.patch(id, { state: 'kept' })
      await this.options.update()
      return 'The change is in the source code. The app closes now, builds again, and opens.'
    }

    if (!await this.options.confirm(`${item.state === 'working' ? 'Stop the work and discard' : 'Discard'} this change? ${item.title}`, 'The change is deleted and cannot come back.', 'Discard'))
      return 'The user did not allow it. Nothing changed.'
    if (this.current?.id === id) {
      this.current.abort.abort()
      await this.current.done
    }
    // A request that failed early has no branch.
    await workspace.discard(item.branch).catch(() => {})
    this.patch(id, { state: 'discarded', step: '' })
    return 'The change is deleted.'
  }

  /** Stops the programs of the current request. */
  dispose(): void {
    this.current?.abort.abort()
  }
}
