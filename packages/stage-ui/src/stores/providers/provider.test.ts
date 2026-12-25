import type { Session, User } from 'better-auth'

import { seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { inferenceServiceProvidersService } from '../../services/inference-service-providers'
import { useAuthStore } from '../auth'
import { useProviderConfigStore } from './config'
import { useProviderStore } from './provider'

const mocks = vi.hoisted(() => ({
  updateCredits: vi.fn(async () => Response.json({ flux: 0 })),
}))

vi.mock('../../composables/api', () => ({
  client: {
    api: {
      v1: {
        flux: { $get: mocks.updateCredits },
      },
    },
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}))

/** Creates stable authenticated state for provider-store tests. */
function createAuthenticatedState(): { session: Session, token: string, user: User } {
  const user: User = {
    id: 'user-1',
    name: 'AIRI User',
    email: 'user@example.com',
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }
  const session: Session = {
    id: 'session-1',
    token: 'server-session-token',
    userId: user.id,
    expiresAt: new Date('2026-12-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }
  return { session, token: 'restored-access-token', user }
}

function stubOpenAiReplica(config: Record<string, unknown>) {
  const listRemote = vi.spyOn(inferenceServiceProvidersService, 'listRemote').mockResolvedValue([{
    id: 'openai-compatible',
    definitionId: 'openai-compatible',
    config,
    updatedAt: '2026-01-02T00:00:00.000Z',
    deletedAt: null,
  }])
  const upsertRemote = vi.spyOn(inferenceServiceProvidersService, 'upsertRemote').mockImplementation(async (_client, provider) => ({
    id: provider.id,
    definitionId: provider.definitionId,
    config: provider.config,
    updatedAt: '2026-01-02T00:00:00.000Z',
    deletedAt: null,
  }))
  const deleteRemote = vi.spyOn(inferenceServiceProvidersService, 'deleteRemote').mockResolvedValue()
  useAuthStore().$patch(createAuthenticatedState())
  return () => {
    listRemote.mockRestore()
    upsertRemote.mockRestore()
    deleteRemote.mockRestore()
  }
}

describe('provider store synchronization boundary', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.updateCredits.mockClear()
  })

  // ROOT CAUSE:
  //
  // Provider actions, serializable runtime data, and computedAsync output
  // shared one synced store. Applying the derived ref in every Electron
  // renderer restarted its local async computation, which proposed another
  // snapshot and starved the main window's event loop.
  //
  // We fixed this by keeping executable actions in the provider store and
  // placing the replicated data in an internal state-only store.
  it('keeps replicated runtime data out of the executable provider store state', () => {
    const store = useProviderStore()
    const runtimeState = {
      models: [],
      defaultModel: null,
      modelStatus: 'ready' as const,
      modelError: null,
    }

    store.providerRuntimeState.openai = runtimeState

    expect(store.$state).not.toHaveProperty('providerRuntimeState')
    expect(store.$state).not.toHaveProperty('providerAvailabilityOverrides')
    expect(store.providerRuntimeState.openai).toEqual(runtimeState)
  })

  // ROOT CAUSE:
  //
  // The provider store installed immediate watchers that called synchronized
  // background actions. Every renderer created the same watchers, so one
  // shared state transition produced one routed action per renderer.
  //
  // We fixed this by keeping background work behind explicit action calls.
  it('does not start background provider actions when shared configuration changes', async () => {
    const store = useProviderStore()
    const configStore = useProviderConfigStore()

    await nextTick()
    await new Promise<void>(resolve => queueMicrotask(resolve))

    const refreshValidation = vi.spyOn(store, 'refreshListedProviderValidation').mockResolvedValue()
    const refreshModels = vi.spyOn(store, 'refreshModelsForChangedCredentials').mockResolvedValue()

    configStore.ensureProvider('openai-compatible', 'openai-compatible', { apiKey: 'test-key', baseUrl: 'https://custom.test/v1/' })
    await nextTick()
    await new Promise<void>(resolve => queueMicrotask(resolve))

    expect(refreshValidation).not.toHaveBeenCalled()
    expect(refreshModels).not.toHaveBeenCalled()
  })

  // ROOT CAUSE:
  //
  // Provider metadata projection called the config store's `getProvider`
  // action once for every registered provider. Pinia tracing and plugins then
  // processed hundreds of action lifecycle events during renderer startup,
  // even though each call was only a read.
  // Internal provider projections now read the reactive provider map directly.
  it('does not dispatch config actions while projecting provider metadata', async () => {
    const configStore = useProviderConfigStore()
    let getProviderCalls = 0
    configStore.$onAction(({ name }) => {
      if (name === 'getProvider')
        getProviderCalls += 1
    })

    useProviderStore()
    await nextTick()

    expect(getProviderCalls).toBe(0)
  })

  // ROOT CAUSE:
  //
  // Speech settings pages wrote defaults into the computed `configs` map before
  // provider initialization. The derived entry made `initializeProvider` skip
  // the source provider record, so later input was not persisted.
  //
  // The provider record is now the only existence check. A derived entry cannot
  // prevent initialization of the persisted source state.
  // https://github.com/moeru-ai/airi/issues/2449
  it('creates the provider when only a derived configuration entry exists (Issue #2449)', async () => {
    const store = useProviderStore()
    const configStore = useProviderConfigStore()

    configStore.configs['openai-compatible-audio-speech'] = { model: 'qwen' }

    expect(configStore.getProvider('openai-compatible-audio-speech')).toBeUndefined()

    await store.initializeProvider('openai-compatible-audio-speech')

    expect(configStore.getProvider('openai-compatible-audio-speech')).toMatchObject({
      id: 'openai-compatible-audio-speech',
      definitionId: 'openai-compatible-audio-speech',
    })
  })

  it('uses the current interface language when Sherpaw is first configured', async () => {
    seedProfileSetting('app.language', 'en')

    const store = useProviderStore()
    const configStore = useProviderConfigStore()

    await store.initializeProvider('speech-noop')
    seedProfileSetting('app.language', 'zh-Hans')
    await store.initializeProvider('sherpaw-transcription')

    expect(configStore.getProviderConfig('sherpaw-transcription')).toMatchObject({
      model: 'paraformer-zh-en',
      modelLanguageFilter: 'zh',
    })
  })

  // ROOT CAUSE:
  //
  // getModelsForProvider created a new empty array for every cache miss.
  // Reactive consumers observed a false list change after each synced patch.
  //
  // We fixed this by returning one frozen fallback until a catalog exists.
  it('reuses the empty model-list fallback', () => {
    const store = useProviderStore()

    const first = store.getModelsForProvider('missing-provider')
    const second = store.getModelsForProvider('missing-provider')

    expect(second).toBe(first)
    expect(second).toEqual([])
  })

  it('applies provider-owned reasoning options without changing the cached provider', async () => {
    const store = useProviderStore()
    const configStore = useProviderConfigStore()
    configStore.ensureProvider('ollama', 'ollama', { baseUrl: 'http://localhost:11434/v1/' })

    const baseProvider = await store.getProviderInstance('ollama')
    const reasoningDisabledProvider = await store.getChatProviderInstance('ollama', { reasoning: 'disabled' })
    const reasoningEnabledProvider = await store.getChatProviderInstance('ollama', { reasoning: 'enabled' })

    expect(reasoningDisabledProvider).not.toBe(baseProvider)
    expect(reasoningEnabledProvider).not.toBe(baseProvider)
    expect(reasoningDisabledProvider.generation('any-model').config).toMatchObject({ reasoningEffort: 'none' })
    expect(reasoningEnabledProvider.generation('any-model').config).toMatchObject({ reasoningEffort: 'medium' })
    expect(await store.getProviderInstance('ollama')).toBe(baseProvider)
  })

  // https://github.com/moeru-ai/airi/pull/2471#discussion_r3948440504
  it('drops a cached provider instance only when replica credentials change', async () => {
    // ROOT CAUSE:
    //
    // Login merge replaced the persisted OpenAI key and left providerInstanceCache
    // holding a client built from the previous key. Later chat returned that
    // client until reload.
    const store = useProviderStore()
    const configStore = useProviderConfigStore()
    const openaiConfig = {
      apiKey: 'sk-old',
      baseUrl: 'https://api.openai.com/v1/',
    }
    configStore.ensureProvider('openai-compatible', 'openai-compatible', openaiConfig)
    const first = await store.getProviderInstance('openai-compatible')
    let restore = stubOpenAiReplica({ ...openaiConfig })

    try {
      await configStore.syncProviders()
      expect(await store.getProviderInstance('openai-compatible')).toBe(first)

      restore()
      restore = stubOpenAiReplica({
        apiKey: 'sk-new',
        baseUrl: 'https://api.openai.com/v1/',
      })
      await configStore.syncProviders()

      const second = await store.getProviderInstance('openai-compatible')
      expect(second).not.toBe(first)
      expect(configStore.providers['openai-compatible']?.config).toEqual({
        apiKey: 'sk-new',
        baseUrl: 'https://api.openai.com/v1/',
      })
    }
    finally {
      restore()
    }
  })

  // https://github.com/moeru-ai/airi/pull/2471#discussion_r3999470560
  it('drops a cached instance when replicated credentials change without a local sync', async () => {
    // ROOT CAUSE:
    //
    // onAfterSync ran only inside the leader-routed syncProviders action.
    // The chat window is follower-only. It received the new key in the
    // replicated snapshot and kept the old client in providerInstanceCache.
    //
    // Each renderer now watches replicated credentials and drops its own cache.
    const store = useProviderStore()
    const configStore = useProviderConfigStore()
    configStore.ensureProvider('openai-compatible', 'openai-compatible', {
      apiKey: 'sk-old',
      baseUrl: 'https://api.openai.com/v1/',
    })
    const first = await store.getProviderInstance('openai-compatible')

    configStore.providers['openai-compatible'] = {
      ...configStore.providers['openai-compatible']!,
      config: {
        apiKey: 'sk-new',
        baseUrl: 'https://api.openai.com/v1/',
      },
    }

    const second = await store.getProviderInstance('openai-compatible')
    expect(second).not.toBe(first)
  })

  // https://github.com/moeru-ai/airi/pull/2471#discussion_r3999454891
  it('adopts a remote addProvider instance on a fresh device', async () => {
    // ROOT CAUSE:
    //
    // onRemoteWorking validated row.id. addProvider ids are nanoids, so a
    // fresh device threw and merge skipped the row (broken × none).
    //
    // The working check now uses row.definitionId.
    const configStore = useProviderConfigStore()
    useProviderStore()
    const instanceId = 'added-speech-1'
    const config = { apiKey: 'sk-speech', baseUrl: 'https://api.example.com/v1/' }
    const restore = stubOpenAiReplica(config)
    vi.mocked(inferenceServiceProvidersService.listRemote).mockResolvedValue([{
      id: instanceId,
      definitionId: 'openai-compatible-audio-speech',
      config,
      updatedAt: '2026-01-02T00:00:00.000Z',
      deletedAt: null,
    }])

    try {
      await configStore.syncProviders()
      expect(configStore.providers[instanceId]?.config).toEqual(config)
    }
    finally {
      restore()
    }
  })

  // ROOT CAUSE:
  //
  // A model request kept a reference to its runtime entry across an await.
  // A synced snapshot replaced that entry before the request completed. The
  // request then wrote ready to the detached entry and left the current entry
  // in loading state.
  it('updates the current runtime entry after a synced snapshot replaces it', async () => {
    const store = useProviderStore()
    useProviderConfigStore().ensureProvider('openai-compatible', 'openai-compatible', { apiKey: 'test-key', baseUrl: 'https://custom.test/v1/' })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [{ id: 'model-a' }, { id: 'model-b' }] })))
    const request = store.fetchModelsForProvider('openai-compatible')

    expect(store.providerRuntimeState['openai-compatible']?.modelStatus).toBe('loading')

    store.providerRuntimeState['openai-compatible'] = {
      models: [],
      defaultModel: null,
      modelStatus: 'loading',
      modelError: null,
    }

    await request
    vi.unstubAllGlobals()

    expect(store.providerRuntimeState['openai-compatible']?.modelStatus).toBe('ready')
    expect(store.providerRuntimeState['openai-compatible']?.modelError).toBeNull()
    expect(store.providerRuntimeState['openai-compatible']?.models).toEqual([
      expect.objectContaining({ id: 'model-a' }),
      expect.objectContaining({ id: 'model-b' }),
    ])
  })

  // ROOT CAUSE:
  //
  // Speech startup previously had both an immediate watcher and a mounted
  // refresh. Multiple renderers could also request the same catalog through
  // the synchronized provider action. Each caller created its own request.
  //
  // We keep one leader-owned request per provider, model, and configuration
  // until it settles, so concurrent callers share the same result.
  it('shares concurrent voice catalog requests', async () => {
    const store = useProviderStore()
    let resolveRequest: ((response: Response) => void) | undefined
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
      resolveRequest = resolve
    }))
    vi.stubGlobal('fetch', fetchMock)

    try {
      const first = store.listProviderVoices('index-tts-vllm', 'auto')
      const second = store.listProviderVoices('index-tts-vllm', 'auto')

      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      resolveRequest?.(new Response('{}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }))

      await expect(Promise.all([first, second])).resolves.toEqual([[], []])
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
    finally {
      vi.unstubAllGlobals()
    }
  })
})
