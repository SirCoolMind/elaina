import { describe, expect, it, vi } from 'vitest'

import { providerOpenAICompatibleAudioTranscription } from '.'
import { limitSpokenLanguages, parseSpokenLanguages, spokenLanguageName } from './spoken-languages'

/** A server that gives these answers in order and keeps the form of each request. */
function createServer(...answers: Record<string, unknown>[]) {
  const forms: FormData[] = []
  const send = vi.fn(async (input: RequestInfo | URL) => {
    forms.push(await (input as Request).formData())
    return Response.json(answers[forms.length - 1])
  })
  return { forms, send: send as unknown as typeof fetch }
}

function record(fields: Record<string, string> = {}): RequestInit {
  const body = new FormData()
  body.append('file', new File(['sound'], 'recording.wav'))
  for (const [name, value] of Object.entries(fields))
    body.append(name, value)
  return { method: 'POST', body }
}

const url = 'http://127.0.0.1:8178/v1/audio/transcriptions'

describe('parseSpokenLanguages', () => {
  it('reads names and codes, and reports what it does not know', () => {
    expect(parseSpokenLanguages(' Malay, english ,ko, Malay, Klingon')).toEqual({ languages: ['ms', 'en', 'ko'], unknown: ['Klingon'] })
    expect(parseSpokenLanguages('')).toEqual({ languages: [], unknown: [] })
    expect(parseSpokenLanguages(['ms', 'en', 'jw'].map(spokenLanguageName).join(', ')).languages).toEqual(['ms', 'en', 'jw'])
  })
})

describe('limitSpokenLanguages', () => {
  it('keeps the first answer when the server finds a spoken language', async () => {
    const server = createServer({ text: 'Hello.', language: 'english' })
    const response = await limitSpokenLanguages(['ms', 'en'], server.send)(url, record())

    expect(await response.json()).toMatchObject({ text: 'Hello.' })
    expect(server.forms).toHaveLength(1)
    expect(server.forms[0].get('language')).toBeNull()
    expect(server.forms[0].get('response_format')).toBe('verbose_json')
  })

  // ROOT CAUSE:
  //
  // Whisper selects from about 100 languages. Short sentences in Malay and English got Portuguese, Russian,
  // or Indonesian, and the text was a translation or nonsense.
  it('asks again with the most probable spoken language after a wrong guess', async () => {
    const server = createServer(
      { text: 'Olá', language: 'portuguese', language_probabilities: { pt: 0.5, ms: 0.1, en: 0.3 } },
      { text: 'Hello.', language: 'english' },
    )
    const response = await limitSpokenLanguages(['ms', 'en'], server.send)(url, record())

    expect(await response.json()).toMatchObject({ text: 'Hello.' })
    expect(server.forms.map(form => form.get('language'))).toEqual([null, 'en'])
    expect(await (server.forms[1].get('file') as File).text()).toBe('sound')
  })

  it('counts Indonesian as Malay for a user who speaks only Malay of the two', async () => {
    const probabilities = { id: 0.6, en: 0.2, ms: 0.1 }
    const near = createServer({ text: 'Saya', language: 'indonesian', language_probabilities: probabilities }, { text: 'Saya' })
    await limitSpokenLanguages(['en', 'ms'], near.send)(url, record())
    expect(near.forms[1].get('language')).toBe('ms')

    const unscored = createServer({ text: 'Saya', language: 'indonesian' }, { text: 'Saya' })
    await limitSpokenLanguages(['en', 'ms'], unscored.send)(url, record())
    expect(unscored.forms[1].get('language')).toBe('ms')
  })

  it('names the language of a user who speaks one language', async () => {
    const server = createServer({ text: 'Hello.' })
    await limitSpokenLanguages(['en'], server.send)(url, record())
    expect(server.forms.map(form => form.get('language'))).toEqual(['en'])
  })

  it('does not change a request that names a language, and does not repeat silence', async () => {
    const named = createServer({ text: 'Bonjour', language: 'french' })
    await limitSpokenLanguages(['ms', 'en'], named.send)(url, record({ language: 'fr' }))
    expect(named.forms.map(form => form.get('language'))).toEqual(['fr'])

    const silent = createServer({ text: '', language: 'indonesian' })
    await limitSpokenLanguages(['ms', 'en'], silent.send)(url, record())
    expect(silent.forms).toHaveLength(1)
  })
})

describe('the transcription provider', () => {
  it('limits the languages of a request to those of its settings', async () => {
    const server = createServer({ text: 'Olá', language: 'portuguese', language_probabilities: { pt: 0.9, ms: 0.05 } }, { text: 'Apa khabar' })
    vi.stubGlobal('fetch', server.send)
    try {
      const provider = await providerOpenAICompatibleAudioTranscription.createProvider({ apiKey: 'test', baseUrl: 'http://127.0.0.1:8178/v1', languages: ['ms', 'en'] })
      if (!('transcription' in provider) || !provider.transcription)
        throw new Error('The provider cannot transcribe.')
      const events = await provider.transcription('whisper')({ audio: new File(['sound'], 'recording.wav') })
      const reader = events.getReader()
      const texts: unknown[] = []
      for (let part = await reader.read(); !part.done; part = await reader.read())
        texts.push(part.value)
      expect(texts).toContainEqual(expect.objectContaining({ text: 'Apa khabar' }))
      expect(server.forms.map(form => form.get('language'))).toEqual([null, 'ms'])
    }
    finally {
      vi.unstubAllGlobals()
    }
  })
})
