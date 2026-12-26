import type { PocketTtsChunk } from '@proj-airi/stage-shared/pocket-tts'

import { generateSpeech, streamSpeech } from '@xsai/audio'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { providerPocketTts } from '.'

const invokes = vi.hoisted(() => ({ cancel: vi.fn(async () => {}), speak: vi.fn() }))

vi.mock('@moeru/eventa/adapters/electron/renderer', () => ({ createContext: () => ({ context: {} }) }))
vi.mock('@moeru/eventa', async importOriginal => ({
  ...await importOriginal<typeof import('@moeru/eventa')>(),
  defineInvoke: () => invokes.cancel,
  defineStreamInvoke: () => invokes.speak,
}))

const pcm = { speech: { outputFormat: 'pcm' as const } }

function answer(...chunks: PocketTtsChunk[]) {
  invokes.speak.mockImplementation(() => new ReadableStream({
    start(controller) {
      for (const chunk of chunks)
        controller.enqueue(chunk)
      controller.close()
    },
  }))
}

async function createSpeech() {
  const provider = await providerPocketTts.createProvider({})
  if (!('speech' in provider))
    throw new Error('The provider cannot speak.')
  return provider.speech('english')
}

describe('pocket tts provider', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('RUNTIME_ENVIRONMENT', 'electron')
    vi.stubGlobal('window', { electron: { ipcRenderer: {} }, location: {} })
  })

  it('streams samples for playback that starts early', async () => {
    answer({ audio: Uint8Array.of(1, 2, 3) }, { audio: Uint8Array.of(4) })
    const response = await streamSpeech(await createSpeech(), { input: 'Hi', voice: 'azelma', providerOptions: pcm })

    expect(response.headers.get('Content-Type')).toBe('audio/pcm')
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3, 4])
    expect(invokes.speak).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hi', voice: 'azelma' }))
  })

  it('gives a complete WAV file when the caller does not ask for samples', async () => {
    answer({ audio: Uint8Array.of(1, 2, 3, 4) })
    const file = new Uint8Array(await (await generateSpeech(await createSpeech(), { input: 'Hi', voice: 'azelma' })).arrayBuffer())

    expect(new TextDecoder().decode(file.subarray(0, 4))).toBe('RIFF')
    expect([...file.subarray(44)]).toEqual([1, 2, 3, 4])
  })

  it('rejects when the program fails before the first sample', async () => {
    answer({ error: 'no voice' })
    await expect(streamSpeech(await createSpeech(), { input: 'Hi', voice: 'azelma', providerOptions: pcm })).rejects.toThrow('no voice')
  })

  it('stops the program when the caller interrupts the speech', async () => {
    answer({ audio: Uint8Array.of(1, 2) })
    const controller = new AbortController()
    await streamSpeech(await createSpeech(), { input: 'Hi', voice: 'azelma', signal: controller.signal, providerOptions: pcm })
    controller.abort()

    expect(invokes.cancel).toHaveBeenCalledWith({ requestId: invokes.speak.mock.calls[0][0].requestId })
  })
})
