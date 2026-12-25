import type { LeadershipMode } from 'pinia-plugin-synced'

import en from '@proj-airi/i18n/locales/en'

import { createPinia, disposePinia } from 'pinia'
import { createSyncedPiniaPlugin } from 'pinia-plugin-synced'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import { trackPendingActions } from '../../libs/pinia/pending-actions'
import { injectKeyPiniaSynced } from '../../libs/pinia/synced-context'
import { useProviderConfigStore } from '../providers/config'
import { useProviderStore } from '../providers/provider'
import { useAiriCardStore } from './airi-card'
import { useSpeechStore } from './speech'

const definitionId = 'openai-compatible-audio-speech'
const providerId = 'custom-speech'
const speechModel = 'custom-tts'
const config = { apiKey: 'test-key', baseUrl: 'https://speech.example.com/v1/' }
const cleanups = new Set<() => Promise<void>>()
const nativeFetch = globalThis.fetch

/** Mounts real stores in an isolated renderer. */
function mountRenderer(namespace: string, leadership: LeadershipMode) {
  const pinia = createPinia()
  const runtime = createSyncedPiniaPlugin({ namespace, leadership })
  pinia.use(runtime.plugin)
  const pending = trackPendingActions(pinia)
  let pendingRPCs = 0
  // Synced wrappers bypass the caller's $onAction hooks. Track their real returned promises after the runtime installs them.
  pinia.use(({ options, store }) => {
    const synced = options.synced
    if (!synced || synced === true || !synced.actions)
      return
    const actions = Array.isArray(synced.actions) ? synced.actions : Object.keys(synced.actions)
    for (const name of actions) {
      const action = store[name]
      store[name] = async (...args: unknown[]) => {
        pendingRPCs++
        try {
          return await action.apply(store, args)
        }
        finally {
          pendingRPCs--
        }
      }
    }
  })
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    setup() {
      useSpeechStore()
      useAiriCardStore()
      return () => null
    },
  })
  app.provide(injectKeyPiniaSynced, runtime)
    .use(pinia)
    .use(createRouter({ history: createMemoryHistory(), routes: [] }))
    .use(createI18n({ legacy: false, locale: 'en', messages: { en } }))
    .mount(container)
  const drain = () => vi.waitFor(async () => {
    // A reply can wake store watchers. Let their Vue jobs enqueue the next action before checking both counters.
    await nextTick()
    expect(pending()).toBe(0)
    expect(pendingRPCs).toBe(0)
  })
  const dispose = async () => {
    // Stop component producers first. Keep the leader and both transports alive through unmount and store cleanup work.
    app.unmount()
    await drain()
    disposePinia(pinia)
    await drain()
    runtime.dispose()
    container.remove()
    cleanups.delete(dispose)
  }
  cleanups.add(dispose)
  return { app, container, runtime, dispose, cards: useAiriCardStore(pinia), speech: useSpeechStore(pinia), providers: useProviderStore(pinia), config: useProviderConfigStore(pinia) }
}

afterEach(async () => {
  for (const dispose of [...cleanups].reverse())
    await dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

// https://github.com/moeru-ai/airi/issues/3456
// ROOT CAUSE:
// The follower's action hooks cannot see an RPC waiting for its reply. Unmount can also queue work after the initial drain.
// Teardown must keep synchronization alive until these caller promises settle.
it.each(['unmount', 'next tick'])('drains an Issue #3456 speech selection RPC queued during %s before closing its follower', async (timing) => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href)
    return url.protocol === 'data:' || url.pathname.endsWith('.wasm')
      ? nativeFetch(input, init)
      : Response.json({ data: [], voices: [], models: [] })
  }))
  const namespace = `speech:${crypto.randomUUID()}`
  const leader = mountRenderer(namespace, 'leader-only')
  await vi.waitFor(() => expect(leader.runtime.isLeader()).toBe(true))
  await leader.config.ensureProvider(providerId, definitionId, config)
  const follower = mountRenderer(namespace, 'follower-only')
  await vi.waitFor(() => expect(follower.runtime.getLeaderId()).toBe(leader.runtime.participantId))

  const postMessage = BroadcastChannel.prototype.postMessage
  let callNumber: number | undefined
  let releaseReply: (() => void) | undefined
  // Hold the reply to this follower's selection. The leader still commits the selection.
  const transport = vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(function (this: BroadcastChannel, message) {
    if (message.name === 'onCall' && message.rest[0] === follower.runtime.participantId
      && message.rest[2] === 'invokeAction' && message.rest[3].storeId === 'speech'
      && message.rest[3].actionName === 'selectProviderModel') {
      callNumber = message.rest[1]
    }
    if (callNumber !== undefined && message.name === 'onReturn'
      && message.to === follower.runtime.participantId && message.rest[0] === callNumber) {
      releaseReply = () => postMessage.call(this, message)
      return
    }
    postMessage.call(this, message)
  })
  const disposeRuntime = vi.spyOn(follower.runtime, 'dispose')
  const persistence = Promise.withResolvers<Awaited<ReturnType<typeof follower.speech.selectProviderModel>>>()
  follower.app.onUnmount(async () => {
    try {
      if (timing === 'next tick')
        await nextTick()
      persistence.resolve(await follower.speech.selectProviderModel(providerId, speechModel, 'custom-voice'))
    }
    catch (error) {
      persistence.reject(error)
    }
  })
  const closing = follower.dispose()
  // Observe rejections even if an assertion fails before the reply is released.
  const outcomes = vi.fn()
  void Promise.allSettled([closing, persistence.promise]).then(outcomes)
  try {
    await vi.waitFor(() => expect(releaseReply).toBeTypeOf('function'))
    expect(leader.speech.activeSpeechModel).toBe(speechModel)
    expect(disposeRuntime).not.toHaveBeenCalled()
  }
  finally {
    releaseReply?.()
    transport.mockRestore()
  }
  await vi.waitFor(() => expect(outcomes).toHaveBeenCalledWith([
    { status: 'fulfilled', value: undefined },
    { status: 'fulfilled', value: { provider: providerId, model: speechModel } },
  ]))
  expect(disposeRuntime).toHaveBeenCalledOnce()
}, 30000)
