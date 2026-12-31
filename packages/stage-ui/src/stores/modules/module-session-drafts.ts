import type { ModuleSession, ModuleSessionValues, SessionModule } from './module-sessions'

import { defineStore } from 'pinia'
import { ref } from 'vue'

/** A session in the editor. Nothing uses it before the user saves it. */
export interface ModuleSessionDraft {
  /** Empty for a new session. */
  id?: string
  name: string
  provider: string
  /** The values of each provider that the user opened in the editor. The way back to a provider finds them again. */
  values: Record<string, ModuleSessionValues>
}

/**
 * Keeps the open session of each module page while the user visits another page, such as the provider settings.
 *
 * Each window has its own drafts, and a restart drops them.
 */
export const useModuleSessionDraftsStore = defineStore('module-session-drafts', () => {
  const drafts = ref<Partial<Record<SessionModule, ModuleSessionDraft>>>({})

  /** Opens an empty draft, or a copy of a session. Values without an id make a new session. */
  function open(module: SessionModule, from: ModuleSessionValues & Partial<Pick<ModuleSession, 'id' | 'name'>> = { provider: '', model: '' }) {
    const { id, name = '', ...values } = from
    drafts.value[module] = {
      id,
      name,
      provider: values.provider,
      values: values.provider ? { [values.provider]: values } : {},
    }
  }

  function selectProvider(module: SessionModule, provider: string) {
    const draft = drafts.value[module]
    if (!draft)
      return
    draft.values[provider] ??= { provider, model: '' }
    draft.provider = provider
  }

  function rename(module: SessionModule, name: string) {
    const draft = drafts.value[module]
    if (draft)
      draft.name = name
  }

  function close(module: SessionModule) {
    delete drafts.value[module]
  }

  return { drafts, open, selectProvider, rename, close }
})
