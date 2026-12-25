import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAuthStore } from '../stores/auth'
import { useCloudFetch } from './cloud'

describe('cloud request boundary', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.restoreAllMocks()
  })

  it('uses the Cloud origin, current bearer, and caller cancellation', async () => {
    const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ flags: [] }))
    useAuthStore().token = 'test-access-token'
    const controller = new AbortController()
    await useCloudFetch()('/v1/feature-flags', { signal: controller.signal })
    expect(network).toHaveBeenCalledTimes(1)
    const [url, init] = network.mock.calls[0]!
    expect(String(url)).toBe('https://cloud.invalid/v1/feature-flags')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-access-token')
    expect(init?.credentials).toBe('omit')
    // The response timeout combines its own signal with the caller's. Cancelling the caller still cancels the request.
    expect(init?.signal?.aborted).toBe(false)
    controller.abort()
    expect(init?.signal?.aborted).toBe(true)
  })

  it('sends nothing without an account', async () => {
    const network = vi.spyOn(globalThis, 'fetch')
    useAuthStore().token = null
    await expect(useCloudFetch()('/v1/feature-flags')).rejects.toThrow('no account server')
    expect(network).not.toHaveBeenCalled()
  })

  it('rejects off-origin URLs before sending account credentials', () => {
    const network = vi.spyOn(globalThis, 'fetch')
    const cloudFetch = useCloudFetch()
    expect(() => cloudFetch('https://other.example.test/flags')).toThrow('Cloud origin')
    expect(() => cloudFetch('//other.example.test/flags')).toThrow('Cloud origin')
    expect(network).not.toHaveBeenCalled()
  })
})
