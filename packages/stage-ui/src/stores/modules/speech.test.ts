import type { PcmBlock } from '@proj-airi/pipelines-audio'

import { createOpenAICompatibleProvider } from '@proj-airi/provider-inference'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useProviderConfigStore } from '../providers/config'
import { useProviderStore } from '../providers/provider'
import { missingSpeechFields, speechFieldsKeyOf, toSignedPercent, useSpeechStore } from './speech'

const i18nState = vi.hoisted(() => ({
  locale: { value: 'en-US' },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: i18nState.locale,
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}))

describe('speech store helpers', () => {
  beforeEach(() => {
    i18nState.locale.value = 'en-US'
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('formats positive percentages with a plus sign', () => {
    expect(toSignedPercent(25)).toBe('+25%')
  })

  it('formats negative percentages without a double minus', () => {
    expect(toSignedPercent(-20)).toBe('-20%')
    expect(toSignedPercent(-20)).not.toContain('--')
  })

  it('formats zero as 0%', () => {
    expect(toSignedPercent(0)).toBe('0%')
  })

  // ROOT CAUSE:
  //
  // The speech store watched its model-list projection even when no UI used
  // that projection. Each synced provider snapshot invalidated the projection.
  // The watcher then called getModelsForProvider twice when the cache was empty.
  //
  // We fixed this by keeping model selection behind explicit operations. A UI
  // consumer can still read providerModels when it needs the cached catalog.
  it('does not query the model cache when only provider state changes', async () => {
    const providersStore = useProviderStore()
    vi.spyOn(providersStore, 'listProviderVoices').mockResolvedValue([])
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'openai-compatible-audio-speech'
    await nextTick()

    let modelQueries = 0
    providersStore.$onAction(({ name }) => {
      if (name === 'getModelsForProvider')
        modelQueries += 1
    })

    providersStore.providerRuntimeState = {}
    await nextTick()

    expect(modelQueries).toBe(0)
  })

  // ROOT CAUSE:
  //
  // A synced snapshot replaced the empty voice catalog with another empty
  // object. The voice watcher then assigned undefined to an undefined ref.
  // refManualReset reported that no-op assignment as another Pinia mutation.
  //
  // Catalog refreshes now stay outside the speech settings snapshot. They
  // must not publish settings when no selected voice needs an update.
  it('does not publish a second mutation for an unresolved voice', async () => {
    const providersStore = useProviderStore()
    vi.spyOn(providersStore, 'listProviderVoices').mockResolvedValue([])
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'openai-compatible-audio-speech'
    speechStore.activeSpeechVoiceId = 'missing-voice'
    speechStore.activeSpeechVoice = undefined
    await speechStore.loadVoicesForProvider('openai-compatible-audio-speech')
    await nextTick()
    // The startup watcher now enters through the deferred public action.
    await vi.waitFor(() => expect(speechStore.isLoadingSpeechProviderVoices).toBe(false))

    let mutations = 0
    speechStore.$subscribe(() => mutations += 1, { flush: 'sync' })

    await speechStore.loadVoicesForProvider('openai-compatible-audio-speech')
    await nextTick()

    expect(mutations).toBe(0)
  })

  // ROOT CAUSE:
  //
  // Synced stores arrive in separate snapshots. The speech store can receive
  // its selected provider before the matching provider configuration snapshot.
  // A metadata watcher treated this temporary state as provider deletion and
  // replaced the synchronized selection with speech-noop.
  //
  // We fixed this by keeping provider selection command-driven. A provider
  // configuration snapshot no longer edits the speech module selection.
  it('keeps the selected provider while provider snapshots are incomplete', async () => {
    const providersStore = useProviderStore()
    const providerConfigStore = useProviderConfigStore()
    vi.spyOn(providersStore, 'listProviderVoices').mockResolvedValue([])
    const speechStore = useSpeechStore()
    await providersStore.initializeProvider('openai-compatible-audio-speech')
    providersStore.forceProviderConfigured('openai-compatible-audio-speech')
    speechStore.activeSpeechProvider = 'openai-compatible-audio-speech'
    speechStore.activeSpeechModel = 'auto'
    await vi.waitFor(() => {
      expect(providersStore.configuredSpeechProvidersMetadata.map(provider => provider.id)).toContain('openai-compatible-audio-speech')
    })

    providersStore.providerRuntimeState = {}
    providerConfigStore.providers = {}
    await vi.waitFor(() => {
      expect(providersStore.configuredSpeechProvidersMetadata.map(provider => provider.id)).not.toContain('openai-compatible-audio-speech')
    })

    expect(speechStore.activeSpeechProvider).toBe('openai-compatible-audio-speech')
    expect(speechStore.activeSpeechModel).toBe('auto')
  })

  /**
   * @example
   * speechStore.resolveSpeechInput({ text, voice, providerConfig: { voice: 'plain' } })
   */
  it('leaves speech input unchanged by default', () => {
    const speechStore = useSpeechStore()
    const voice = {
      id: 'plain-voice',
      name: 'Plain Voice',
      provider: 'openai-compatible-audio-speech',
      languages: [{ code: 'en-US', title: 'English' }],
    }

    const request = speechStore.resolveSpeechInput({
      text: 'hello',
      voice,
      providerConfig: { voice: 'plain-voice' },
    })

    expect(request.input).toBe('hello')
    expect(request.providerConfig).toEqual({ voice: 'plain-voice' })
  })

  it('applies configured pitch through SSML when supported', () => {
    const speechStore = useSpeechStore()
    const voice = {
      id: 'voice-1',
      name: 'Voice 1',
      provider: 'openai-compatible-audio-speech',
      languages: [{ code: 'en-US', title: 'English' }],
      gender: 'neutral',
    }

    const request = speechStore.resolveSpeechInput({
      text: 'hello',
      voice,
      providerConfig: { pitch: 20 },
      forceSSML: true,
      supportsSSML: true,
    })

    expect(request.input).toContain('<prosody')
    expect(request.input).toContain('pitch="+20%"')
  })

  /**
   * @example
   * speechStore.ensureActiveSpeechModel()
   */
  it('keeps a real Voice Pack TTS model selected for the regular official provider', async () => {
    const providersStore = useProviderStore()
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'openai-compatible-audio-speech'
    speechStore.activeSpeechModel = 'volcengine/pool-a'
    speechStore.activeSpeechVoiceId = 'voice-a'
    await providersStore.initializeProvider('openai-compatible-audio-speech')
    providersStore.providerRuntimeState['openai-compatible-audio-speech'].models = [
      { id: 'volcengine/pool-a', name: 'volcengine/pool-a', provider: 'openai-compatible-audio-speech' },
      { id: 'microsoft/v1', name: 'microsoft/v1', provider: 'openai-compatible-audio-speech' },
    ]

    speechStore.ensureActiveSpeechModel()

    expect(speechStore.activeSpeechModel).toBe('volcengine/pool-a')
    expect(speechStore.activeSpeechVoiceId).toBe('voice-a')
  })
})

describe('single model speech providers', () => {
  // Selecting a provider makes the speech store load its voices. Without a stub
  // the VOICEVOX entries reach for a real engine on localhost. The rejection
  // then logs after the file finishes, and the run fails on a teardown race.
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', async () => Response.json([]))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // https://github.com/moeru-ai/airi/issues/2166
  it('selects the only published model, so the provider is not left unconfigured — Issue #2166', async () => {
    // `settings/modules/speech.vue` clears `activeSpeechModel` on every provider
    // switch. Without the seeding below, a provider that publishes one model
    // keeps an empty model, `configured` stays false, and the stage never
    // speaks until the user opens the dropdown and picks that one entry.
    const providersStore = useProviderStore()
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'voicevox'
    speechStore.activeSpeechModel = ''
    await providersStore.initializeProvider('voicevox')
    providersStore.providerRuntimeState.voicevox.models = [
      { id: 'default', name: 'VOICEVOX', provider: 'voicevox' },
    ]

    speechStore.ensureActiveSpeechModel()

    expect(speechStore.activeSpeechModel).toBe('default')
  })

  // https://github.com/moeru-ai/airi/pull/2490#discussion_r3967236129
  // ROOT CAUSE: Single-model defaults overwrote explicit names from the manual field.
  it('preserves a manually entered model through selection and catalog loading', async () => {
    const providers = useProviderStore()
    await providers.initializeProvider('openai-compatible-audio-speech')
    providers.providerRuntimeState['openai-compatible-audio-speech'].models = [
      { id: 'discovered', name: 'Discovered', provider: 'openai-compatible-audio-speech' },
    ]
    const speech = useSpeechStore()
    await speech.selectProviderModel('openai-compatible-audio-speech', 'manual-model')
    await speech.loadVoicesForProvider('openai-compatible-audio-speech', 'manual-model')
    expect(speech.activeSpeechModel).toBe('manual-model')
  })

  it('keeps the voice when it seeds the model, because voices belong to the provider', async () => {
    const providersStore = useProviderStore()
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'voicevox'
    speechStore.activeSpeechModel = ''
    speechStore.activeSpeechVoiceId = '3'
    await providersStore.initializeProvider('voicevox')
    providersStore.providerRuntimeState.voicevox.models = [
      { id: 'default', name: 'VOICEVOX', provider: 'voicevox' },
    ]

    speechStore.ensureActiveSpeechModel()

    expect(speechStore.activeSpeechVoiceId).toBe('3')
  })

  it('does not guess when a provider publishes several models', async () => {
    const providersStore = useProviderStore()
    const speechStore = useSpeechStore()
    speechStore.activeSpeechProvider = 'aivis-speech'
    speechStore.activeSpeechModel = ''
    await providersStore.initializeProvider('aivis-speech')
    providersStore.providerRuntimeState['aivis-speech'].models = [
      { id: 'eleven_v3', name: 'v3', provider: 'aivis-speech' },
      { id: 'eleven_flash_v2_5', name: 'flash', provider: 'aivis-speech' },
    ]

    speechStore.ensureActiveSpeechModel()

    expect(speechStore.activeSpeechModel).toBe('')
  })
})

describe('vOICEVOX provider defaults', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  // https://github.com/moeru-ai/airi/issues/2166
  it('persists the neutral volume default, so a new provider is not silent — Issue #2166', async () => {
    // The settings form seeds `{ pitch: 0, speed: 1, volume: 0 }` when the
    // stored configuration carries no voice settings, and a `volumeScale` of
    // zero is silence. Provider metadata resolves asynchronously, so this pins
    // that `initializeProvider` waits for it before it writes the schema
    // defaults into the stored configuration.
    const providersStore = useProviderStore()
    const providerConfigStore = useProviderConfigStore()

    await providersStore.initializeProvider('voicevox')

    expect(providerConfigStore.getProviderConfig('voicevox')?.voiceSettings)
      .toEqual({ speed: 1, pitch: 0, intonation: 1, volume: 1 })
  })
  // ROOT CAUSE: Model reloads lived in the settings page, so card changes bypassed them.
  // https://github.com/moeru-ai/airi/actions/runs/39113696560/job/117634993202
  // Catalog hashing is asynchronous. Wait for each request instead of assuming it finishes within 20 ms.
  it('refreshes voices when only the active model changes outside settings', async () => {
    const providers = useProviderStore()
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    speech.activeSpeechProvider = 'openai-compatible-audio-speech'
    speech.activeSpeechModel = 'model-a'
    await vi.waitFor(() => {
      expect(loads).toHaveBeenCalledWith('openai-compatible-audio-speech', 'model-a', expect.anything())
    })
    loads.mockClear()
    speech.activeSpeechModel = 'model-b'
    await vi.waitFor(() => {
      expect(loads).toHaveBeenCalledWith('openai-compatible-audio-speech', 'model-b', expect.anything())
    })
  })

  // https://github.com/moeru-ai/airi/pull/2490#discussion_r3964660980
  // ROOT CAUSE: Every refresh cleared the catalog, even when its identity did
  // not change. A temporary failure then removed valid cached choices.
  it('retains the same catalog on refresh failure but clears it for a different model', async () => {
    const providers = useProviderStore()
    const voices = [{ id: 'cached', name: 'Cached', languages: [], provider: 'index-tts-vllm' }]
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue(voices)
    const speech = useSpeechStore()
    await speech.loadVoicesForProvider('index-tts-vllm', 'model-a')
    loads.mockRejectedValue(new Error('temporary outage'))
    await speech.loadVoicesForProvider('index-tts-vllm', 'model-a')
    expect(speech.availableVoices['index-tts-vllm']).toEqual(voices)
    expect(speech.voiceCatalogStatus['index-tts-vllm']?.error).toBe('temporary outage')
    await speech.loadVoicesForProvider('index-tts-vllm', 'model-b')
    expect(speech.availableVoices['index-tts-vllm']).toEqual([])
  })

  // https://github.com/moeru-ai/airi/pull/3487#discussion_r4537737568
  // ROOT CAUSE: The store keeps one catalog for each provider. A load for the selected provider with the model of
  // a character discarded that catalog and cleared the selected voice.
  it('reads the voice of a character with another model of the selected provider and keeps the selected voice', async () => {
    const providers = useProviderStore()
    const voices = [{ id: 'selected', name: 'Selected', languages: [{ code: 'en-US', title: 'English' }], provider: 'index-tts-vllm' }]
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue(voices)
    // The output resolves its client only when it synthesizes. This test reads the language and never synthesizes.
    vi.spyOn(providers, 'getProviderInstance').mockResolvedValue({} as unknown as Awaited<ReturnType<typeof providers.getProviderInstance>>)
    const speech = useSpeechStore()
    await speech.selectProviderModel('index-tts-vllm', 'model-a')
    await vi.waitFor(() => expect(speech.isLoadingSpeechProviderVoices).toBe(false))
    speech.activeSpeechVoiceId = 'selected'
    await speech.ensureActiveSpeechVoice()
    loads.mockResolvedValue([{ id: 'character', name: 'Character', languages: [{ code: 'ja-JP', title: 'Japanese' }], provider: 'index-tts-vllm' }])

    await speech.loadVoicesForCharacter('index-tts-vllm', 'model-b')

    expect(loads).toHaveBeenLastCalledWith('index-tts-vllm', 'model-b', expect.anything())
    expect(speech.activeSpeechVoiceId).toBe('selected')
    expect(speech.availableVoices['index-tts-vllm']).toEqual(voices)
    const output = speech.createOutput({ provider: 'index-tts-vllm', model: 'model-b', voice_id: 'character' }, { playback: {} as never })
    expect(output.language).toBe('ja-JP')
  })

  // https://github.com/moeru-ai/airi/pull/3491#discussion_r4538636428
  // ROOT CAUSE: The voices that a character load stored stayed first after the same provider and model became the
  // selection of the store. A later catalog of the store, for example after a settings change, did not replace them.
  it('reads the catalog of the store when the selection of a character becomes the selection of the store', async () => {
    const providers = useProviderStore()
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue([{ id: 'voice', name: 'Voice', languages: [{ code: 'ja-JP', title: 'Japanese' }], provider: 'index-tts-vllm' }])
    vi.spyOn(providers, 'getProviderInstance').mockResolvedValue({} as unknown as Awaited<ReturnType<typeof providers.getProviderInstance>>)
    const speech = useSpeechStore()
    await speech.loadVoicesForCharacter('index-tts-vllm', 'model-b')
    loads.mockResolvedValue([{ id: 'voice', name: 'Voice', languages: [{ code: 'en-US', title: 'English' }], provider: 'index-tts-vllm' }])

    await speech.selectProviderModel('index-tts-vllm', 'model-b', 'voice')
    await vi.waitFor(() => expect(speech.availableVoices['index-tts-vllm']?.[0]?.languages[0]?.code).toBe('en-US'))

    const output = speech.createOutput({ provider: 'index-tts-vllm', model: 'model-b', voice_id: 'voice' }, { playback: {} as never })
    expect(output.language).toBe('en-US')
  })

  it('does not load for a character whose speech selection is the selection of the store', async () => {
    const loads = vi.spyOn(useProviderStore(), 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    await speech.selectProviderModel('index-tts-vllm', 'model-a')
    await vi.waitFor(() => expect(speech.isLoadingSpeechProviderVoices).toBe(false))
    loads.mockClear()

    await speech.loadVoicesForCharacter('index-tts-vllm', 'model-a')

    expect(loads).not.toHaveBeenCalled()
  })

  it('keeps the catalog of a provider apart from the voices of a character that uses it', async () => {
    const loads = vi.spyOn(useProviderStore(), 'listProviderVoices').mockResolvedValue([{ id: 'character', name: 'Character', languages: [], provider: 'aivis-speech' }])
    const speech = useSpeechStore()

    await speech.loadVoicesForCharacter('aivis-speech', 'model-c')

    expect(loads).toHaveBeenCalledWith('aivis-speech', 'model-c', expect.anything())
    expect(speech.availableVoices.elevenlabs ?? []).toEqual([])
  })

  // https://github.com/moeru-ai/airi/pull/2490#discussion_r3966034981
  // ROOT CAUSE: Synthesis settings changed the catalog fingerprint and cleared
  // a valid selection. Each adapter must identify its discovery inputs.
  it.each(['aivis-speech', 'voicevox', 'index-tts-vllm'])('retains %s selection after synthesis settings change', async (provider) => {
    const voices = [{ id: 'selected', name: 'Selected', languages: [], provider }]
    vi.spyOn(useProviderStore(), 'listProviderVoices').mockResolvedValue(voices)
    const speech = useSpeechStore()
    await speech.selectProviderModel(provider, 'model')
    await vi.waitFor(() => expect(speech.isLoadingSpeechProviderVoices).toBe(false))
    const config = { apiKey: 'key', baseUrl: 'https://voices.invalid/', region: 'eastasia' }
    await speech.loadVoiceCatalog(provider, 'model', { definitionId: provider, config })
    speech.activeSpeechVoiceId = 'selected'
    await speech.ensureActiveSpeechVoice()
    await speech.loadVoiceCatalog(provider, 'model', {
      definitionId: provider,
      config: { ...config, pitch: 1, speed: 1.2, volume: 0.8, style: 'happy', voiceSettings: { stability: 0.7 } },
    })
    expect(speech.activeSpeechVoiceId).toBe('selected')
    expect(speech.activeSpeechVoice?.id).toBe('selected')
    expect(speech.configured).toBe(true)
  })

  it('invalidates cached voices when configuration changes or the provider session expires', async () => {
    const providers = useProviderStore()
    const voices = [{ id: 'cached', name: 'Cached', languages: [], provider: 'index-tts-vllm' }]
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue(voices)
    const speech = useSpeechStore()
    const original = { definitionId: 'index-tts-vllm', config: { baseUrl: 'https://old.invalid/' } }
    const changed = { definitionId: 'index-tts-vllm', config: { baseUrl: 'https://new.invalid/' } }
    await speech.loadVoiceCatalog('index-tts-vllm', 'model-a', original)
    loads.mockRejectedValue(new Error('configuration unavailable'))
    await expect(speech.loadVoiceCatalog('index-tts-vllm', 'model-a', changed)).rejects.toThrow('configuration unavailable')
    expect(speech.availableVoices['index-tts-vllm']).toEqual([])
    loads.mockResolvedValue(voices)
    await speech.loadVoiceCatalog('index-tts-vllm', 'model-a', changed)
    loads.mockResolvedValue(undefined)
    await speech.loadVoiceCatalog('index-tts-vllm', 'model-a', changed)
    expect(speech.availableVoices['index-tts-vllm']).toEqual([])
    expect(speech.voiceCatalogIdentities['index-tts-vllm']).toBeUndefined()
  })

  it('discards a request reset while its configuration fingerprint is pending', async () => {
    const providers = useProviderStore()
    const original = providers.getVoiceCatalogIdentity.bind(providers)
    let finish!: () => void
    const barrier = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.spyOn(providers, 'getVoiceCatalogIdentity').mockImplementation(async (model, configuration) => {
      const identity = await original(model, configuration)
      if (model === 'delayed')
        await barrier
      return identity
    })
    const requests = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    const pending = speech.loadVoiceCatalog('index-tts-vllm', 'delayed', { definitionId: 'index-tts-vllm', config: {} })
    await speech.resetState()
    finish()
    await expect(pending).resolves.toEqual([])
    expect(requests.mock.calls.some(([, model]) => model === 'delayed')).toBe(false)
    expect(speech.availableVoices['index-tts-vllm']).toBeUndefined()
  })

  // https://github.com/moeru-ai/airi/pull/2490#discussion_r3964866488
  it('keeps large provider samples out of replicated speech state', async () => {
    vi.spyOn(useProviderStore(), 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    await speech.loadVoiceCatalog('index-tts-vllm', 'model-a', {
      definitionId: 'index-tts-vllm',
      config: { voiceSample: 'private-sample'.repeat(100000) },
    })
    const state = JSON.stringify({ settings: speech.$state, identities: speech.voiceCatalogIdentities })
    expect(state.length).toBeLessThan(2000)
    expect(state).not.toContain('private-sample')
  })

  // ROOT CAUSE: Clearing a card's voice could auto-pick from the previous model while its replacement loaded.
  it('does not auto-pick from the old model while loading the new catalog', async () => {
    const providers = useProviderStore()
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    speech.activeSpeechProvider = 'openai-compatible-audio-speech'
    speech.activeSpeechModel = 'model-a'
    await new Promise(resolve => setTimeout(resolve, 20))
    loads.mockResolvedValue([
      { id: 'old', name: 'Old', languages: [], provider: 'openai-compatible-audio-speech', recommendedFor: ['en-US'] },
    ])
    await speech.loadVoicesForProvider('openai-compatible-audio-speech', 'model-a')
    await speech.ensureActiveSpeechVoice()
    let finish!: () => void
    loads.mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve([])
    }))
    speech.activeSpeechModel = 'model-b'
    speech.activeSpeechVoiceId = ''
    try {
      await vi.waitFor(() => expect(finish).toBeDefined())
      expect(speech.activeSpeechVoiceId).toBe('')
    }
    finally {
      finish?.()
    }
  })
  // https://github.com/moeru-ai/airi/pull/2490#discussion_r3963756330
  // ROOT CAUSE: A background provider's newer request hid the active provider's pending state and error.
  it('keeps active provider status when another provider finishes first', async () => {
    const providers = useProviderStore()
    const loads = vi.spyOn(providers, 'listProviderVoices').mockResolvedValue([])
    const speech = useSpeechStore()
    speech.activeSpeechProvider = 'index-tts-vllm'
    await new Promise(resolve => setTimeout(resolve, 20))
    let rejectActive!: (error: Error) => void
    loads.mockImplementation(async (provider) => {
      if (provider === 'index-tts-vllm') {
        return new Promise((_resolve, reject) => {
          rejectActive = reject
        })
      }
      return []
    })
    const active = speech.loadVoicesForProvider('index-tts-vllm')
    try {
      await vi.waitFor(() => expect(rejectActive).toBeDefined())
      await speech.loadVoicesForProvider('speech-noop')
      expect(speech.isLoadingSpeechProviderVoices).toBe(true)
      rejectActive(new Error('active provider failed'))
      await active
      expect(speech.speechProviderError).toBe('active provider failed')
      expect(speech.isLoadingSpeechProviderVoices).toBe(false)
    }
    finally {
      rejectActive?.(new Error('test cleanup'))
      await active
    }
  })
})

describe('openAI-compatible PCM speech', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  /** Creates the output of an OpenAI-compatible selection whose requests go to `fetch`. */
  function createOpenAICompatibleOutput(config: Record<string, unknown>, fetch: (request: Request) => Promise<Response>) {
    const providers = useProviderStore()
    vi.spyOn(useProviderConfigStore(), 'getProviderConfig').mockReturnValue(config)
    vi.spyOn(providers, 'getProviderInstance').mockResolvedValue(createOpenAICompatibleProvider({ apiKey: 'key', baseURL: 'https://example.com/v1/', fetch: input => fetch(input as Request) }))
    const output = useSpeechStore().createOutput(
      { provider: 'openai-compatible-audio-speech', model: 'tts-1', voice_id: 'alloy' },
      { playback: {} as never },
    )
    if (!('synthesize' in output))
      throw new Error('OpenAI-compatible speech must synthesize each segment')
    return output
  }

  const request = { streamId: 'stream-1', intentId: 'intent-1', segmentId: 'segment-1', sequence: 0, text: 'Hello', special: null, reason: 'flush', priority: 0, createdAt: 0 } as const

  it('requests pcm and returns PCM blocks before the response ends when PCM streaming is on', async () => {
    const bodies: unknown[] = []
    const body = new ReadableStream<Uint8Array>({
      start(output) {
        // 0x4000 is 0.5. The stream stays open, so the block must arrive before the complete file.
        output.enqueue(new Uint8Array([0x00, 0x40, 0x00, 0x40]))
      },
    })
    const output = createOpenAICompatibleOutput({ streamPcm: true }, async (request) => {
      bodies.push(await request.json())
      return new Response(body, { headers: { 'content-type': 'application/octet-stream' } })
    })

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(bodies).toEqual([expect.objectContaining({ input: 'Hello', model: 'tts-1', response_format: 'pcm', voice: 'alloy' })])
    expect(audio).toBeInstanceOf(ReadableStream)
    const block = await (audio as ReadableStream<PcmBlock>).getReader().read()
    expect(block.value?.sampleRate).toBe(24000)
    expect(Array.from(block.value!.channels[0])).toEqual([0.5, 0.5])
  })

  it('streams PCM whose first samples look like an MPEG frame header', async () => {
    // -1 then -32 is quiet speech. Its bytes also form a valid MPEG layer I frame header.
    const output = createOpenAICompatibleOutput({ streamPcm: true }, async () => new Response(new Uint8Array([0xFF, 0xFF, 0xE0, 0xFF]), { headers: { 'content-type': 'application/octet-stream' } }))

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(audio).toBeInstanceOf(ReadableStream)
    const block = await (audio as ReadableStream<PcmBlock>).getReader().read()
    expect(block.value!.channels[0].length).toBe(2)
  })

  it('keeps the complete audio file when the server ignores pcm and sends MP3', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const output = createOpenAICompatibleOutput({ streamPcm: true }, async () => new Response(new ReadableStream<Uint8Array>({
      start(output) {
        // An ID3 tag starts this MP3 file. The tag arrives in two chunks.
        output.enqueue(new Uint8Array([0x49, 0x44]))
        output.enqueue(new Uint8Array([0x33, 0x04, 0x00]))
        output.enqueue(new Uint8Array([0xFF, 0xFB]))
        output.close()
      },
    })))

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(audio).toBeInstanceOf(Blob)
    expect(new Uint8Array(await (audio as Blob).arrayBuffer())).toEqual(new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0xFF, 0xFB]))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sent mp3'))
  })

  it('requests the default format when the server labels its response as another format', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warn.mockClear()
    const formats: unknown[] = []
    const output = createOpenAICompatibleOutput({ streamPcm: true }, async (request) => {
      const { response_format: format } = await request.json() as { response_format: string }
      formats.push(format)
      return new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { 'content-type': 'audio/mpeg' } })
    })

    const first = await output.synthesize(request, new AbortController().signal)
    const second = await output.synthesize({ ...request, segmentId: 'segment-2', sequence: 1 }, new AbortController().signal)

    expect(first).toBeInstanceOf(Blob)
    expect(second).toBeInstanceOf(Blob)
    expect(formats).toEqual(['pcm', 'mp3', 'mp3'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('keeps the complete audio file when PCM streaming is off', async () => {
    const bodies: unknown[] = []
    const output = createOpenAICompatibleOutput({}, async (request) => {
      bodies.push(await request.json())
      return new Response(new Uint8Array([73, 68, 51]))
    })

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(bodies).toEqual([expect.objectContaining({ response_format: 'mp3' })])
    expect(audio).toBeInstanceOf(Blob)
    expect(new Uint8Array(await (audio as Blob).arrayBuffer())).toEqual(new Uint8Array([73, 68, 51]))
  })

  it('omits stream_format and ignores streamPcm when streamAudio is off', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const output = createOpenAICompatibleOutput({ streamAudio: false, streamPcm: true }, async (request) => {
      bodies.push(await request.json() as Record<string, unknown>)
      return new Response(new Uint8Array([73, 68, 51]))
    })

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('stream_format')
    expect(bodies[0]).not.toHaveProperty('streamAudio')
    expect(bodies[0]).not.toHaveProperty('streamPcm')
    expect(bodies[0]).toMatchObject({ response_format: 'mp3' })
    expect(audio).toBeInstanceOf(Blob)
  })

  it('omits stream_format for manual speech when streamAudio is off', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async (input) => {
        bodies.push(await (input as Request).json() as Record<string, unknown>)
        return new Response(new Uint8Array([73, 68, 51]))
      },
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamAudio: false, streamPcm: true })

    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('stream_format')
    expect(bodies[0]).toMatchObject({ response_format: 'mp3' })
    expect(new Uint8Array(audio)).toEqual(new Uint8Array([73, 68, 51]))
  })

  it('requests pcm and wraps PCM16 bytes in a WAV header for manual speech when PCM streaming is on', async () => {
    const bodies: unknown[] = []
    const pcmBytes = new Uint8Array([0x00, 0x40, 0x00, 0x40])
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async (input) => {
        bodies.push(await (input as Request).json())
        return new Response(pcmBytes, { headers: { 'content-type': 'application/octet-stream' } })
      },
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamPcm: true })
    const bytes = new Uint8Array(audio)

    expect(bodies).toEqual([expect.objectContaining({ input: 'Hello', model: 'tts-1', response_format: 'pcm', voice: 'alloy' })])
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe('WAVE')
    expect(bytes.slice(44)).toEqual(pcmBytes)
  })

  it('keeps the encoded audio bytes for manual speech when the server ignores pcm and sends MP3', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0xFF, 0xFB])
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async () => new Response(mp3Bytes),
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamPcm: true })

    expect(new Uint8Array(audio)).toEqual(mp3Bytes)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sent mp3'))
  })

  it('falls back to the default format for manual speech when the server labels its response as another format', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warn.mockClear()
    const formats: unknown[] = []
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33])
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async (input) => {
        const { response_format: format } = await (input as Request).json() as { response_format: string }
        formats.push(format)
        return new Response(mp3Bytes, { headers: { 'content-type': 'audio/mpeg' } })
      },
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamPcm: true })

    expect(new Uint8Array(audio)).toEqual(mp3Bytes)
    expect(formats).toEqual(['pcm', 'mp3'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('falls back to wav when the server returns audio/wav for the default format', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warn.mockClear()
    const formats: unknown[] = []
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46])
    const output = createOpenAICompatibleOutput({ streamAudio: false }, async (request) => {
      const { response_format: format } = await request.json() as { response_format: string }
      formats.push(format)
      return new Response(wavBytes, { headers: { 'content-type': 'audio/wav' } })
    })

    const first = await output.synthesize(request, new AbortController().signal)
    const second = await output.synthesize({ ...request, segmentId: 'segment-2', sequence: 1 }, new AbortController().signal)

    expect(first).toBeInstanceOf(Blob)
    expect(second).toBeInstanceOf(Blob)
    expect(new Uint8Array(await (first as Blob).arrayBuffer())).toEqual(wavBytes)
    expect(new Uint8Array(await (second as Blob).arrayBuffer())).toEqual(wavBytes)
    expect(formats).toEqual(['mp3', 'wav', 'wav'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('falls back to wav for manual speech when the server returns audio/wav for the default format', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    warn.mockClear()
    const formats: unknown[] = []
    const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46])
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async (input) => {
        const { response_format: format } = await (input as Request).json() as { response_format: string }
        formats.push(format)
        return new Response(wavBytes, { headers: { 'content-type': 'audio/wav' } })
      },
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamAudio: false })

    expect(new Uint8Array(audio)).toEqual(wavBytes)
    expect(formats).toEqual(['mp3', 'wav'])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('uses configured pcmSampleRate for streamed PCM blocks and omits it from the request body', async () => {
    const bodies: Array<Record<string, unknown>> = []
    const output = createOpenAICompatibleOutput({ streamPcm: true, pcmSampleRate: 48000 }, async (request) => {
      bodies.push(await request.json() as Record<string, unknown>)
      return new Response(new Uint8Array([0x00, 0x40, 0x00, 0x40]), { headers: { 'content-type': 'application/octet-stream' } })
    })

    const audio = await output.synthesize(request, new AbortController().signal)

    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('pcmSampleRate')
    expect(audio).toBeInstanceOf(ReadableStream)
    const block = await (audio as ReadableStream<PcmBlock>).getReader().read()
    expect(block.value?.sampleRate).toBe(48000)
  })

  it('uses configured pcmSampleRate in the WAV header for manual speech', async () => {
    const pcmBytes = new Uint8Array([0x00, 0x40, 0x00, 0x40])
    const provider = createOpenAICompatibleProvider({
      apiKey: 'key',
      baseURL: 'https://example.com/v1/',
      fetch: async () => new Response(pcmBytes, { headers: { 'content-type': 'application/octet-stream' } }),
    })

    const audio = await useSpeechStore().speech(provider, 'tts-1', 'Hello', 'alloy', { streamPcm: true, pcmSampleRate: 48000 })
    const view = new DataView(audio)

    expect(view.getUint32(24, true)).toBe(48000)
  })
})

describe('missingSpeechFields', () => {
  const withoutVoice = { provider: 'openai-compatible-audio-speech', model: 'auto', voice_id: '' }

  it('reports a missing voice', () => {
    expect(missingSpeechFields(withoutVoice, {})).toEqual(['voice'])
  })

  it('takes the model and the voice from the provider config', () => {
    expect(missingSpeechFields({ provider: 'openai-compatible-audio-speech', model: '', voice_id: '' }, { model: 'tts-1', voice: 'alloy' })).toEqual([])
  })

  it('reports nothing when speech is off', () => {
    expect(missingSpeechFields({ provider: 'speech-noop', model: '', voice_id: '' }, {})).toEqual([])
  })
})

describe('speechFieldsKeyOf', () => {
  it('names each set of fields with one key', () => {
    expect(speechFieldsKeyOf(['model'])).toBe('model')
    expect(speechFieldsKeyOf(['voice'])).toBe('voice')
    expect(speechFieldsKeyOf(['model', 'voice'])).toBe('model-voice')
    expect(speechFieldsKeyOf([])).toBeUndefined()
  })
})
