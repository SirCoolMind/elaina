import type { ProviderTranslator, SpeechProvider, TranscriptionProvider } from '../../../types'

import { generateSpeech, generateTranscription, streamSpeech } from '@xsai/audio'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { providerElevenLabsSpeech, providerElevenLabsTranscription } from '.'

const translate = ((key: string) => key) as unknown as ProviderTranslator
const config = { apiKey: ' test-key ' }

function answerWith(answer: (url: URL, init: RequestInit) => Response) {
  const calls: { url: URL, init: RequestInit }[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    calls.push({ url: input, init })
    return answer(input, init)
  }))
  return calls
}

function refuse(status: string, message: string) {
  return Response.json({ detail: { status, message } }, { status: 401 })
}

async function checkKey() {
  const validator = await providerElevenLabsSpeech.validators!.validateProvider![0]({ t: translate })
  return await validator.validator(config, {} as never, {}, { t: translate })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('elevenLabs speech', () => {
  it('sends the text, the voice, and the voice settings to ElevenLabs', async () => {
    const calls = answerWith(() => new Response(new Uint8Array([1, 2]), { headers: { 'Content-Type': 'audio/mpeg' } }))
    const provider = await providerElevenLabsSpeech.createProvider(config) as SpeechProvider

    const audio = await generateSpeech(provider.speech('eleven_flash_v2_5', { voiceSettings: { stability: 0.3, speed: 2 } }), { input: 'Hello', voice: 'voice/1' })

    expect(audio.size).toBe(2)
    expect(calls).toHaveLength(1)
    expect(calls[0].url.href).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice%2F1?output_format=mp3_44100_128')
    expect(new Headers(calls[0].init.headers).get('xi-api-key')).toBe('test-key')
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      text: 'Hello',
      model_id: 'eleven_flash_v2_5',
      voice_settings: { stability: 0.3, speed: 1.2 },
    })
  })

  it('streams samples for the pcm format', async () => {
    const calls = answerWith(() => new Response(new Uint8Array(4)))
    const provider = await providerElevenLabsSpeech.createProvider(config) as SpeechProvider

    await streamSpeech(provider.speech('eleven_v3', { voiceSettings: { stability: 0.6 } }), { input: 'Hi', voice: 'v', providerOptions: { speech: { outputFormat: 'pcm' } } })

    expect(calls[0].url.pathname).toBe('/v1/text-to-speech/v/stream')
    expect(calls[0].url.searchParams.get('output_format')).toBe('pcm_24000')
    // Eleven v3 accepts only 0, 0.5, and 1.
    expect(JSON.parse(String(calls[0].init.body)).voice_settings.stability).toBe(0.5)
  })

  it('reads every page of voices', async () => {
    const calls = answerWith(url => url.searchParams.has('next_page_token')
      ? Response.json({ voices: [{ voice_id: 'b', name: 'Bella', labels: { language: 'not a language' } }], has_more: false })
      : Response.json({ voices: [{ voice_id: 'a', name: 'Aria', labels: { gender: 'female', language: 'en' }, preview_url: 'https://example.com/a.mp3', verified_languages: [{ language: 'ja', locale: 'ja-JP' }] }], has_more: true, next_page_token: 'next' }))

    const voices = await providerElevenLabsSpeech.extraMethods!.listVoices!(config, {} as never)

    expect(calls).toHaveLength(2)
    expect(voices).toEqual([
      expect.objectContaining({ id: 'a', name: 'Aria', gender: 'female', previewURL: 'https://example.com/a.mp3', languages: [{ code: 'en', title: 'English' }, { code: 'ja-JP', title: 'Japanese (Japan)' }] }),
      expect.objectContaining({ id: 'b', name: 'Bella', languages: [] }),
    ])
  })

  it('offers the standard voices to a key that cannot read voices', async () => {
    const calls = answerWith(url => url.pathname === '/v2/voices'
      ? refuse('missing_permissions', 'The API key is missing the permission voices_read')
      : Response.json({ voices: [{ voice_id: 'standard', name: 'Sarah' }] }))

    const voices = await providerElevenLabsSpeech.extraMethods!.listVoices!(config, {} as never)

    expect(voices.map(voice => voice.id)).toEqual(['standard'])
    expect(calls[1].url.pathname).toBe('/v1/voices')
    expect(new Headers(calls[1].init.headers).has('xi-api-key')).toBe(false)
  })

  it('lists the models that speak, the fastest first', async () => {
    answerWith(() => Response.json([
      { model_id: 'eleven_multilingual_v2', name: 'Multilingual', can_do_text_to_speech: true },
      { model_id: 'eleven_voice_changer_v2', name: 'Changer', can_do_text_to_speech: false },
      { model_id: 'eleven_flash_v2_5', name: 'Flash', can_do_text_to_speech: true },
    ]))

    const models = await providerElevenLabsSpeech.extraMethods!.listModels!(config, {} as never)

    expect(models.map(model => model.id)).toEqual(['eleven_flash_v2_5', 'eleven_multilingual_v2'])
  })
})

describe('elevenLabs key check', () => {
  it('gives the reason of ElevenLabs for a wrong key', async () => {
    answerWith(() => refuse('invalid_api_key', 'Invalid API key'))

    expect(await checkKey()).toMatchObject({ valid: false, reason: 'ElevenLabs: Invalid API key' })
  })

  it('accepts a key that cannot read models, and offers the known models', async () => {
    answerWith(() => refuse('missing_permissions', 'The API key is missing the permission models_read'))

    expect(await checkKey()).toMatchObject({ valid: true })
    const models = await providerElevenLabsSpeech.extraMethods!.listModels!(config, {} as never)
    expect(models.map(model => model.id)).toContain('eleven_flash_v2_5')
  })
})

describe('elevenLabs transcription', () => {
  it('sends the recording and scores the result for the confidence filter', async () => {
    const calls = answerWith(() => Response.json({
      language_code: 'eng',
      text: 'Hello there',
      audio_duration_secs: 1.5,
      words: [
        { text: 'Hello', type: 'word', start: 0.1, end: 0.5, logprob: -0.2 },
        { text: ' ', type: 'spacing', start: 0.5, end: 0.6, logprob: -9 },
        { text: 'there', type: 'word', start: 0.6, end: 1, logprob: -0.4 },
      ],
    }))
    const provider = await providerElevenLabsTranscription.createProvider(config) as TranscriptionProvider

    const result = await generateTranscription(provider.transcription('scribe_v3'), { audio: new Blob(['wav']), fileName: 'voice.wav', language: 'en-US' })

    const body = calls[0].init.body as FormData
    expect(calls[0].url.href).toBe('https://api.elevenlabs.io/v1/speech-to-text')
    expect(body.get('model_id')).toBe('scribe_v3')
    expect(body.get('language_code')).toBe('en')
    expect((body.get('file') as File).name).toBe('voice.wav')
    // The browser sets the content type of a form, because it contains the boundary.
    expect(new Headers(calls[0].init.headers).has('Content-Type')).toBe(false)
    expect(result).toMatchObject({ text: 'Hello there', language: 'eng', durationInSeconds: 1.5 })
    expect(result.segments).toHaveLength(1)
    expect(result.segments![0].providerMetadata?.transcriptions?.avgLogprob).toBeCloseTo(-0.3)
  })
})
