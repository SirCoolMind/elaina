import type { createContext } from '@moeru/eventa/adapters/electron/main'

import type { FixRequest, LaptopToolName, LaptopToolResult, PlannerItem } from '../../../../shared/eventa/laptop'
import type { WidgetsWindowManager } from '../../../windows/widgets'

import process from 'node:process'

import { join, resolve } from 'node:path'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { format } from 'date-fns'
import { app, BrowserWindow, dialog, powerMonitor, shell } from 'electron'
import { parse } from 'valibot'

import { fixFinished, fixRequestsSchema, laptopRunTool, laptopTools, plannerApply, plannerChanged, plannerDue, plannerGet, plannerSchema } from '../../../../shared/eventa/laptop'
import { showNotification } from '../../../libs/electron/notification'
import { createConfig } from '../../../libs/electron/persistence'
import { createWindowBroadcast } from '../../../libs/electron/window-broadcast'
import { openConsole, powershellQuote } from '../../../libs/open-console'
import { runCommand } from '../../../libs/run-command'
import { Fixer } from '../fixer'
import { claudeEnvironment, isClaudeSignedIn, locateClaude, openClaudeLogin } from '../fixer/claude'
import { Planner } from './planner'
import { openPlannerWidget } from './planner-widget'
import { findProgram, openProgram } from './programs'
import { captureScreen } from './screen'
import { readServers } from './ssh'
import { readVitals } from './vitals'
import { findProjectAddress, readProjectReadme, readWsl, switchInWsl } from './wsl'

const REMINDER_CHECK_MS = 10_000
const RESTART_DELAY_MS = 8_000

/** Asks the user in a window of the operating system. The model cannot answer it. */
async function confirm(message: string, detail: string, allow: string): Promise<boolean> {
  const { response } = await dialog.showMessageBox({ type: 'question', title: 'Elaina', message, detail, buttons: [allow, 'Do not allow'], defaultId: 1, cancelId: 1, noLink: true })
  return response === 0
}

/**
 * Lets the character read and use the laptop of the user.
 *
 * Tools that only read run at once. A change in WSL asks the user each time. The first picture of the screen asks one
 * time for each run of the app, because the picture goes to the chat provider.
 */
export function setupLaptop(params: { context: ReturnType<typeof createContext>['context'], widgetsManager: WidgetsWindowManager }) {
  const log = useLogg('laptop').useGlobalConfig()
  const broadcast = createWindowBroadcast(error => log.withError(error).warn('Cannot reach a window.'))
  const config = createConfig('planner', 'items.json', plannerSchema, { default: { items: [] } })
  config.setup()
  const planner = new Planner({
    read: () => config.get()?.items ?? [],
    write: (items: PlannerItem[]) => {
      config.update({ items })
      broadcast(BrowserWindow.getAllWindows(), plannerChanged, items)
    },
  })
  let screenAllowed = false
  const fixes = createConfig('fix-requests', 'items.json', fixRequestsSchema, { default: { items: [] } })
  fixes.setup()
  let fixer: Fixer | undefined

  /** The app can change itself only when it runs from its source code. An installed app has none. */
  function useFixer(): Fixer {
    if (app.isPackaged)
      throw new Error('This app is an installed version without its source code, so Claude Code cannot change it.')
    const appDirectory = app.getAppPath()
    const root = resolve(appDirectory, '..', '..')
    const env = claudeEnvironment(join(app.getPath('userData'), 'claude-code'))
    return fixer ??= new Fixer({
      run: runCommand,
      root,
      directory: join(root, '.claude', 'worktrees', 'elaina-fix'),
      env,
      locate: locateClaude,
      isSignedIn: path => isClaudeSignedIn(path, env),
      signIn: path => openClaudeLogin(path, env),
      confirm,
      read: () => fixes.get()?.items ?? [],
      write: (items: FixRequest[]) => fixes.update({ items }),
      finished: ({ id, title, state, summary }) => {
        showNotification({ title: state === 'ready' ? 'A change is ready' : 'A change did not work', body: title })
        broadcast(BrowserWindow.getAllWindows(), fixFinished, { id, title, state, summary })
      },
      update: async () => {
        // Windows runs no script file by default. This option counts for this one process only.
        await openConsole(`powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${powershellQuote(join(appDirectory, 'scripts', 'update-app.ps1'))} -AppProcess ${process.pid}; exit`)
        // The character can still say that the app closes.
        setTimeout(() => app.quit(), RESTART_DELAY_MS)
      },
    })
  }

  async function run(name: LaptopToolName, input: unknown): Promise<LaptopToolResult> {
    const json = (value: unknown) => ({ text: JSON.stringify(value) })
    switch (name) {
      case 'laptop_vitals':
        return json(await readVitals(parse(laptopTools.laptop_vitals.schema, input)))
      case 'wsl_status':
        return json(await readWsl())
      case 'wsl_switch':
        return { text: await switchInWsl(parse(laptopTools.wsl_switch.schema, input), question => confirm(question, 'Elaina asks for this change in WSL.', 'Allow')) }
      case 'project_readme':
        return { text: await readProjectReadme(parse(laptopTools.project_readme.schema, input).name) }
      case 'ssh_servers':
        return json(await readServers(parse(laptopTools.ssh_servers.schema, input).check))
      case 'open_on_laptop': {
        const wanted = parse(laptopTools.open_on_laptop.schema, input).name
        const program = findProgram(wanted)
        if (program) {
          await openProgram(program)
          return { text: `${program} is open.` }
        }
        const { address, on } = await findProjectAddress(wanted)
        if (!/^https?:\/\/[\w.-]+\.localhost(?::\d+)?\/?$/i.test(address))
          throw new Error('The address of the project is not a local address.')
        await shell.openExternal(address)
        return { text: on ? `${address} is open in the browser.` : `${address} is open in the browser, but the project is off, so the page does not work until wsl_switch turns it on.` }
      }
      case 'look_at_screen': {
        screenAllowed ||= await confirm('Let Elaina look at your screen?', 'Elaina takes one picture each time you ask about your screen. The picture goes to the chat provider that you selected. This answer counts until you close Elaina.', 'Allow')
        if (!screenAllowed)
          return { text: 'The user did not allow a picture of the screen.' }
        const { image, note } = await captureScreen()
        return { text: note, image }
      }
      case 'planner_list':
        return json({ now: format(new Date(), 'EEEE yyyy-MM-dd HH:mm'), items: planner.items().map(({ createdAt: _, dueAt, ...item }) => ({ ...item, due: dueAt === null ? undefined : format(dueAt, 'EEEE yyyy-MM-dd HH:mm') })) })
      case 'planner_change': {
        const change = parse(laptopTools.planner_change.schema, input)
        const item = planner.apply(change, Date.now())
        return json({ done: change.action, id: item.id, text: item.text, due: item.dueAt === null ? undefined : format(item.dueAt, 'EEEE yyyy-MM-dd HH:mm') })
      }
      case 'request_fix':
        return { text: await useFixer().request(parse(laptopTools.request_fix.schema, input)) }
      case 'fix_status':
        return json(useFixer().status())
      case 'finish_fix':
        return { text: await useFixer().finish(parse(laptopTools.finish_fix.schema, input)) }
      case 'planner_show':
        await openPlannerWidget(params.widgetsManager)
        return { text: 'The window is open.' }
    }
  }

  function remind() {
    const due = planner.takeDue(Date.now())
    if (!due.length)
      return
    for (const { text, late } of due)
      showNotification({ title: late ? 'Missed reminder' : 'Reminder', body: text })
    broadcast(BrowserWindow.getAllWindows(), plannerDue, due)
  }

  defineInvokeHandler(params.context, laptopRunTool, ({ name, input }) => {
    // Models leave out an argument that is null, although the schema requires it.
    const missing = Object.fromEntries(Object.keys(laptopTools[name].schema.entries).map(key => [key, null]))
    return run(name, { ...missing, ...input as object })
  })
  defineInvokeHandler(params.context, plannerGet, () => planner.items())
  defineInvokeHandler(params.context, plannerApply, (change) => {
    planner.apply(parse(laptopTools.planner_change.schema, change), Date.now())
    return planner.items()
  })

  const timer = setInterval(remind, REMINDER_CHECK_MS)
  powerMonitor.on('resume', remind)
  app.once('before-quit', () => {
    clearInterval(timer)
    fixer?.dispose()
  })
}
