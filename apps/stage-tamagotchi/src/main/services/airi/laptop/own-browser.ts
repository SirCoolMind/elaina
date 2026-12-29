import type { BrowserBridge } from './browser-bridge'

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { env } from 'node:process'

/** The start of Brave, or the next try of an extension that lost the connection, which happens each 30 seconds. */
const CONNECT_TIMEOUT_MS = 40_000
const SCRIPTS = ['background.js', 'page.js']

export function findBrave(): string | undefined {
  return [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
    .filter(folder => folder !== undefined)
    .map(folder => join(folder, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'))
    .find(path => existsSync(path))
}

/**
 * Writes the extension for the browser of the character.
 *
 * It has the same code as the extension of the user. Its manifest gives it all websites, because no person clicks a
 * share button there. `own.json` tells the code where to connect.
 */
export async function writeOwnExtension(source: string, target: string, port: number): Promise<void> {
  await mkdir(target, { recursive: true })
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8')) as Record<string, unknown>
  await Promise.all([
    ...SCRIPTS.map(async file => writeFile(join(target, file), await readFile(join(source, file)))),
    writeFile(join(target, 'manifest.json'), JSON.stringify({ ...manifest, name: 'Elaina: her own browser', description: 'Lets the Elaina app on this computer use this browser.', host_permissions: ['http://*/*', 'https://*/*'] }, null, 2)),
    writeFile(join(target, 'own.json'), JSON.stringify({ url: `ws://127.0.0.1:${port}/own` })),
  ])
}

/** Creates the profile. Brave asks where to save each file by default, and the character cannot answer that window. */
async function createProfile(profile: string): Promise<void> {
  const preferences = join(profile, 'Default', 'Preferences')
  if (existsSync(preferences))
    return
  await mkdir(join(profile, 'Default'), { recursive: true })
  await writeFile(preferences, JSON.stringify({ download: { prompt_for_download: false } }))
}

/**
 * The browser that belongs to the character: Brave with its own profile.
 *
 * The profile starts without the sign-ins, the history, and the tabs of the user. Brave loads the extension at each
 * start, so the user installs nothing.
 */
export class OwnBrowser {
  private starting: Promise<string> | undefined

  constructor(private readonly options: { bridge: BrowserBridge, extensionFolder: string, dataFolder: string }) {}

  /** Starts the browser if it does not run, and returns the ID of its connection. */
  async connect(): Promise<string> {
    const connected = this.options.bridge.own()
    if (connected)
      return connected
    this.starting ??= this.start().finally(() => this.starting = undefined)
    return this.starting
  }

  private async start(): Promise<string> {
    const { bridge, dataFolder, extensionFolder } = this.options
    const brave = findBrave()
    if (!brave)
      throw new Error('Brave is not installed. Ask the user to install it from brave.com, and then try again.')
    const extension = join(dataFolder, 'extension')
    await writeOwnExtension(extensionFolder, extension, bridge.port)
    const profile = join(dataFolder, 'profile')
    await createProfile(profile)
    const child = spawn(brave, [`--user-data-dir=${profile}`, `--load-extension=${extension}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { detached: true, stdio: 'ignore' })
    const failed = new Promise<never>((_, reject) => child.once('error', reject))
    child.unref()
    return Promise.race([failed, bridge.waitForOwn(CONNECT_TIMEOUT_MS)])
  }
}
