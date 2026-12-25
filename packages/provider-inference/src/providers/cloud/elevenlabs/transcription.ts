import type { TranscriptionModel, TranscriptionResult } from '@xsai/audio'

import type { ModelInfo } from '../../../types'
import type { ElevenLabsConnection } from './client'

import { mean } from 'es-toolkit'

import { requestElevenLabs } from './client'

export const ELEVENLABS_TRANSCRIPTION_ID = 'elevenlabs-transcription'

/** The models that read a recording. The models list of ElevenLabs names only speech models. */
export const elevenLabsTranscriptionModels: ModelInfo[] = [
  { id: 'scribe_v3', name: 'Scribe v3', provider: ELEVENLABS_TRANSCRIPTION_ID },
  { id: 'scribe_v2', name: 'Scribe v2', provider: ELEVENLABS_TRANSCRIPTION_ID },
]

interface ElevenLabsTranscript {
  audio_duration_secs?: number | null
  language_code?: string
  text: string
  words?: { text: string, type: string, start?: number | null, end?: number | null, logprob?: number }[]
}

function toResult(transcript: ElevenLabsTranscript): TranscriptionResult {
  const words = (transcript.words ?? []).filter(word => word.type === 'word')
  const scores = words.flatMap(word => word.logprob === undefined ? [] : [word.logprob])
  const endSecond = transcript.audio_duration_secs ?? words.at(-1)?.end ?? 0

  return {
    text: transcript.text,
    language: transcript.language_code,
    durationInSeconds: transcript.audio_duration_secs ?? undefined,
    // ElevenLabs scores each word and has no segments. One segment with the mean score lets the
    // confidence filter of Hearing drop a recording that ElevenLabs did not understand.
    segments: scores.length === 0
      ? undefined
      : [{ startSecond: words[0]?.start ?? 0, endSecond, text: transcript.text, providerMetadata: { transcriptions: { avgLogprob: mean(scores) } } }],
    words: words.map(word => ({ text: word.text, startSecond: word.start ?? 0, endSecond: word.end ?? 0 })),
  }
}

/** Creates the transcription model of one ElevenLabs model. It sends a complete recording and gives one result. */
export function elevenLabsTranscription(connection: ElevenLabsConnection, model: string): TranscriptionModel {
  return async ({ audio, fileName, language, signal }) => {
    const body = new FormData()
    body.append('model_id', model)
    body.append('file', audio, fileName ?? 'audio')
    // Without this, a cough becomes a message such as "(coughs)".
    body.append('tag_audio_events', 'false')
    // ElevenLabs knows a language, not a region: `en`, not `en-US`. Without a language, it detects the language.
    const languageCode = language?.split('-')[0]
    if (languageCode)
      body.append('language_code', languageCode)

    const response = await requestElevenLabs(connection, 'v1/speech-to-text', { body, signal })
    const result = toResult(await response.json())
    return new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'transcription.start' })
        controller.enqueue({ ...result, type: 'transcription.end' })
        controller.close()
      },
    })
  }
}
