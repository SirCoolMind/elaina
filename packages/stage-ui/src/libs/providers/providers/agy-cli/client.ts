import { defineInvoke, defineStreamInvoke } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/electron/renderer'
import { errorMessageFrom } from '@moeru/std'
import { isElectronWindow, isStageTamagotchi } from '@proj-airi/stage-shared'
import { agyAsk, agyCancel, agyForgetSessions, agyGetStatus, agyOpenLogin } from '@proj-airi/stage-shared/agy'

/** Whether this window belongs to the desktop app, whose main process runs the CLI. */
export function isAgyHost(): boolean {
  return isStageTamagotchi() && typeof window !== 'undefined' && isElectronWindow(window)
}

function connect() {
  if (!isStageTamagotchi() || typeof window === 'undefined' || !isElectronWindow(window))
    throw new Error('Google Antigravity CLI needs the desktop app.')
  const { context } = createContext(window.electron.ipcRenderer)
  return {
    ask: defineStreamInvoke(context, agyAsk),
    cancel: defineInvoke(context, agyCancel),
    forgetSessions: defineInvoke(context, agyForgetSessions),
    getStatus: defineInvoke(context, agyGetStatus),
    openLogin: defineInvoke(context, agyOpenLogin),
  }
}

let client: ReturnType<typeof connect> | undefined

/** Returns the client of the main-process CLI service. One client serves the window for its whole life. */
export function getAgyClient() {
  client ??= connect()
  return client
}

/** Deletes the local CLI history of deleted chat sessions. Other hosts have no such history. */
export function forgetAgySessions(sessionIds: string[]): void {
  if (!isAgyHost() || sessionIds.length === 0)
    return
  getAgyClient().forgetSessions({ sessionIds }).catch(error => console.warn('[agy] Cannot delete the saved history:', errorMessageFrom(error)))
}
