import { defineInvokeEventa } from '@moeru/eventa'

/** The audio is 16-bit mono PCM at this rate. */
export const POCKET_TTS_SAMPLE_RATE = 24000

export interface PocketTtsSpeakInput {
  /** Identifies this request for {@link pocketTtsCancel}. */
  requestId: string
  text: string
  voice: string
}

/** `audio` is little-endian 16-bit mono PCM. A sample can continue in the next chunk. */
export type PocketTtsChunk = { audio: Uint8Array } | { error: string }

/** The voices in the folder of the program. The list is empty when the program is not installed. */
export const pocketTtsListVoices = defineInvokeEventa<string[]>('eventa:invoke:electron:pocket-tts:list-voices')
/** Starts the program with a voice, so the first sentence does not wait for the model. */
export const pocketTtsPrepare = defineInvokeEventa<void, { voice: string }>('eventa:invoke:electron:pocket-tts:prepare')
export const pocketTtsSpeak = defineInvokeEventa<PocketTtsChunk, PocketTtsSpeakInput>('eventa:invoke:electron:pocket-tts:speak')
export const pocketTtsCancel = defineInvokeEventa<void, { requestId: string }>('eventa:invoke:electron:pocket-tts:cancel')
