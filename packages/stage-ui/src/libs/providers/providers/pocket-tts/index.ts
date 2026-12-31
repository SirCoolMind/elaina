import type { PocketTtsChunk } from '@proj-airi/stage-shared/pocket-tts'

import { defineInvoke, defineStreamInvoke } from '@moeru/eventa'
import { createContext } from '@moeru/eventa/adapters/electron/renderer'
import { toWavFromPCM16 } from '@proj-airi/audio/encoding'
import { isElectronWindow, isStageTamagotchi } from '@proj-airi/stage-shared'
import { POCKET_TTS_SAMPLE_RATE, pocketTtsCancel, pocketTtsListVoices, pocketTtsPrepare, pocketTtsSpeak } from '@proj-airi/stage-shared/pocket-tts'
import { capitalize } from 'es-toolkit'
import { z } from 'zod'

import { defineProvider } from '../registry'

export const POCKET_TTS_PROVIDER_ID = 'pocket-tts'
/** The program has one English model. */
export const POCKET_TTS_MODEL = 'english'

const configSchema = z.object({})

function isHost(): boolean {
  return isStageTamagotchi() && typeof window !== 'undefined' && isElectronWindow(window)
}

function connect() {
  if (typeof window === 'undefined' || !isElectronWindow(window))
    throw new Error('Pocket TTS needs the desktop app.')
  const { context } = createContext(window.electron.ipcRenderer)
  return {
    cancel: defineInvoke(context, pocketTtsCancel),
    listVoices: defineInvoke(context, pocketTtsListVoices),
    prepare: defineInvoke(context, pocketTtsPrepare),
    speak: defineStreamInvoke(context, pocketTtsSpeak),
  }
}

let client: ReturnType<typeof connect> | undefined

function getClient() {
  client ??= connect()
  return client
}

/** Loads the voice in the main process, so the first sentence does not wait for it. */
export async function preparePocketTts(voice: string): Promise<void> {
  await getClient().prepare({ voice })
}

/** Turns the chunks into bytes. An error before the first sample rejects here, so the caller sees a failed request and not an empty sound. */
async function toAudioStream(chunks: ReadableStream<PocketTtsChunk>): Promise<ReadableStream<Uint8Array<ArrayBuffer>>> {
  const reader = chunks.getReader()
  const read = async () => {
    const { done, value } = await reader.read()
    if (done)
      return undefined
    if ('error' in value)
      throw new Error(value.error)
    return new Uint8Array(value.audio)
  }
  let next = await read()
  return new ReadableStream({
    async pull(controller) {
      const audio = next ?? await read()
      next = undefined
      if (audio)
        controller.enqueue(audio)
      else
        controller.close()
    },
    cancel: reason => reader.cancel(reason),
  })
}

export const providerPocketTts = defineProvider<z.input<typeof configSchema>, typeof POCKET_TTS_PROVIDER_ID>({
  id: POCKET_TTS_PROVIDER_ID,
  name: 'Pocket TTS',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.pocket-tts.title'),
  description: 'Fast English voices that run on the processor of this computer.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.pocket-tts.description'),
  tasks: ['text-to-speech'],
  icon: 'i-solar:user-speak-rounded-bold-duotone',
  requiresCredentials: false,
  isAvailableBy: isHost,
  createProviderConfig: () => configSchema,
  createProvider: () => ({
    speech: () => async ({ input, providerOptions, signal, voice }) => {
      signal?.throwIfAborted()
      const { cancel, speak } = getClient()
      const requestId = crypto.randomUUID()
      // After the last sample, a cancel finds no request.
      signal?.addEventListener('abort', () => void cancel({ requestId }).catch(() => {}), { once: true })
      const audio = await toAudioStream(speak({ requestId, text: input, voice }))
      signal?.throwIfAborted()
      if (providerOptions?.speech?.outputFormat === 'pcm')
        return new Response(audio, { headers: { 'Content-Type': 'audio/pcm' } })
      const pcm = new Uint8Array(await new Response(audio).arrayBuffer())
      return new Response(toWavFromPCM16(pcm, POCKET_TTS_SAMPLE_RATE), { headers: { 'Content-Type': 'audio/wav' } })
    },
  }),
  validationRequiredWhen: () => true,
  validators: {
    validateConfig: [
      ({ t }) => ({
        id: 'pocket-tts:check-installation',
        name: t('settings.pages.providers.provider.pocket-tts.validator'),
        validator: async () => {
          const voices = await getClient().listVoices()
          const reason = voices.length > 0 ? '' : t('settings.pages.providers.provider.pocket-tts.not-installed')
          return { errors: reason ? [{ error: new Error(reason) }] : [], reason, reasonKey: '', valid: !reason }
        },
      }),
    ],
  },
  extraMethods: {
    listModels: async () => [{ id: POCKET_TTS_MODEL, name: 'English', provider: POCKET_TTS_PROVIDER_ID }],
    voiceCatalogConfig: () => ({}),
    listVoices: async () => (await getClient().listVoices()).map(id => ({
      id,
      name: capitalize(id),
      provider: POCKET_TTS_PROVIDER_ID,
      languages: [{ code: 'en', title: 'English' }],
    })),
  },
})
