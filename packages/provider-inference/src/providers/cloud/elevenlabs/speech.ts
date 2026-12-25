import type { SpeechModel } from '@xsai/audio'

import type { ModelInfo, VoiceInfo } from '../../../types'
import type { ElevenLabsConnection } from './client'

import { clamp } from 'es-toolkit'

import { ElevenLabsError, requestElevenLabs } from './client'

export const ELEVENLABS_SPEECH_ID = 'elevenlabs'

/** ElevenLabs gives at most this many voices for one request. */
const VOICES_PER_PAGE = 100
/** Stops a list that never ends. An account with more voices still gets the first ones. */
const MAX_VOICE_PAGES = 10

/** The speech models to offer first, the fastest at the top. They are also the list for a key that cannot read models. */
const speechModels = [
  { id: 'eleven_flash_v2_5', name: 'Eleven Flash v2.5' },
  { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' },
  { id: 'eleven_v4', name: 'Eleven v4' },
  { id: 'eleven_v3', name: 'Eleven v3' },
  { id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2' },
]

/** The voice controls of the settings page. An absent control keeps the value that ElevenLabs saved for the voice. */
export interface ElevenLabsVoiceSettings {
  similarityBoost?: number
  speed?: number
  stability?: number
  style?: number
  useSpeakerBoost?: boolean
}

interface ElevenLabsModel {
  model_id: string
  name?: string
  description?: string
  can_do_text_to_speech?: boolean
}

interface ElevenLabsVoice {
  voice_id: string
  name?: string
  description?: string | null
  labels?: Record<string, string>
  preview_url?: string | null
  verified_languages?: { language: string, locale?: string | null }[] | null
}

function toRequestSettings(model: string, settings: ElevenLabsVoiceSettings) {
  const { similarityBoost, speed, stability, style, useSpeakerBoost } = settings
  return {
    similarity_boost: similarityBoost,
    // ElevenLabs refuses a speed outside this range.
    speed: speed === undefined ? undefined : clamp(speed, 0.7, 1.2),
    // Eleven v3 has three steps of stability and refuses each value between them.
    stability: stability !== undefined && model.startsWith('eleven_v3') ? Math.round(stability * 2) / 2 : stability,
    style,
    use_speaker_boost: useSpeakerBoost,
  }
}

/**
 * Creates the speech model of one ElevenLabs model.
 *
 * The answer is an MP3 file. With the output format `pcm`, it is a stream of mono 16-bit samples at 24 kHz, and it
 * starts before ElevenLabs finishes the sentence.
 */
export function elevenLabsSpeech(connection: ElevenLabsConnection, model: string, settings: ElevenLabsVoiceSettings = {}): SpeechModel {
  return async ({ input, providerOptions, signal, voice }) => {
    const pcm = providerOptions?.speech?.outputFormat === 'pcm'
    const path = `v1/text-to-speech/${encodeURIComponent(voice)}${pcm ? '/stream' : ''}`
    return await requestElevenLabs(connection, path, {
      query: { output_format: pcm ? 'pcm_24000' : 'mp3_44100_128' },
      body: { text: input, model_id: model, voice_settings: toRequestSettings(model, settings) },
      signal,
    })
  }
}

function toModelInfo(model: { id: string, name: string, description?: string }): ModelInfo {
  return { ...model, provider: ELEVENLABS_SPEECH_ID }
}

/** Lists the models that can speak. A key without the permission to read models gets the known models. */
export async function listElevenLabsSpeechModels(connection: ElevenLabsConnection): Promise<ModelInfo[]> {
  let models: ElevenLabsModel[]
  try {
    models = await (await requestElevenLabs(connection, 'v1/models')).json()
  }
  catch (error) {
    if (error instanceof ElevenLabsError && error.isPermissionError)
      return speechModels.map(toModelInfo)
    throw error
  }

  const rankOf = (id: string) => {
    const rank = speechModels.findIndex(model => model.id === id)
    return rank < 0 ? speechModels.length : rank
  }
  return models
    .filter(model => model.can_do_text_to_speech)
    .sort((a, b) => rankOf(a.model_id) - rankOf(b.model_id))
    .map(model => toModelInfo({ id: model.model_id, name: model.name || model.model_id, description: model.description }))
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' })

function languagesOf(voice: ElevenLabsVoice): VoiceInfo['languages'] {
  const codes = new Set<string>()
  if (voice.labels?.language)
    codes.add(voice.labels.language)
  for (const { language, locale } of voice.verified_languages ?? [])
    codes.add(locale || language)

  return [...codes].flatMap((code) => {
    // A label is free text, so it can be something else than a language code.
    try {
      return [{ code, title: languageNames.of(code) ?? code }]
    }
    catch {
      return []
    }
  })
}

async function fetchAccountVoices(connection: ElevenLabsConnection, signal?: AbortSignal): Promise<ElevenLabsVoice[]> {
  const voices: ElevenLabsVoice[] = []
  let pageToken: string | undefined
  for (let page = 0; page < MAX_VOICE_PAGES; page++) {
    const response = await requestElevenLabs(connection, 'v2/voices', {
      query: { page_size: String(VOICES_PER_PAGE), next_page_token: pageToken },
      signal,
    })
    const answer = await response.json() as { voices: ElevenLabsVoice[], has_more?: boolean, next_page_token?: string | null }
    voices.push(...answer.voices)
    pageToken = answer.next_page_token ?? undefined
    if (!answer.has_more || !pageToken)
      break
  }

  return voices
}

/** ElevenLabs gives its standard voices to everybody, without a key. */
async function fetchStandardVoices({ baseUrl }: ElevenLabsConnection, signal?: AbortSignal): Promise<ElevenLabsVoice[]> {
  const response = await requestElevenLabs({ baseUrl }, 'v1/voices', { signal })
  return (await response.json() as { voices: ElevenLabsVoice[] }).voices
}

/** Lists every voice of the account. A key without the permission to read voices gets the standard voices. */
export async function listElevenLabsVoices(connection: ElevenLabsConnection, signal?: AbortSignal): Promise<VoiceInfo[]> {
  const voices = await fetchAccountVoices(connection, signal).catch((error) => {
    if (error instanceof ElevenLabsError && error.isPermissionError)
      return fetchStandardVoices(connection, signal)
    throw error
  })

  return voices.map(voice => ({
    id: voice.voice_id,
    name: voice.name || voice.voice_id,
    provider: ELEVENLABS_SPEECH_ID,
    description: voice.description || undefined,
    gender: voice.labels?.gender,
    previewURL: voice.preview_url || undefined,
    languages: languagesOf(voice),
  }))
}
