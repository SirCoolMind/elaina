import en from '@proj-airi/i18n/locales/en'

import { seedProfileSetting } from '@proj-airi/stage-shared/storage'
import { useVisionStore } from '@proj-airi/stage-ui/stores/modules/vision'
import { createPinia, disposePinia } from 'pinia'
import { expect, it, onTestFinished } from 'vitest'
import { render } from 'vitest-browser-vue'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

import VisionPage from './vision.vue'

import 'virtual:uno.css'

// https://github.com/moeru-ai/airi/issues/3153
// ROOT CAUSE:
// The page had no way to turn vision off. The switch now keeps the provider and the model.
it('issue #3153: turns vision off with the switch even when the selected provider is unavailable', async () => {
  seedProfileSetting('vision.active-provider', 'unavailable-vision')
  seedProfileSetting('vision.active-model', 'saved-model')
  const pinia = createPinia()
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:path(.*)*', component: { template: '<div />' } }] })
  await router.push('/settings/modules/vision')
  const view = render(VisionPage, {
    global: { plugins: [pinia, router, createI18n({ legacy: false, locale: 'en', messages: { en } })] },
  })
  onTestFinished(() => {
    view.unmount()
    disposePinia(pinia)
  })

  const toggle = view.getByRole('switch', { name: 'Vision', exact: true })
  const session = view.getByRole('radio', { name: /saved-model/ })
  await expect.element(session).toBeChecked()
  await toggle.click()
  await expect.element(session).not.toBeChecked()
  const vision = useVisionStore(pinia)
  expect(vision.enabled).toBe(false)
  expect(vision.configured).toBe(false)
  expect(vision.activeProvider).toBe('unavailable-vision')
  expect(vision.activeModel).toBe('saved-model')
  await expect.element(toggle).not.toBeChecked()
  await toggle.click()
  expect(vision.enabled).toBe(true)
  expect(vision.activeProvider).toBe('unavailable-vision')
  expect(vision.activeModel).toBe('saved-model')
})
