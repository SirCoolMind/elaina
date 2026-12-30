<script setup lang="ts">
import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { PermissionsPanel } from '@proj-airi/stage-ui/components'
import { FieldCheckbox, SettingsCard } from '@proj-airi/ui'
import { onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { laptopBrowserAlwaysGet, laptopBrowserAlwaysSet, laptopScreenAlwaysGet, laptopScreenAlwaysSet } from '../../../../shared/eventa/laptop'

const { t } = useI18n()
const getScreenAlways = useElectronEventaInvoke(laptopScreenAlwaysGet)
const setScreenAlways = useElectronEventaInvoke(laptopScreenAlwaysSet)
const screenAlways = shallowRef<boolean>()
const getBrowserAlways = useElectronEventaInvoke(laptopBrowserAlwaysGet)
const setBrowserAlways = useElectronEventaInvoke(laptopBrowserAlwaysSet)
const browserAlways = shallowRef<boolean>()

onMounted(async () => {
  try {
    screenAlways.value = await getScreenAlways()
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.permissions.screen-always.load-error'))
  }
  try {
    browserAlways.value = await getBrowserAlways()
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.permissions.browser-always.load-error'))
  }
})

async function updateScreenAlways(always: boolean) {
  try {
    screenAlways.value = await setScreenAlways(always)
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.permissions.screen-always.save-error'))
  }
}

async function updateBrowserAlways(always: boolean) {
  try {
    browserAlways.value = await setBrowserAlways(always)
  }
  catch {
    toast.error(t('tamagotchi.settings.pages.system.permissions.browser-always.save-error'))
  }
}
</script>

<template>
  <div :class="['flex flex-col gap-4 pb-12']">
    <p :class="['text-sm text-neutral-600', 'md:text-base dark:text-neutral-300']">
      {{ t('settings.pages.system.permissions.description') }}
    </p>

    <SettingsCard v-if="screenAlways !== undefined">
      <FieldCheckbox
        :model-value="screenAlways"
        :label="t('tamagotchi.settings.pages.system.permissions.screen-always.title')"
        :description="t('tamagotchi.settings.pages.system.permissions.screen-always.description')"
        @update:model-value="updateScreenAlways"
      />
    </SettingsCard>

    <SettingsCard v-if="browserAlways !== undefined">
      <FieldCheckbox
        :model-value="browserAlways"
        :label="t('tamagotchi.settings.pages.system.permissions.browser-always.title')"
        :description="t('tamagotchi.settings.pages.system.permissions.browser-always.description')"
        @update:model-value="updateBrowserAlways"
      />
    </SettingsCard>

    <PermissionsPanel />
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.system.permissions.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>
