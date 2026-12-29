import { getProfileSettingValue, modelScopedSettingKey, resetSettingsRuntimeCache } from '@proj-airi/stage-shared/storage'
import { defaultVrmHair, VRM_HAIR_SETTING } from '@proj-airi/stage-ui-three/hair'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useCharacterLooksStore } from './character-looks'

const OFFICE = 'preset-vrm-6'
const DRESSY = 'preset-vrm-8'

const mocks = vi.hoisted(() => ({
  selected: undefined as unknown as { value: string },
  setModel: vi.fn(async (id: string) => {
    mocks.selected.value = id
    return true
  }),
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('./display-models', () => ({ useDisplayModelsStore: () => ({ displayModels: [{ id: 'preset-vrm-6' }, { id: 'preset-vrm-8' }] }) }))
vi.mock('./modules/airi-card', () => ({ useAiriCardStore: () => ({ setActiveCardDefaultAvatarModel: mocks.setModel }) }))
vi.mock('./settings/stage-model', async () => {
  const { defineStore } = await import('pinia')
  return { useSettingsStageModel: defineStore('settings-stage-model', () => ({ stageModelSelected: mocks.selected })) }
})

const storedHair = (modelId: string) => getProfileSettingValue(modelScopedSettingKey(modelId, VRM_HAIR_SETTING))

describe('character looks', () => {
  beforeEach(() => {
    resetSettingsRuntimeCache('test')
    mocks.selected = ref(OFFICE)
    mocks.setModel.mockClear()
    setActivePinia(createPinia())
  })

  it('lists the looks of the outfits on this device, and marks the look of the file', () => {
    const store = useCharacterLooksStore()

    expect(store.looks.map(look => look.id)).toEqual(['office', 'office-bun', 'evening', 'party'])
    expect(store.activeLookId).toBe('office')
  })

  it('lists no looks for a character with another model', () => {
    mocks.selected.value = 'preset-vrm-3'

    expect(useCharacterLooksStore().looks).toEqual([])
  })

  it('changes only the hair when the outfit stays', async () => {
    const store = useCharacterLooksStore()

    expect(await store.applyLook('office-bun')).toBe(true)

    expect(mocks.setModel).not.toHaveBeenCalled()
    expect(storedHair(OFFICE)).toMatchObject({ shape: 'bun', color: 'soft-black' })
    expect(store.activeLookId).toBe('office-bun')
  })

  it('stores the hair before it changes the outfit', async () => {
    const store = useCharacterLooksStore()
    mocks.setModel.mockImplementationOnce(async (id) => {
      expect(storedHair(DRESSY)).toMatchObject({ color: 'honey-blonde' })
      mocks.selected.value = id
      return true
    })

    await store.applyLook('party')

    expect(mocks.setModel).toHaveBeenCalledWith(DRESSY)
    expect(store.activeLookId).toBe('party')
  })

  it('saves, replaces, and removes a set, and keeps it after a restart', async () => {
    const hair = { ...defaultVrmHair(['ponytail']), color: 'caramel' as const }
    const store = useCharacterLooksStore()

    store.saveLook(' Friday ', hair)
    store.saveLook('Friday', { ...hair, length: 0.5 })
    expect(store.savedLooks).toHaveLength(1)

    setActivePinia(createPinia())
    const restarted = useCharacterLooksStore()
    const saved = restarted.savedLooks[0]
    expect(saved).toMatchObject({ name: 'Friday', modelId: OFFICE, hair: { color: 'caramel', length: 0.5 } })
    expect(restarted.isSaved(saved.id)).toBe(true)
    await restarted.applyLook(saved.id)
    expect(restarted.activeLookId).toBe(saved.id)

    restarted.removeLook(saved.id)
    expect(restarted.savedLooks).toEqual([])
  })
})
