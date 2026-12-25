import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProviderConfigStore } from '../providers/config'
import { useConsciousnessStore } from './consciousness'
import { selectLocalChatIfEmpty, selectLocalVoiceIfEmpty, unconfigureAuthenticationProviders } from './default'
import { useHearingStore } from './hearing'
import { useSpeechStore } from './speech'
import { useVisionStore } from './vision'

const host = vi.hoisted(() => ({ desktop: true }))

vi.mock('../../libs/providers/providers/agy-cli/client', () => ({
  forgetAgySessions: vi.fn(),
  getAgyClient: () => ({ getStatus: async () => ({ installed: true, signedIn: true, models: [] }) }),
  isAgyHost: () => host.desktop,
}))

vi.mock('@proj-airi/stage-shared/webgpu', () => ({
  detectWebGPU: async () => ({ supported: true, fp16Supported: true }),
  getCachedWebGPUCapabilities: () => ({ supported: true, fp16Supported: true }),
}))

vi.mock('../../libs/inference/kokoro-runtime', () => ({
  listKokoroVoices: async () => [],
  loadKokoroModel: vi.fn(),
  synthesizeKokoroSpeech: vi.fn(),
}))

vi.mock('../../composables/use-analytics', () => ({
  useAnalytics: () => ({
    trackAudioDeviceUnavailable: vi.fn(),
    trackMicrophonePermissionDenied: vi.fn(),
    trackSttFailed: vi.fn(),
    trackSttStarted: vi.fn(),
  }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: { value: 'en-US' },
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}))

describe('module defaults', () => {
  beforeEach(() => {
    host.desktop = true
    setActivePinia(createPinia())
  })

  it('selects the local agy CLI for a new desktop profile', async () => {
    const consciousnessStore = useConsciousnessStore()

    await expect(selectLocalChatIfEmpty()).resolves.toBe(true)

    expect(consciousnessStore.activeProvider).toBe('agy-cli')
    expect(consciousnessStore.activeModel).toBe('default')
    expect(useProviderConfigStore().providers['agy-cli']?.status).toBe('configured')
    await expect(selectLocalChatIfEmpty()).resolves.toBe(false)
  })

  it('keeps LM Studio when the user selected it', async () => {
    const consciousnessStore = useConsciousnessStore()
    consciousnessStore.activeProvider = 'lm-studio'
    consciousnessStore.activeModel = 'local-model'

    await expect(selectLocalChatIfEmpty()).resolves.toBe(false)

    expect(consciousnessStore.activeProvider).toBe('lm-studio')
    expect(consciousnessStore.activeModel).toBe('local-model')
  })

  it('replaces a selected provider that this build does not contain', async () => {
    const consciousnessStore = useConsciousnessStore()
    consciousnessStore.activeProvider = 'official-provider'
    consciousnessStore.activeModel = 'auto'

    await expect(selectLocalChatIfEmpty()).resolves.toBe(true)

    expect(consciousnessStore.activeProvider).toBe('agy-cli')
  })

  it('selects nothing on a host that cannot start the CLI', async () => {
    host.desktop = false

    await expect(selectLocalChatIfEmpty()).resolves.toBe(false)

    expect(useConsciousnessStore().activeProvider).toBe('')
  })

  it('selects the local Kokoro voice for a new desktop profile', async () => {
    const speechStore = useSpeechStore()

    await expect(selectLocalVoiceIfEmpty()).resolves.toBe(true)

    expect(speechStore.activeSpeechProvider).toBe('kokoro-local')
    // FP16 returns silence on some NVIDIA cards, also when the card supports it.
    expect(speechStore.activeSpeechModel).toBe('fp32-webgpu')
    expect(speechStore.activeSpeechVoiceId).toBe('af_heart')
    expect(useProviderConfigStore().providers['kokoro-local']?.status).toBe('configured')
    await expect(selectLocalVoiceIfEmpty()).resolves.toBe(false)
  })

  it('keeps the character silent when the user turned speech off', async () => {
    const speechStore = useSpeechStore()
    speechStore.enabled = false

    await expect(selectLocalVoiceIfEmpty()).resolves.toBe(false)

    expect(speechStore.activeSpeechProvider).toBe('speech-noop')
  })

  it('selects no voice on a host other than the desktop app', async () => {
    host.desktop = false

    await expect(selectLocalVoiceIfEmpty()).resolves.toBe(false)
  })

  it('keeps custom module selections when account providers are unconfigured', async () => {
    const consciousnessStore = useConsciousnessStore()
    const hearingStore = useHearingStore()
    const speechStore = useSpeechStore()
    const visionStore = useVisionStore()

    consciousnessStore.activeProvider = 'custom-chat'
    consciousnessStore.activeModel = 'custom-chat-model'
    hearingStore.activeTranscriptionProvider = 'custom-transcription'
    hearingStore.activeTranscriptionModel = 'custom-transcription-model'
    speechStore.activeSpeechProvider = 'speech-noop'
    speechStore.activeSpeechModel = ''
    visionStore.activeProvider = 'custom-vision'
    visionStore.activeModel = 'custom-vision-model'

    await expect(unconfigureAuthenticationProviders()).resolves.toBe(false)

    expect(consciousnessStore.activeProvider).toBe('custom-chat')
    expect(consciousnessStore.activeModel).toBe('custom-chat-model')
    expect(hearingStore.activeTranscriptionProvider).toBe('custom-transcription')
    expect(hearingStore.activeTranscriptionModel).toBe('custom-transcription-model')
    expect(speechStore.activeSpeechProvider).toBe('speech-noop')
    expect(speechStore.activeSpeechModel).toBe('')
    expect(visionStore.activeProvider).toBe('custom-vision')
    expect(visionStore.activeModel).toBe('custom-vision-model')
  })
})
