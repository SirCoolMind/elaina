import type { Component } from 'vue'

import en from '@proj-airi/i18n/locales/en'

import { MotionPlugin } from '@vueuse/motion'
import { generateSpeech } from '@xsai/audio'
import { createPinia, disposePinia } from 'pinia'
import { createSyncedPiniaPlugin } from 'pinia-plugin-synced'
import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createApp, h } from 'vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import SpeechSettings from '../../../../stage-pages/src/pages/settings/modules/speech.vue'

import { injectKeyPiniaSynced } from '../../libs/pinia/synced-context'
import { useProviderConfigStore } from '../providers/config'
import { useProviderStore } from '../providers/provider'
import { useModuleSessionsStore } from './module-sessions'
import { useSpeechStore } from './speech'

// Analytics delivery is external IO. Exercise the real page and stores while
// recording its outgoing payload instead of sending product events.
vi.mock('@xsai/audio', { spy: true })

const cleanups: Array<() => void> = []

/** Mounts a real renderer with a separate Pinia and BroadcastChannel runtime. */
function mountRenderer(namespace: string, page?: Component) {
  const pinia = createPinia()
  const runtime = createSyncedPiniaPlugin({ namespace, leadership: page ? 'follower-only' : 'leader-only' })
  pinia.use(runtime.plugin)
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp({
    setup() {
      useSpeechStore()
      useModuleSessionsStore()
      return () => page ? h(page) : null
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [] })
  app.provide(injectKeyPiniaSynced, runtime)
    .use(pinia)
    .use(router)
    .use(MotionPlugin)
    .use(createI18n({ legacy: false, locale: 'en', messages: { en } }))
    .mount(container)
  cleanups.push(() => {
    app.unmount()
    disposePinia(pinia)
    runtime.dispose()
    container.remove()
  })
  return { app, pinia, runtime, container, speech: useSpeechStore(pinia) }
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

// https://github.com/moeru-ai/airi/issues/3153
// ROOT CAUSE:
// None replaced the selected speech configuration. The source action now retains it and commits activation in the leader.
it('issue #3153: turns speech off from a follower and restores the saved model and voice', async () => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ voices: [], data: [] })))
  const namespace = `speech-disabled:${crypto.randomUUID()}`
  const leader = mountRenderer(namespace)
  await vi.waitFor(() => expect(leader.runtime.isLeader()).toBe(true))
  const provider = 'openai-compatible-audio-speech'
  await useProviderConfigStore(leader.pinia).ensureProvider(provider, provider, { apiKey: 'key', baseUrl: 'https://voices.invalid/v1/' })
  await useProviderStore(leader.pinia).forceProviderConfigured(provider)
  await leader.speech.selectProviderModel(provider, 'tts-1', 'alloy')
  const follower = mountRenderer(namespace, SpeechSettings)
  await vi.waitFor(() => expect(follower.speech.activeSpeechVoiceId).toBe('alloy'))
  const view = page.elementLocator(follower.container)
  const toggle = view.getByRole('switch', { name: 'Speech', exact: true })
  const session = view.getByRole('radio', { name: /alloy/ })
  await expect.element(toggle).toBeChecked()
  await expect.element(session).toBeChecked()
  await toggle.click()
  await vi.waitFor(() => expect(leader.speech.enabled).toBe(false))
  expect(leader.speech.configured).toBe(false)
  expect(leader.speech.activeSpeechProvider).toBe(provider)
  expect(leader.speech.activeSpeechModel).toBe('tts-1')
  expect(leader.speech.activeSpeechVoiceId).toBe('alloy')
  // The leader commits before the follower renders its snapshot. Wait for the
  // displayed state before clicking a radio that was previously selected.
  await expect.element(toggle).not.toBeChecked()
  await expect.element(session).not.toBeChecked()
  // The choice of a session turns the module on again.
  // The card text changes when the voices load, so a text locator goes stale.
  ;(session.element() as HTMLInputElement).click()
  await vi.waitFor(() => expect(leader.speech.enabled).toBe(true))
  await expect.element(toggle).toBeChecked()
  expect(follower.speech.activeSpeechProvider).toBe(provider)
  expect(leader.speech.activeSpeechModel).toBe('tts-1')
  expect(leader.speech.activeSpeechVoiceId).toBe('alloy')
})

// https://github.com/moeru-ai/airi/issues/3153
// ROOT CAUSE:
// The preview bypassed module cancellation. Disabling now aborts its request and rejects late audio.
it('issue #3153: cancels a speech preview when another window disables speech', async () => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ voices: [], data: [] })))
  const pending = Promise.withResolvers<Blob>()
  vi.mocked(generateSpeech).mockReturnValue(pending.promise)
  const namespace = `speech-preview-disabled:${crypto.randomUUID()}`
  const leader = mountRenderer(namespace)
  await vi.waitFor(() => expect(leader.runtime.isLeader()).toBe(true))
  const provider = 'openai-compatible-audio-speech'
  await useProviderConfigStore(leader.pinia).ensureProvider(provider, provider, { apiKey: 'key', baseUrl: 'https://voices.invalid/v1/' })
  await useProviderStore(leader.pinia).forceProviderConfigured(provider)
  await leader.speech.selectProviderModel(provider, 'tts-1', 'alloy')
  const follower = mountRenderer(namespace, SpeechSettings)
  const preview = () => Array.from(follower.container.querySelectorAll('button')).find(button => button.textContent?.includes('Test Voice'))!
  await vi.waitFor(() => expect(preview()?.disabled).toBe(false))
  preview().click()
  await vi.waitFor(() => expect(generateSpeech).toHaveBeenCalledTimes(1))
  const signal = vi.mocked(generateSpeech).mock.calls[0][1].signal
  await leader.speech.selectSource('speech-noop')
  await vi.waitFor(() => expect(signal?.aborted).toBe(true))
  pending.resolve(new Blob())
  await vi.waitFor(() => expect(preview()?.disabled).toBe(true))
  expect(follower.container.querySelector('audio')).toBeNull()
})

// https://github.com/moeru-ai/airi/actions/runs/34348745853/job/102456521103
// https://github.com/moeru-ai/airi/pull/2490#discussion_r3967708960
// ROOT CAUSE: The page awaited leader RPCs without handling a transport failure, so the rejection reached Vue's global handler.
it.each(['adoptCurrent', 'useSession'] as const)('shows a transport failure of %s in the settings page', async (action) => {
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ voices: [], data: [] })))
  const namespace = `speech-settings:${crypto.randomUUID()}`
  const leader = mountRenderer(namespace)
  await vi.waitFor(() => expect(leader.runtime.isLeader()).toBe(true))
  const provider = 'openai-compatible-audio-speech'
  await useProviderConfigStore(leader.pinia).ensureProvider(provider, provider, { apiKey: 'key', baseUrl: 'https://voices.invalid/v1/' })
  await leader.speech.selectProviderModel(provider, 'tts-1', 'alloy')
  const sessions = useModuleSessionsStore(leader.pinia)
  if (action === 'useSession') {
    await sessions.adoptCurrent('speech')
    await sessions.saveSession('speech', { provider, model: 'tts-1', voice: 'nova', name: '' })
  }
  const postMessage = BroadcastChannel.prototype.postMessage
  vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementation(function (this: BroadcastChannel, message) {
    if (JSON.stringify(message).includes(action))
      throw new Error('Session transport unavailable')
    postMessage.call(this, message)
  })
  const follower = mountRenderer(namespace, SpeechSettings)
  const globalErrors = vi.fn()
  follower.app.config.errorHandler = globalErrors
  const view = page.elementLocator(follower.container)
  if (action === 'useSession') {
    const other = view.getByRole('radio', { name: /nova/ })
    await expect.element(other).toBeInTheDocument()
    // The card text changes when the provider names load, so a text locator goes stale.
    ;(other.element() as HTMLInputElement).click()
  }
  await expect.element(view.getByText('Session transport unavailable')).toBeVisible()
  expect(globalErrors).not.toHaveBeenCalled()
  expect(leader.speech.activeSpeechVoiceId).toBe('alloy')
})
