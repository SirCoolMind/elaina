import type { VrmHair, VrmHairShape } from '@proj-airi/stage-ui-three/hair'

import { defineProfileSetting, modelScopedSettingKey, setProfileSettingValue, useProfileSetting } from '@proj-airi/stage-shared/storage'
import { defaultVrmHair, VRM_HAIR_COLORS, VRM_HAIR_SETTING, VRM_HAIR_SHAPES } from '@proj-airi/stage-ui-three/hair'
import { isEqual } from 'es-toolkit'
import { nanoid } from 'nanoid'
import { defineStore, storeToRefs } from 'pinia'
import { array, boolean, maxValue, minValue, number, object, parse, picklist, pipe, string } from 'valibot'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDisplayModelsStore } from './display-models'
import { useAiriCardStore } from './modules/airi-card'
import { useSettingsStageModel } from './settings/stage-model'

/** An outfit and a hair setting that the user selects together. Each outfit is a display model of its own. */
export interface CharacterLook {
  id: string
  name: string
  modelId: string
  hair: VrmHair
}

const amount = (min: number) => pipe(number(), minValue(min), maxValue(1))

const savedLooksSchema = array(object({
  id: string(),
  name: string(),
  modelId: string(),
  hair: object({
    shape: picklist(VRM_HAIR_SHAPES),
    color: picklist(VRM_HAIR_COLORS),
    length: amount(0),
    volume: amount(-1),
    bounce: amount(-1),
    shortBangs: amount(0),
    sweptBangs: amount(0),
    faceLocks: amount(0),
    looseStrands: boolean(),
    overShoulder: boolean(),
  }),
}))

const SAVED_LOOKS_SETTING_KEY = defineProfileSetting('stage', 'character-looks', { syncGroup: 'characters' })

const OFFICE = 'preset-vrm-6'
const CASUAL = 'preset-vrm-7'
const DRESSY = 'preset-vrm-8'

function hairOf(shapes: VrmHairShape[], changes: Partial<VrmHair> = {}): VrmHair {
  return { ...defaultVrmHair(shapes), ...changes }
}

/** The hair in the file of each outfit. An outfit shows it until the user chooses another one. */
const FILE_HAIR: Record<string, VrmHair | undefined> = {
  [OFFICE]: hairOf(['ponytail']),
  [CASUAL]: hairOf(['ponytail']),
  [DRESSY]: hairOf(['loose']),
}

/** The looks that come with the app. The list shows a look only when the device has its outfit. */
const BUILT_IN_LOOKS = [
  { id: 'office', nameKey: 'settings.vrm.looks.names.office', modelId: OFFICE, hair: hairOf(['ponytail']) },
  { id: 'office-bun', nameKey: 'settings.vrm.looks.names.office-bun', modelId: OFFICE, hair: hairOf(['ponytail'], { shape: 'bun', color: 'soft-black', sweptBangs: 1 }) },
  { id: 'casual', nameKey: 'settings.vrm.looks.names.casual', modelId: CASUAL, hair: hairOf(['ponytail'], { color: 'caramel', overShoulder: true }) },
  { id: 'weekend', nameKey: 'settings.vrm.looks.names.weekend', modelId: CASUAL, hair: hairOf(['ponytail'], { shape: 'bun', color: 'honey-blonde' }) },
  { id: 'evening', nameKey: 'settings.vrm.looks.names.evening', modelId: DRESSY, hair: hairOf(['loose']) },
  { id: 'party', nameKey: 'settings.vrm.looks.names.party', modelId: DRESSY, hair: hairOf(['loose'], { color: 'honey-blonde', volume: 0.5 }) },
]

export const useCharacterLooksStore = defineStore('character-looks', () => {
  const { t } = useI18n()
  const displayModelsStore = useDisplayModelsStore()
  const cardStore = useAiriCardStore()
  const { stageModelSelected } = storeToRefs(useSettingsStageModel())

  const savedLooks = useProfileSetting<CharacterLook[]>(SAVED_LOOKS_SETTING_KEY, [], {
    deserialize: raw => parse(savedLooksSchema, raw),
  })
  /** The hair setting of the selected model. This window can read it before, or without, the 3D scene. */
  const selectedHair = useProfileSetting<VrmHair | null>(() => modelScopedSettingKey(stageModelSelected.value, VRM_HAIR_SETTING), null)

  const builtInLooks = computed<CharacterLook[]>(() => BUILT_IN_LOOKS.map(({ nameKey, ...look }) => ({ ...look, name: t(nameKey) })))
  /** The sets that the user can select now. Another character has none, because a set replaces the model of the active card. */
  const looks = computed(() => {
    if (!FILE_HAIR[stageModelSelected.value])
      return []
    const modelIds = new Set(displayModelsStore.displayModels.map(model => model.id))
    return [...builtInLooks.value, ...savedLooks.value].filter(look => modelIds.has(look.modelId))
  })
  const activeLookId = computed(() => looks.value.findLast((look) => {
    if (look.modelId !== stageModelSelected.value)
      return false
    return isEqual(look.hair, selectedHair.value ?? FILE_HAIR[look.modelId])
  })?.id)

  function isSaved(id: string) {
    return savedLooks.value.some(look => look.id === id)
  }

  function findSavedByName(name: string) {
    return savedLooks.value.find(look => look.name === name.trim())
  }

  /** Changes the outfit and the hair. Returns whether the outfit is on the stage or loads now. */
  async function applyLook(id: string): Promise<boolean> {
    const look = looks.value.find(look => look.id === id)
    if (!look)
      return false

    // The hair comes first, so the outfit loads with it.
    setProfileSettingValue(modelScopedSettingKey(look.modelId, VRM_HAIR_SETTING), look.hair)
    if (look.modelId === stageModelSelected.value)
      return true
    return await cardStore.setActiveCardDefaultAvatarModel(look.modelId)
  }

  /** Saves the selected outfit with a hair setting. A saved look with the same name gets the new values. */
  function saveLook(name: string, hair: VrmHair) {
    const existing = findSavedByName(name)
    const look: CharacterLook = {
      id: existing?.id ?? nanoid(),
      name: name.trim(),
      modelId: stageModelSelected.value,
      hair: { ...hair },
    }
    savedLooks.value = existing
      ? savedLooks.value.map(item => item.id === existing.id ? look : item)
      : [...savedLooks.value, look]
  }

  function removeLook(id: string) {
    savedLooks.value = savedLooks.value.filter(look => look.id !== id)
  }

  return { looks, activeLookId, savedLooks, isSaved, findSavedByName, applyLook, saveLook, removeLook }
})
