import type { ResponseTimeoutOptions } from '@proj-airi/stage-shared/request-timeout'

import { DEFAULT_RESPONSE_TIMEOUT_MS, fetchWithResponseTimeout } from '@proj-airi/stage-shared/request-timeout'

import { useAuthStore } from '../stores/auth'

/** The app has no account, so a request to an account server stops before it leaves the device. */
export class NoAccountError extends Error {
  constructor() {
    super('This app has no account server. The request was not sent.')
    this.name = 'NoAccountError'
  }
}

/**
 * Sends a request for an account, with the token of the account.
 *
 * This build has no sign-in, so there is no token and each call fails with a {@link NoAccountError}.
 * A request fails with a `TimeoutError` when the response headers do not arrive within `options.responseTimeoutMs`.
 * The default is {@link DEFAULT_RESPONSE_TIMEOUT_MS}.
 */
export async function authedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: ResponseTimeoutOptions,
): Promise<Response> {
  const { token } = useAuthStore()
  if (!token)
    throw new NoAccountError()

  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set('Authorization', `Bearer ${token}`)
  const timeoutMs = options?.responseTimeoutMs === undefined ? DEFAULT_RESPONSE_TIMEOUT_MS : options.responseTimeoutMs
  return await fetchWithResponseTimeout(fetch, input, { ...init, headers, credentials: 'omit' }, timeoutMs)
}
