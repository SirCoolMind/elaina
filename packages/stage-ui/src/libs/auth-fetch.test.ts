import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '../stores/auth'
import { authedFetch } from './auth-fetch'

describe('authedFetch', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setActivePinia(createPinia())
    useAuthStore().token = 'access-token'
  })

  it('returns a 401 without a refresh when the caller turns the refresh off', async () => {
    const auth = useAuthStore()
    const refresh = vi.spyOn(auth, 'refreshTokenNow').mockResolvedValue('renewed-access-token')
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(null, { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const response = await authedFetch('https://api.example.test/api/v1/account/delete', { method: 'POST' }, { refreshOn401: false })

    expect(response.status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()
  })

  describe('response timeout', () => {
    function stallUntilAbort() {
      vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      })))
    }

    it('fails a request whose response headers do not arrive in 15 s', async () => {
      vi.useFakeTimers()
      try {
        stallUntilAbort()
        const pending = authedFetch('https://api.example.test/api/v1/audio/models')
        const assertion = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })

        await vi.advanceTimersByTimeAsync(15_000)

        await assertion
      }
      finally {
        vi.useRealTimers()
      }
    })

    it('uses the limit that the caller gives', async () => {
      vi.useFakeTimers()
      try {
        stallUntilAbort()
        let settled = false
        const pending = authedFetch('https://api.example.test/api/v1/openai/chat/completions', undefined, { responseTimeoutMs: 75_000 })
        void pending.catch(() => {}).finally(() => settled = true)

        await vi.advanceTimersByTimeAsync(15_000)
        expect(settled).toBe(false)

        await vi.advanceTimersByTimeAsync(60_000)
        await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
      }
      finally {
        vi.useRealTimers()
      }
    })
  })
})
