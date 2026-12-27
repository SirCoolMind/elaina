/** The languages that Whisper models know, as the codes of a transcription request. */
const WHISPER_LANGUAGES = [
  'af',
  'am',
  'ar',
  'as',
  'az',
  'ba',
  'be',
  'bg',
  'bn',
  'bo',
  'br',
  'bs',
  'ca',
  'cs',
  'cy',
  'da',
  'de',
  'el',
  'en',
  'es',
  'et',
  'eu',
  'fa',
  'fi',
  'fo',
  'fr',
  'gl',
  'gu',
  'ha',
  'haw',
  'he',
  'hi',
  'hr',
  'ht',
  'hu',
  'hy',
  'id',
  'is',
  'it',
  'ja',
  'jw',
  'ka',
  'kk',
  'km',
  'kn',
  'ko',
  'la',
  'lb',
  'ln',
  'lo',
  'lt',
  'lv',
  'mg',
  'mi',
  'mk',
  'ml',
  'mn',
  'mr',
  'ms',
  'mt',
  'my',
  'ne',
  'nl',
  'nn',
  'no',
  'oc',
  'pa',
  'pl',
  'ps',
  'pt',
  'ro',
  'ru',
  'sa',
  'sd',
  'si',
  'sk',
  'sl',
  'sn',
  'so',
  'sq',
  'sr',
  'su',
  'sv',
  'sw',
  'ta',
  'te',
  'tg',
  'th',
  'tk',
  'tl',
  'tr',
  'tt',
  'uk',
  'ur',
  'uz',
  'vi',
  'yi',
  'yo',
  'yue',
  'zh',
]

/** Languages so near to each other that Whisper mixes them up. A guess of one also counts for the other. */
const NEAR_LANGUAGES: Record<string, string> = { id: 'ms', ms: 'id' }

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' })

/** Gives the English name of a language code, for example "Malay" for `ms`. */
export function spokenLanguageName(code: string): string {
  // Whisper uses an old code for Javanese.
  return languageNames.of(code === 'jw' ? 'jv' : code) ?? code
}

const codesByName = new Map(WHISPER_LANGUAGES.flatMap(code => [
  [code, code],
  [spokenLanguageName(code).toLowerCase(), code],
]))

/**
 * Reads the languages that a user typed, as English names or codes with commas between them.
 *
 * Before:
 * - `"Malay, english, Klingon"`
 *
 * After:
 * - `{ languages: ["ms", "en"], unknown: ["Klingon"] }`
 */
export function parseSpokenLanguages(text: string): { languages: string[], unknown: string[] } {
  const languages = new Set<string>()
  const unknown: string[] = []
  for (const entry of text.split(/[,;\n]/).map(part => part.trim()).filter(Boolean)) {
    const code = codesByName.get(entry.toLowerCase())
    if (code)
      languages.add(code)
    else
      unknown.push(entry)
  }
  return { languages: [...languages], unknown }
}

/** Gives the language that the server found, as a code. Servers answer with a code or with an English name. */
function detectedLanguage(answer: Record<string, unknown>): string | undefined {
  const value = answer.detected_language ?? answer.language
  return typeof value === 'string' ? codesByName.get(value.toLowerCase()) : undefined
}

/** Selects the most probable of the spoken languages. Without probabilities, it is the first one. */
function mostProbable(languages: string[], answer: Record<string, unknown>): string {
  const probabilities = (answer.language_probabilities ?? {}) as Record<string, number>
  const scoreOf = (code: string) => {
    const near = NEAR_LANGUAGES[code]
    return (probabilities[code] ?? 0) + (near && !languages.includes(near) ? probabilities[near] ?? 0 : 0)
  }
  // A guess without probabilities can still name a near language.
  const detected = detectedLanguage(answer)
  const nearDetected = languages.find(code => detected && NEAR_LANGUAGES[code] === detected)
  const best = languages.reduce((left, right) => scoreOf(right) > scoreOf(left) ? right : left)
  return scoreOf(best) > 0 ? best : nearDetected ?? best
}

/**
 * Limits the language detection of a transcription server to the languages that the user speaks.
 *
 * Whisper selects from about 100 languages, and a short sentence often gets a wrong one. The text is then a translation
 * or nonsense. When the server finds a language outside the list, the same recording goes again with the most probable
 * language of the list. A request that names a language does not change.
 */
export function limitSpokenLanguages(languages: string[], send: typeof fetch = (input, init) => globalThis.fetch(input, init)): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init)
    if (languages.length === 0 || !request.url.includes('/audio/transcriptions'))
      return await send(request)

    const form = await request.formData()
    const headers = new Headers(request.headers)
    // The new body has its own boundary.
    headers.delete('Content-Type')
    const post = (language?: string) => {
      if (language)
        form.set('language', language)
      return send(new Request(request.url, { method: request.method, headers, body: form, signal: request.signal }))
    }

    if (form.has('language'))
      return await post()
    if (languages.length === 1)
      return await post(languages[0])

    // Only this format tells the language.
    form.set('response_format', 'verbose_json')
    const response = await post()
    if (!response.ok)
      return response
    const answer = await response.clone().json().catch(() => undefined) as Record<string, unknown> | undefined
    const detected = answer && detectedLanguage(answer)
    if (!detected || languages.includes(detected) || !String(answer.text ?? '').trim())
      return response
    return await post(mostProbable(languages, answer))
  }
}
