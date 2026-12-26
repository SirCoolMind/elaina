/**
 * What a module can do now:
 * - `online`: its server on this computer answers.
 * - `ready`: its provider passed its check. The provider is a cloud service or a program that the app starts.
 * - `offline`: its server on this computer does not answer.
 * - `failed`: its provider failed its check.
 * - `checking`: no check finished yet.
 * - `not-set-up`: it is on, but the provider, the model, or the voice is missing.
 * - `on` and `off`: the switch of a module, or of a module without a provider to check.
 */
export type ModuleState = 'online' | 'ready' | 'offline' | 'failed' | 'checking' | 'not-set-up' | 'on' | 'off'

/** The result of the check of one provider. */
export interface ProviderConnection {
  state: Extract<ModuleState, 'online' | 'ready' | 'offline' | 'failed' | 'checking' | 'not-set-up'>
  /** Why the provider does not work. */
  detail?: string
}

export interface ModuleStatus {
  state: ModuleState
  detail?: string
}

/** The state of a module that needs a provider. A missing selection comes before the connection, because the module cannot start without it. */
export function moduleStatusOf(module: { enabled: boolean, configured: boolean, connection?: ProviderConnection }): ModuleStatus {
  if (!module.enabled)
    return { state: 'off' }
  if (!module.configured)
    return { state: 'not-set-up' }
  return module.connection ?? { state: 'checking' }
}

/** Joins the chosen provider, model, and voice into one line. */
export function selectionTextOf(parts: Array<string | undefined>): string {
  return [...new Set(parts.map(part => part?.trim()).filter(Boolean))].join(' · ')
}

/**
 * Whether a server answers. Any HTTP status counts, because an error status also proves that the server runs.
 * The request holds no credentials.
 */
export async function serverAnswers(baseUrl: string, timeoutMs = 3000): Promise<boolean> {
  try {
    const url = new URL('models', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`)
    // A server without CORS headers still counts, so the response stays opaque.
    await fetch(url, { cache: 'no-store', credentials: 'omit', mode: 'no-cors', signal: AbortSignal.timeout(timeoutMs) })
    return true
  }
  catch {
    return false
  }
}
