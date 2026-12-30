import { afterEach, describe, expect, it, vi } from 'vitest'

import { providerGlobalStt } from '.'

afterEach(() => {
  vi.unstubAllGlobals()
})

const listModels = (config = {}) => providerGlobalStt.extraMethods!.listModels!(config, {} as never)

describe('models of the GlobalSTT server', () => {
  it('lists the models with the names of the server', async () => {
    const send = vi.fn(async (_url: URL) => Response.json({ object: 'list', data: [
      { id: 'tinyasr', name: 'TinyASR', description: 'Malay and English', active: true },
      { id: 'whisper-large-v3-turbo' },
    ] }))
    vi.stubGlobal('fetch', send)

    const models = await listModels()

    expect(String(send.mock.calls[0][0])).toBe('http://127.0.0.1:8178/v1/models')
    expect(models).toMatchObject([
      { id: 'tinyasr', name: 'TinyASR', description: 'Malay and English' },
      { id: 'whisper-large-v3-turbo', name: 'whisper-large-v3-turbo', description: '' },
    ])
  })

  it('keeps the path of an address without a last slash', async () => {
    const send = vi.fn(async (_url: URL) => Response.json({ data: [] }))
    vi.stubGlobal('fetch', send)

    await listModels({ baseUrl: 'http://127.0.0.1:9000/v1' })

    expect(String(send.mock.calls[0][0])).toBe('http://127.0.0.1:9000/v1/models')
  })

  it('tells the user how to start a server that does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    }))
    await expect(listModels()).rejects.toThrow('Start GlobalSTT')
  })

  it('tells the user to restart a server without a model list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    await expect(listModels()).rejects.toThrow('start it again')
  })
})
