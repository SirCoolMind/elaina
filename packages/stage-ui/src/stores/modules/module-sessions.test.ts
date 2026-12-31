// @vitest-environment jsdom
import { resetClientStorageMemoryForTesting, seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProviderConfigStore } from '../providers/config'
import { useConsciousnessStore } from './consciousness'
import { useConsciousnessSettingsStore } from './consciousness-settings'
import { useHearingStore } from './hearing'
import { useModuleSessionsStore } from './module-sessions'
import { useSpeechStore } from './speech'
import { useVisionStore } from './vision'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: { value: 'en-US' },
    t: (key: string, fallback?: string) => typeof fallback === 'string' ? fallback : key,
  }),
}))

describe('module sessions', () => {
  let pinia: ReturnType<typeof createPinia>

  function restart() {
    disposePinia(pinia)
    pinia = createPinia()
    setActivePinia(pinia)
  }

  beforeEach(() => {
    resetClientStorageMemoryForTesting()
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ data: [], voices: [] })))
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    disposePinia(pinia)
    vi.unstubAllGlobals()
  })

  // ROOT CAUSE:
  // A module kept one provider and one model. A change of the provider cleared the model, so the way back lost it.
  // A saved session now keeps the model and the options of each provider.
  it('restores the model and the options after a change to another provider and back', async () => {
    const sessions = useModuleSessionsStore()
    const chat = useConsciousnessStore()
    const chatSettings = useConsciousnessSettingsStore()
    const local = await sessions.saveSession('consciousness', { name: 'Local', provider: 'lm-studio', model: 'qwen', reasoning: 'high', temperature: 0.2 })
    const cloud = await sessions.saveSession('consciousness', { name: '', provider: 'openai-compatible', model: 'gpt', topP: 0.5 })

    await sessions.useSession('consciousness', local)
    expect([chat.activeProvider, chat.activeModel, chat.activeTemperature, chat.activeTopP]).toEqual(['lm-studio', 'qwen', 0.2, undefined])

    await sessions.useSession('consciousness', cloud)
    expect([chat.activeProvider, chat.activeModel, chat.activeTemperature, chat.activeTopP]).toEqual(['openai-compatible', 'gpt', undefined, 0.5])

    await sessions.useSession('consciousness', local)
    expect([chat.activeProvider, chat.activeModel, chat.activeTemperature, chat.activeTopP]).toEqual(['lm-studio', 'qwen', 0.2, undefined])
    expect(chatSettings.reasoningLevels['lm-studio']?.qwen).toBe('high')
    expect(sessions.sessionInUse('consciousness')?.id).toBe(local)
  })

  it('saves what a module uses now as the first session, one time', async () => {
    seedProfileSetting('consciousness.active-provider', 'lm-studio')
    seedProfileSetting('consciousness.active-model', 'qwen')
    restart()
    const sessions = useModuleSessionsStore()

    await sessions.adoptCurrent('consciousness')
    await sessions.adoptCurrent('vision')
    expect(sessions.sessionsOf('consciousness')).toEqual([expect.objectContaining({ provider: 'lm-studio', model: 'qwen' })])
    expect(sessions.sessionsOf('vision')).toEqual([])

    await sessions.deleteSession('consciousness', sessions.sessionsOf('consciousness')[0].id)
    await sessions.adoptCurrent('consciousness')
    expect(sessions.sessionsOf('consciousness')).toEqual([])
  })

  it('keeps the sessions after a restart', async () => {
    const id = await useModuleSessionsStore().saveSession('vision', { name: 'Eyes', provider: 'vision-lm-studio', model: 'qwen-vl', thinking: true })
    restart()
    expect(useModuleSessionsStore().sessionsOf('vision')).toEqual([{ id, name: 'Eyes', provider: 'vision-lm-studio', model: 'qwen-vl', thinking: true }])
  })

  // ROOT CAUSE:
  // The Prompt API needs no settings, so the page listed it always, and its delete button had nothing to delete.
  it('deletes a session of a provider without credentials', async () => {
    const sessions = useModuleSessionsStore()
    const id = await sessions.saveSession('consciousness', { name: '', provider: 'prompt-api', model: 'gemini-nano' })
    await sessions.useSession('consciousness', id)

    await sessions.deleteSession('consciousness', id)
    expect(sessions.sessionsOf('consciousness')).toEqual([])
    expect(useConsciousnessStore().activeProvider).toBe('')
    expect(useConsciousnessStore().activeModel).toBe('')
  })

  it('keeps the connection of a provider and the session in use when another session goes', async () => {
    const sessions = useModuleSessionsStore()
    const config = useProviderConfigStore()
    await config.ensureProvider('lm-studio', 'lm-studio', { baseUrl: 'http://localhost:4321/v1/' })
    const first = await sessions.saveSession('consciousness', { name: '', provider: 'lm-studio', model: 'a' })
    const second = await sessions.saveSession('consciousness', { name: '', provider: 'lm-studio', model: 'b' })
    await sessions.useSession('consciousness', first)

    await sessions.deleteSession('consciousness', second)
    expect(useConsciousnessStore().activeModel).toBe('a')
    await sessions.deleteSession('consciousness', first)
    expect(config.getProviderConfig('lm-studio')?.baseUrl).toBe('http://localhost:4321/v1/')
  })

  it('applies an edit of the session in use, and leaves the module alone for another one', async () => {
    const sessions = useModuleSessionsStore()
    const chat = useConsciousnessStore()
    const used = await sessions.saveSession('consciousness', { name: '', provider: 'lm-studio', model: 'a' })
    const other = await sessions.saveSession('consciousness', { name: '', provider: 'lm-studio', model: 'b' })
    await sessions.useSession('consciousness', used)

    await sessions.saveSession('consciousness', { id: other, name: '', provider: 'lm-studio', model: 'c' })
    expect(chat.activeModel).toBe('a')
    await sessions.saveSession('consciousness', { id: used, name: '', provider: 'lm-studio', model: 'd' })
    expect(chat.activeModel).toBe('d')
    expect(sessions.sessionsOf('consciousness')).toHaveLength(2)
  })

  it('has no session in use after another place changes the module', async () => {
    const sessions = useModuleSessionsStore()
    const chat = useConsciousnessStore()
    const id = await sessions.saveSession('consciousness', { name: '', provider: 'lm-studio', model: 'a' })
    await sessions.useSession('consciousness', id)

    chat.activeModel = 'z'
    expect(sessions.sessionInUse('consciousness')).toBeUndefined()
    expect(sessions.current.consciousness?.model).toBe('z')
  })

  it('restores the voice of a speech session and turns speech on', async () => {
    const sessions = useModuleSessionsStore()
    const speech = useSpeechStore()
    const bella = await sessions.saveSession('speech', { name: '', provider: 'kokoro-local', model: 'fp32', voice: 'bella', pitch: 5, ssml: false })
    const alloy = await sessions.saveSession('speech', { name: '', provider: 'openai-compatible-audio-speech', model: 'tts-1', voice: 'alloy', pitch: 0, ssml: false })
    await sessions.useSession('speech', bella)
    await sessions.useSession('speech', alloy)
    speech.enabled = false

    await sessions.useSession('speech', bella)
    expect([speech.enabled, speech.activeSpeechProvider, speech.activeSpeechModel, speech.activeSpeechVoiceId, speech.pitch]).toEqual([true, 'kokoro-local', 'fp32', 'bella', 5])
    // Kokoro reads the model from its own settings.
    expect(useProviderConfigStore().getProviderConfig('kokoro-local')?.model).toBe('fp32')
  })

  it('restores the languages of a transcription session', async () => {
    const sessions = useModuleSessionsStore()
    const hearing = useHearingStore()
    const config = useProviderConfigStore()
    const mixed = await sessions.saveSession('transcription', { name: '', provider: 'global-stt', model: 'tinyasr', languages: ['ms', 'en'], prompt: 'Hello', confidenceThreshold: -1 })
    const korean = await sessions.saveSession('transcription', { name: '', provider: 'global-stt', model: 'whisper', languages: ['ko'], prompt: '' })

    await sessions.useSession('transcription', korean)
    expect(config.getProviderConfig('global-stt')).toMatchObject({ languages: ['ko'], prompt: '' })
    await sessions.useSession('transcription', mixed)
    expect(config.getProviderConfig('global-stt')).toMatchObject({ languages: ['ms', 'en'], prompt: 'Hello' })
    expect([hearing.activeTranscriptionModel, hearing.confidenceThreshold]).toEqual(['tinyasr', -1])
  })

  it('restores the vision model', async () => {
    const sessions = useModuleSessionsStore()
    const vision = useVisionStore()
    const id = await sessions.saveSession('vision', { name: '', provider: 'vision-ollama', model: 'llava', thinking: true })
    await sessions.useSession('vision', id)
    expect([vision.activeProvider, vision.activeModel, vision.ollamaThinkingEnabled]).toEqual(['vision-ollama', 'llava', true])
  })
})
