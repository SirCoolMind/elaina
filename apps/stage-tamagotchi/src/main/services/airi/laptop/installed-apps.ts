import { spawn } from 'node:child_process'

import { array, object, parse, string } from 'valibot'

import { queryPowerShell } from './vitals'

/** An app of the Start menu. Windows opens it by `id`, also when it comes from the Microsoft Store. */
export interface InstalledApp { name: string, id: string }

/** A page or a document of the Start menu is not an app. */
const NOT_AN_APP = /^https?:|\.(?:url|html?|chm|pdf|txt|rtf|docx?)$/i
/** The Start menu also lists programs that remove or repair another one. The character never opens these. */
const REMOVER = /uninst|unins\d|\bremove\b|\brepair\b|\bmaintenance tool\b|\bfactory reset\b/i
const LISTED_NAMES = 8

const plain = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

/** Lists the apps of the Start menu that the character can open. */
export async function readInstalledApps(): Promise<InstalledApp[]> {
  const rows = parse(array(object({ name: string(), id: string() })), await queryPowerShell('Get-StartApps | ForEach-Object { [pscustomobject]@{ name = $_.Name; id = $_.AppID } }'))
  return rows.filter(({ name, id }) => !NOT_AN_APP.test(id) && !REMOVER.test(name) && !REMOVER.test(id))
}

/** The names with the first words as initials, for example "vscode" for "Visual Studio Code". */
function shortForms(name: string): string[] {
  const words = name.split(/\s+/).map(plain).filter(Boolean)
  return words.slice(1).map((_, index) => words.slice(0, index + 2).map(word => word[0]).join('') + words.slice(index + 2).join(''))
}

/** Finds the apps with a name that the user or the model wrote. More than one app means that the name is not clear. */
export function findApps(apps: InstalledApp[], name: string): { apps: InstalledApp[], exact: boolean } {
  const wanted = plain(name)
  if (!wanted)
    return { apps: [], exact: false }
  const same = apps.find(app => plain(app.name) === wanted)
  if (same)
    return { apps: [same], exact: true }
  // "Opera GX" is "Opera GX Browser", and "Chrome" is "Google Chrome".
  const starts = apps.filter(app => plain(app.name).startsWith(wanted))
  if (starts.length === 1)
    return { apps: starts, exact: false }
  const parts = apps.filter(app => plain(app.name).includes(wanted))
  return { apps: parts.length ? parts : apps.filter(app => shortForms(app.name).includes(wanted)), exact: false }
}

/** Tells the model which names it can use when several apps have the name. */
export function describeChoice(apps: InstalledApp[]): string {
  return `More than one app has this name: ${apps.slice(0, LISTED_NAMES).map(({ name }) => name).join(', ')}. Use one exact name, or ask the user.`
}

/** Opens an app without arguments, as a click in the Start menu does. The ID comes from Windows, never from the model. */
export async function openInstalledApp({ id }: InstalledApp): Promise<void> {
  // The Windows shell starts the app, so it stays open after this app closes.
  const child = spawn('explorer.exe', [`shell:AppsFolder\\${id}`], { stdio: 'ignore', detached: true, shell: false })
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  child.unref()
}
