import { getProfileSettingRecord, modelScopedSettingKey, setActiveDisplayModelForSettings, setProfileSettingValue } from '@proj-airi/stage-shared/storage'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'

import { defaultVrmHair, VRM_HAIR_SETTING } from '../composables/vrm/hair'
import { useModelStore } from './model-store'

// A default that this window stored on activation replaced the hair that another window had just chosen.
it('does not store a hair when a model becomes active, and takes a hair that arrives later', () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const key = modelScopedSettingKey('model-with-hair', VRM_HAIR_SETTING)

  try {
    const store = useModelStore()
    setActiveDisplayModelForSettings('three', 'model-with-hair')
    expect(store.hair).toBeNull()
    expect(getProfileSettingRecord(key)).toBeUndefined()

    const hair = { ...defaultVrmHair(['ponytail']), color: 'caramel' as const }
    setProfileSettingValue(key, hair)
    expect(store.hair).toEqual(hair)

    setActiveDisplayModelForSettings('three', 'model-without-choice')
    expect(store.hair).toBeNull()
  }
  finally {
    setActiveDisplayModelForSettings('three', '')
    disposePinia(pinia)
  }
})
