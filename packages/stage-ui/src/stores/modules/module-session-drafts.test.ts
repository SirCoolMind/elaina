import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'

import { useModuleSessionDraftsStore } from './module-session-drafts'

describe('module session drafts', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('keeps the values of a provider while the user looks at another one', () => {
    const store = useModuleSessionDraftsStore()
    store.open('consciousness')
    store.selectProvider('consciousness', 'lm-studio')
    store.drafts.consciousness!.values['lm-studio'].model = 'qwen'
    store.selectProvider('consciousness', 'ollama')
    expect(store.drafts.consciousness!.values.ollama.model).toBe('')
    store.selectProvider('consciousness', 'lm-studio')
    expect(store.drafts.consciousness!.values['lm-studio'].model).toBe('qwen')
  })

  it('edits a copy, so a cancel leaves the session as it was', () => {
    const store = useModuleSessionDraftsStore()
    const session = { id: 'a', name: 'Local', provider: 'lm-studio', model: 'qwen' }
    store.open('vision', session)
    store.drafts.vision!.values['lm-studio'].model = 'other'
    store.close('vision')
    expect(session.model).toBe('qwen')
    expect(store.drafts.vision).toBeUndefined()
  })
})
