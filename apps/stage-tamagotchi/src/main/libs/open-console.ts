import { runCommand } from './run-command'

export function powershellQuote(value: string) {
  return `'${value.replaceAll('\'', '\'\'')}'`
}

/**
 * Opens a visible PowerShell window that runs a script and stays open.
 * A console child of a GUI process inherits no usable console handles. `Start-Process` gives the script its own window.
 */
export async function openConsole(script: string, env?: NodeJS.ProcessEnv): Promise<void> {
  const consoleArguments = `-NoProfile -NoExit -Command "${script}"`
  const result = await runCommand('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Start-Process -FilePath powershell.exe -ArgumentList ${powershellQuote(consoleArguments)}`,
  ], { env, timeoutMs: 15_000 })
  if (result.code !== 0)
    throw new Error(result.stderr.trim() || 'Cannot open the PowerShell window.')
}
