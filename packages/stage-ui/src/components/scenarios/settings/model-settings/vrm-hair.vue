<script setup lang="ts">
import type { VrmHair } from '@proj-airi/stage-ui-three/hair'

import { useModelStore } from '@proj-airi/stage-ui-three'
import { defaultVrmHair } from '@proj-airi/stage-ui-three/hair'
import { Button, FieldCheckbox, FieldRange, SelectTab } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { Container } from '../../../data-pane'

const { t } = useI18n()
const { hair: savedHair, hairShapes } = storeToRefs(useModelStore())
const hair = computed(() => savedHair.value ?? defaultVrmHair(hairShapes.value))

function hairField<K extends keyof VrmHair>(key: K) {
  return computed<VrmHair[K]>({
    get: () => hair.value[key],
    set: (value) => {
      savedHair.value = { ...hair.value, [key]: value }
    },
  })
}

const shape = hairField('shape')
const color = hairField('color')
const length = hairField('length')
const volume = hairField('volume')
const bounce = hairField('bounce')
const shortBangs = hairField('shortBangs')
const sweptBangs = hairField('sweptBangs')
const faceLocks = hairField('faceLocks')
const looseStrands = hairField('looseStrands')
const overShoulder = hairField('overShoulder')

const shapeOptions = computed(() => [
  { value: 'ponytail' as const, label: t('settings.vrm.hair.shapes.ponytail') },
  { value: 'bun' as const, label: t('settings.vrm.hair.shapes.bun') },
  { value: 'loose' as const, label: t('settings.vrm.hair.shapes.loose') },
].filter(option => hairShapes.value.includes(option.value)))

/** The swatch is the middle tone of the hair on the model. */
const colorOptions = computed(() => [
  { value: 'brunette', swatch: '#6b4128', label: t('settings.vrm.hair.colors.brunette') },
  { value: 'dark-brown', swatch: '#43291b', label: t('settings.vrm.hair.colors.dark-brown') },
  { value: 'black-brown', swatch: '#33221b', label: t('settings.vrm.hair.colors.black-brown') },
  { value: 'soft-black', swatch: '#27201f', label: t('settings.vrm.hair.colors.soft-black') },
  { value: 'caramel', swatch: '#a86d34', label: t('settings.vrm.hair.colors.caramel') },
  { value: 'honey-blonde', swatch: '#c79a5c', label: t('settings.vrm.hair.colors.honey-blonde') },
])
const colorLabel = computed(() => colorOptions.value.find(option => option.value === color.value)?.label)

const percent = (value: number) => `${Math.round(value * 100)}%`
</script>

<template>
  <Container :title="t('settings.vrm.hair.title')" icon="i-solar:magic-stick-3-bold-duotone">
    <div :class="['flex flex-col gap-4 p-2']">
      <div :class="['flex flex-col gap-2']">
        <div :class="['text-sm font-medium']">
          {{ t('settings.vrm.hair.shape') }}
        </div>
        <SelectTab v-model="shape" :options="shapeOptions" size="sm" tab-space="compact" data-testid="vrm-hair-shape" />
      </div>

      <div :class="['flex flex-col gap-2']">
        <div :class="['flex items-center justify-between gap-2 text-sm']">
          <span :class="['font-medium']">{{ t('settings.vrm.hair.color') }}</span>
          <span :class="['text-xs text-neutral-500 dark:text-neutral-400']">{{ colorLabel }}</span>
        </div>
        <RadioGroupRoot v-model="color" :aria-label="t('settings.vrm.hair.color')" :class="['flex flex-wrap gap-2']">
          <RadioGroupItem
            v-for="option in colorOptions"
            :key="option.value"
            :value="option.value"
            :aria-label="option.label"
            :title="option.label"
            :data-testid="`vrm-hair-color-${option.value}`"
            :style="{ backgroundColor: option.swatch }"
            :class="[
              'size-8 flex items-center justify-center rounded-full text-white',
              'outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary-400 focus-visible:outline-solid',
            ]"
          >
            <span v-if="option.value === color" aria-hidden="true" :class="['i-solar:check-circle-bold size-5']" />
          </RadioGroupItem>
        </RadioGroupRoot>
      </div>

      <FieldRange v-if="shape !== 'bun'" v-model="length" :label="t('settings.vrm.hair.length')" :format-value="percent" />
      <FieldRange v-model="volume" :min="-1" :label="t('settings.vrm.hair.volume')" :format-value="percent" />
      <FieldRange v-model="bounce" :min="-1" :label="t('settings.vrm.hair.bounce')" :format-value="percent" />
      <FieldRange v-model="shortBangs" :label="t('settings.vrm.hair.short-bangs')" :format-value="percent" />
      <FieldRange v-model="sweptBangs" :label="t('settings.vrm.hair.swept-bangs')" :format-value="percent" />
      <FieldRange v-model="faceLocks" :label="t('settings.vrm.hair.face-locks')" :format-value="percent" />
      <FieldCheckbox v-model="looseStrands" :label="t('settings.vrm.hair.loose-strands')" />
      <FieldCheckbox v-if="shape === 'ponytail'" v-model="overShoulder" :label="t('settings.vrm.hair.over-shoulder')" />

      <Button variant="secondary" size="sm" :disabled="!savedHair" @click="savedHair = null">
        {{ t('settings.vrm.hair.reset') }}
      </Button>
    </div>
  </Container>
</template>
