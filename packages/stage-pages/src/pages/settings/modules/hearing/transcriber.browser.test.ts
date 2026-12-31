import en from '@proj-airi/i18n/locales/en'

import { seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useModuleSessionsStore } from '@proj-airi/stage-ui/stores/modules/module-sessions'
import { createPinia, disposePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from 'vitest-browser-vue'
import { userEvent } from 'vitest/browser'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import TranscriberPage from './transcriber.vue'

import 'virtual:uno.css'

const pinias: ReturnType<typeof createPinia>[] = []

afterEach(() => {
  cleanup()
  pinias.splice(0).forEach(pinia => disposePinia(pinia))
  vi.restoreAllMocks()
})

async function renderTranscriber() {
  const pinia = createPinia()
  pinias.push(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:path(.*)*', component: { template: '<div />' } }],
  })
  await router.push('/settings/modules/hearing/transcriber')

  return render(TranscriberPage, {
    global: {
      plugins: [pinia, router, createI18n({ legacy: false, locale: 'en', messages: { en }, missingWarn: false, fallbackWarn: false })],
    },
  })
}

describe('speech recognition settings', () => {
  // https://github.com/moeru-ai/airi/issues/3153
  // ROOT CAUSE:
  // The page had no way to turn Hearing off. The switch now keeps the provider and the model.
  it('issue #3153: turns recognition off with the switch without deleting the provider or model', async () => {
    seedProfileSetting('hearing.active-provider', 'browser-web-speech-api')
    seedProfileSetting('hearing.active-model', 'web-speech-api')
    const screen = await renderTranscriber()
    const hearing = useHearingStore(pinias[pinias.length - 1])

    expect(hearing.configured).toBe(true)
    const toggle = screen.getByRole('switch', { name: 'Hearing', exact: true })
    const session = screen.getByRole('radio', { name: /web-speech-api|Web Speech/i })
    await expect.element(session).toBeChecked()
    await toggle.click()
    expect(hearing.configured).toBe(false)
    expect(hearing.activeTranscriptionProvider).toBe('browser-web-speech-api')
    expect(hearing.activeTranscriptionModel).toBe('web-speech-api')
    await expect.element(session).not.toBeChecked()
    await expect.element(toggle).not.toBeChecked()
    await toggle.click()
    expect(hearing.configured).toBe(true)
    expect(hearing.activeTranscriptionModel).toBe('web-speech-api')
  })

  it('shows the microphone and the playground without the overview controls', async () => {
    const screen = await renderTranscriber()

    await expect.element(screen.getByText('Input device')).toBeVisible()
    await expect.element(screen.getByTestId('hearing-playground-monitor-toggle')).toBeVisible()
    expect(screen.getByTestId('hearing-input-mode').query()).toBeNull()
    expect(screen.getByTestId('hearing-auto-send').query()).toBeNull()
  })

  it('saves the spoken languages with the session and keeps an unknown name out', async () => {
    seedProfileSetting('hearing.active-provider', 'openai-compatible-audio-transcription')
    seedProfileSetting('hearing.active-model', 'whisper-1')
    const screen = await renderTranscriber()
    const sessions = useModuleSessionsStore(pinias[pinias.length - 1])

    await screen.getByRole('button', { name: 'Edit whisper-1' }).click()
    const field = screen.getByRole('textbox', { name: /Languages you speak/ })
    await field.fill('Malay, Klingon')
    await userEvent.tab()
    await expect.element(screen.getByText(/Klingon/)).toBeVisible()

    await field.fill('malay, English')
    await userEvent.tab()
    await screen.getByRole('button', { name: 'Save', exact: true }).click()
    await vi.waitFor(() => expect(sessions.sessionsOf('transcription')).toMatchObject([{ model: 'whisper-1', languages: ['ms', 'en'] }]))
  })

  // Both providers can use the name whisper-large-v3-turbo, so the old model must not select Whisper on the new session.
  it('starts a GlobalSTT session with TinyASR, and lists the models after the server starts', async () => {
    seedProfileSetting('hearing.active-provider', 'openai-compatible-audio-transcription')
    seedProfileSetting('hearing.active-model', 'whisper-large-v3-turbo')
    let running = false
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (!running)
        throw new TypeError('Failed to fetch')
      return Response.json({ data: [{ id: 'tinyasr', name: 'TinyASR' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Turbo' }] })
    })
    const screen = await renderTranscriber()
    const hearing = useHearingStore(pinias[pinias.length - 1])

    await screen.getByRole('button', { name: 'New', exact: true }).click()
    await screen.getByRole('button', { name: /GlobalSTT/ }).click()
    await expect.element(screen.getByText(/desktop shortcut "Start GlobalSTT"/)).toBeVisible()
    expect(hearing.activeTranscriptionModel).toBe('whisper-large-v3-turbo')

    running = true
    await screen.getByRole('button', { name: 'Check connection' }).click()
    await expect.element(screen.getByText('Whisper Turbo')).toBeVisible()
    await screen.getByRole('button', { name: 'Save and use' }).click()
    await vi.waitFor(() => expect(hearing.activeTranscriptionModel).toBe('tinyasr'))
    expect(hearing.activeTranscriptionProvider).toBe('global-stt')
    expect(hearing.configured).toBe(true)
    await expect.element(screen.getByRole('radio', { name: /TinyASR/i })).toBeChecked()
  })

  it('does not open the microphone when the page opens', async () => {
    const capture = vi.spyOn(navigator.mediaDevices, 'getUserMedia')
    const screen = await renderTranscriber()

    await expect.element(screen.getByTestId('hearing-playground-monitor-toggle')).toBeVisible()
    expect(capture).not.toHaveBeenCalled()
  })
})
