import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '../stores/auth'
import { authedFetch, NoAccountError } from './auth-fetch'

describe('authedFetch', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('sends nothing without an account', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response())
    vi.stubGlobal('fetch', fetchMock)

    await expect(authedFetch('https://api.example.test/v1/items')).rejects.toBeInstanceOf(NoAccountError)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails a request whose response headers do not arrive in 15 s', async () => {
    vi.useFakeTimers()
    useAuthStore().token = 'access-token'
    vi.stubGlobal('fetch', vi.fn<typeof fetch>((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })))
    const assertion = expect(authedFetch('https://api.example.test/v1/items')).rejects.toMatchObject({ name: 'TimeoutError' })

    await vi.advanceTimersByTimeAsync(15_000)

    await assertion
  })
})
