import type { InferOutput } from 'valibot'

import { defineEventa, defineInvokeEventa } from '@moeru/eventa'
import { array, boolean, description, maxLength, minLength, nullable, number, object, picklist, pipe, regex, strictObject, string } from 'valibot'

const plannerKind = picklist(['task', 'note', 'reminder'])
const plannerRepeat = picklist(['none', 'daily', 'weekdays', 'weekly'])

export const plannerItemSchema = object({
  id: string(),
  kind: plannerKind,
  text: string(),
  done: boolean(),
  createdAt: number(),
  /** When a reminder comes next, in milliseconds. Null for a task, a note, and a reminder that came. */
  dueAt: nullable(number()),
  repeat: plannerRepeat,
})
export const plannerSchema = object({ items: array(plannerItemSchema) })
export type PlannerItem = InferOutput<typeof plannerItemSchema>

export const fixRequestSchema = object({
  id: string(),
  title: string(),
  request: string(),
  /** `ready` waits for the decision of the user. `failed` has no change that the user can keep. */
  state: picklist(['working', 'ready', 'failed', 'kept', 'discarded']),
  step: string(),
  /** What Claude Code wrote about its work, or the reason of a failure. */
  summary: string(),
  files: array(string()),
  /** The commit where the work started. */
  base: string(),
  branch: string(),
  createdAt: number(),
})
export const fixRequestsSchema = object({ items: array(fixRequestSchema) })
export type FixRequest = InferOutput<typeof fixRequestSchema>

/**
 * The laptop tools. The main process runs them, and the model reads the names and the descriptions.
 * Every field is required, because strict tool schemas allow no optional field. Null means not given.
 */
export const laptopTools = {
  laptop_vitals: {
    description: 'Reads live facts about this laptop. Use it for questions about storage, disk space, memory, processor, graphics card, running apps, or what Vitals recorded.',
    schema: strictObject({
      view: pipe(picklist(['overview', 'apps', 'writes', 'folder']), description('overview: free and used space of each drive, memory, processor, graphics card, disk health. apps: running apps by memory. writes: what each app wrote to disk today and the total of the last days, as Vitals recorded it. folder: the size of each entry of one folder.')),
      path: pipe(nullable(string()), description('Only for the view folder: the full path of a folder, for example C:\\Projects. Otherwise null.')),
    }),
  },
  wsl_status: {
    description: 'Reads what WSL Launch Manager shows: the Linux systems, the web projects in devbox with their address and whether they are on, their workers, and the database containers. Use it for every question about WSL, a local project, or a container.',
    schema: strictObject({}),
  },
  wsl_switch: {
    description: 'Turns one devbox project or one container on or off. The app asks the user in a window before it changes anything. Use it only when the user asks for the change.',
    schema: strictObject({
      kind: picklist(['project', 'container']),
      name: pipe(string(), description('The exact name from wsl_status.')),
      on: boolean(),
    }),
  },
  project_readme: {
    description: 'Reads the README of one devbox project, to explain what the project is and how it works.',
    schema: strictObject({ name: pipe(string(), description('The exact project name from wsl_status.')) }),
  },
  ssh_servers: {
    description: 'Lists the servers that are saved in SSH Manager: name, group, address, user, and last use. It never returns passwords or notes. It cannot run commands on a server.',
    schema: strictObject({ check: pipe(boolean(), description('True to also test which servers answer on their SSH port now. It takes some seconds.')) }),
  },
  open_on_laptop: {
    description: 'Opens one of the programs of the user, or a devbox project in the browser. Use it only when the user asks to open something.',
    schema: strictObject({ name: pipe(string(), description('"Vitals", "WSL Launch Manager", "SSH Manager", or the exact name of a devbox project.')) }),
  },
  look_at_screen: {
    description: 'Takes one picture of the screen where the mouse is. Use it only when the user asks about something on the screen, for example "what is this error?" or "look at this".',
    schema: strictObject({}),
  },
  planner_list: {
    description: 'Lists the tasks, notes, and reminders of the user, with the time now. Call it before you complete or delete an item.',
    schema: strictObject({}),
  },
  planner_change: {
    description: 'Adds, completes, reopens, or deletes one task, note, or reminder. At the time of a reminder, the app shows a notification and you tell the user. Use a reminder when the user gives a time.',
    schema: strictObject({
      action: picklist(['add', 'complete', 'reopen', 'delete']),
      id: pipe(nullable(string()), description('The id from planner_list. Null for add.')),
      kind: pipe(nullable(plannerKind), description('Only for add.')),
      text: pipe(nullable(string()), description('Only for add: the words of the item.')),
      inMinutes: pipe(nullable(number()), description('Only for a new reminder: minutes from now, for example 10. Otherwise null.')),
      at: pipe(nullable(string()), description('Only for a new reminder at a clock time: local time as YYYY-MM-DDTHH:mm. Otherwise null. planner_list gives the time now.')),
      repeat: pipe(nullable(plannerRepeat), description('Only for a new reminder.')),
    }),
  },
  request_fix: {
    description: 'Hands a fault or a missing feature of this app, Elaina, to Claude Code. It works on a separate copy of the source code. The app shows the user your text and asks first. It takes many minutes, and the app tells you the result later. Use it only when the user asks for a change of the app itself.',
    schema: strictObject({
      title: pipe(string(), minLength(1), maxLength(70), regex(/^[^\r\n]+$/), description('What to change, in a few English words, for example: Keep the chat window on top.')),
      request: pipe(string(), minLength(1), maxLength(2000), description('The complete request for a programmer who does not know this chat: what the user does, what happens now, and what must happen. Write only what the user told you or a tool showed. Leave out private data.')),
    }),
  },
  fix_status: {
    description: 'Lists the requests that went to Claude Code, newest first: the state, the current step, the summary, and the changed files.',
    schema: strictObject({}),
  },
  finish_fix: {
    description: 'Ends one request. The app asks the user in a window. keep: adds a change that is ready to the app, then the app closes, builds again, and opens. discard: removes the change, or stops the work on it. Use it only when the user decides this.',
    schema: strictObject({
      id: pipe(string(), description('The id from fix_status.')),
      action: picklist(['keep', 'discard']),
    }),
  },
  planner_show: {
    description: 'Opens the small window with the tasks, notes, and reminders on the desktop.',
    schema: strictObject({}),
  },
} as const

export type LaptopToolName = keyof typeof laptopTools
export type PlannerChange = InferOutput<typeof laptopTools.planner_change.schema>

export interface LaptopToolResult {
  text: string
  /** A picture as a data URL. */
  image?: string
}

export const laptopRunTool = defineInvokeEventa<LaptopToolResult, { name: LaptopToolName, input: unknown }>('eventa:invoke:electron:laptop:run-tool')

export const plannerGet = defineInvokeEventa<PlannerItem[]>('eventa:invoke:electron:planner:get')
export const plannerApply = defineInvokeEventa<PlannerItem[], PlannerChange>('eventa:invoke:electron:planner:apply')
export const plannerChanged = defineEventa<PlannerItem[]>('eventa:event:electron:planner:changed')
/** Reminders whose time came. `late` is true when the app was not running at that time. */
export const plannerDue = defineEventa<Array<{ text: string, late: boolean }>>('eventa:event:electron:planner:due')
/** A request to Claude Code that ended with a change that is ready, or that failed. */
export const fixFinished = defineEventa<Pick<FixRequest, 'id' | 'title' | 'state' | 'summary'>>('eventa:event:electron:fix:finished')
