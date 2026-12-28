<script setup lang="ts">
import { useModelStore } from '@proj-airi/stage-ui-three'
import { defaultVrmHair } from '@proj-airi/stage-ui-three/hair'
import { Alert, Button, FieldInput, IconButton } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCharacterLooksStore } from '../../../../stores/character-looks'
import { useDisplayModelsStore } from '../../../../stores/display-models'
import { Container } from '../../../data-pane'

const { t } = useI18n()
const looksStore = useCharacterLooksStore()
const { looks, activeLookId } = storeToRefs(looksStore)
const { hair, hairShapes } = storeToRefs(useModelStore())
const displayModelsStore = useDisplayModelsStore()

const name = shallowRef('')
const applyFailed = shallowRef(false)
/** The set that waits for a second press before its deletion. */
const confirmingId = shallowRef<string>()
const replaces = computed(() => !!looksStore.findSavedByName(name.value))

// The list hides the sets of outfits that this device does not have.
onMounted(() => displayModelsStore.loadDisplayModelsFromIndexedDB())

async function apply(id: string) {
  confirmingId.value = undefined
  applyFailed.value = false
  try {
    applyFailed.value = !await looksStore.applyLook(id)
  }
  catch (error) {
    console.error('Failed to apply a set:', error)
    applyFailed.value = true
  }
}

function save() {
  if (!name.value.trim())
    return
  looksStore.saveLook(name.value, hair.value ?? defaultVrmHair(hairShapes.value))
  name.value = ''
}

function remove(id: string) {
  if (confirmingId.value !== id) {
    confirmingId.value = id
    return
  }
  confirmingId.value = undefined
  looksStore.removeLook(id)
}
</script>

<template>
  <Container v-if="looks.length || hairShapes.length" :title="t('settings.vrm.looks.title')" icon="i-solar:hanger-2-bold-duotone">
    <div :class="['flex flex-col gap-3 p-2']">
      <p v-if="looks.length" :class="['text-xs text-neutral-500 dark:text-neutral-400']">
        {{ t('settings.vrm.looks.description') }}
      </p>
      <Alert v-if="applyFailed" tone="danger" live="polite">
        {{ t('settings.vrm.looks.apply-failed') }}
      </Alert>

      <ul :class="['grid grid-cols-2 gap-2']">
        <li v-for="look in looks" :key="look.id" :class="['min-w-0 flex items-center gap-1']">
          <Button
            :variant="look.id === activeLookId ? 'primary' : 'secondary'"
            size="sm"
            :aria-pressed="look.id === activeLookId"
            :data-testid="`vrm-look-${look.id}`"
            :class="['min-w-0 flex-1']"
            @click="apply(look.id)"
          >
            <span :class="['truncate']">{{ look.name }}</span>
          </Button>
          <IconButton
            v-if="looksStore.isSaved(look.id)"
            :title="confirmingId === look.id ? t('settings.vrm.looks.confirm-delete', { name: look.name }) : t('settings.vrm.looks.delete', { name: look.name })"
            :aria-label="confirmingId === look.id ? t('settings.vrm.looks.confirm-delete', { name: look.name }) : t('settings.vrm.looks.delete', { name: look.name })"
            :class="[confirmingId === look.id ? 'text-red-600 dark:text-red-400' : 'text-neutral-500 dark:text-neutral-400']"
            @click="remove(look.id)"
            @blur="confirmingId = undefined"
          >
            <span aria-hidden="true" :class="[confirmingId === look.id ? 'i-solar:trash-bin-trash-bold' : 'i-solar:trash-bin-trash-linear', 'size-4']" />
          </IconButton>
        </li>
      </ul>

      <form v-if="hairShapes.length" :class="['flex flex-col gap-2']" @submit.prevent="save">
        <FieldInput
          v-model="name"
          :label="t('settings.vrm.looks.name-label')"
          :description="t('settings.vrm.looks.save-hint')"
          :placeholder="t('settings.vrm.looks.name-placeholder')"
          :required="false"
          data-testid="vrm-look-name"
        />
        <Button type="submit" size="sm" :disabled="!name.trim()" data-testid="vrm-look-save">
          {{ replaces ? t('settings.vrm.looks.replace') : t('settings.vrm.looks.save') }}
        </Button>
      </form>
    </div>
  </Container>
</template>
