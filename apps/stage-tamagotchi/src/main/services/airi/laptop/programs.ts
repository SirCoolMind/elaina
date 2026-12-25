import process from 'node:process'

import { access } from 'node:fs/promises'
import { join } from 'node:path'

import { shell } from 'electron'

/** The programs of the user that the assistant knows, with the file name of each Start menu shortcut. */
export const programs = {
  'Vitals': 'Vitals.lnk',
  'WSL Launch Manager': 'WSL-Launch-Manager.lnk',
  'SSH Manager': 'SSH Manager.lnk',
} as const

export type ProgramName = keyof typeof programs

function shortcutOf(name: ProgramName) {
  return join(process.env.APPDATA ?? '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', programs[name])
}

/** The directory where the shortcut starts the program. The settings of a program can be there. */
export function programDirectory(name: ProgramName): string | undefined {
  try {
    return shell.readShortcutLink(shortcutOf(name)).cwd || undefined
  }
  catch {
    return undefined
  }
}

/** Finds a program by the name that the model wrote, without regard to case and to separators. */
export function findProgram(name: string): ProgramName | undefined {
  const plain = (value: string) => value.toLowerCase().replaceAll(/[^a-z]/g, '')
  return (Object.keys(programs) as ProgramName[]).find(program => plain(program) === plain(name))
}

export async function openProgram(name: ProgramName): Promise<void> {
  const path = shortcutOf(name)
  await access(path).catch(() => {
    throw new Error(`${name} has no shortcut in the Start menu.`)
  })
  const problem = await shell.openPath(path)
  if (problem)
    throw new Error(problem)
}
