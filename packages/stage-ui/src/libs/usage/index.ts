import type { UsageTask } from '@proj-airi/stage-shared/usage'

import { defineInvoke } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/electron/renderer'
import { errorMessageFrom } from '@moeru/std'
import { isElectronWindow, isStageTamagotchi } from '@proj-airi/stage-shared'
import { usageRecord } from '@proj-airi/stage-shared/usage'

import { useProviderConfigStore } from '../../stores/providers/config'
import { resolveProviderAttributes } from '../providers/attributes'

export interface ModelUsage {
  task: UsageTask
  provider: string
  model: string
  inputTokens?: number
  cachedInputTokens?: number
  outputTokens?: number
  characters?: number
}

function connect() {
  if (!isStageTamagotchi() || typeof window === 'undefined' || !isElectronWindow(window))
    return undefined
  return defineInvoke(createContext(window.electron.ipcRenderer).context, usageRecord)
}

let send: ReturnType<typeof connect>

function runsOnThisComputer(provider: string): boolean {
  if (resolveProviderAttributes({ id: provider }).pricing === 'free')
    return true
  const { baseUrl } = useProviderConfigStore().getProviderConfig(provider) ?? {}
  return typeof baseUrl === 'string' && URL.canParse(baseUrl) && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseUrl).hostname)
}

/**
 * Adds one request to the usage of today. Only the desktop app keeps usage, and it stays on the computer.
 * A failure must not disturb the request, so this function never throws.
 */
export function recordModelUsage(usage: ModelUsage): void {
  try {
    send ??= connect()
    send?.({ ...usage, local: runsOnThisComputer(usage.provider) })
      .catch(error => console.warn('[usage] Cannot save the usage:', errorMessageFrom(error)))
  }
  catch (error) {
    console.warn('[usage] Cannot save the usage:', errorMessageFrom(error))
  }
}
