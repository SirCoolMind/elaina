<script setup lang="ts">
import type { ModuleSession } from '@proj-airi/stage-ui/stores/modules/module-sessions'

import { useAnalytics } from '@proj-airi/stage-ui/composables'
import { useConsciousnessStore } from '@proj-airi/stage-ui/stores/modules/consciousness'
import { SettingsCard } from '@proj-airi/ui'
import { useI18n } from 'vue-i18n'

import ModuleSessions from './components/module-sessions.vue'

const consciousnessStore = useConsciousnessStore()
const { t } = useI18n()
const { trackModelSwitched } = useAnalytics()

let previousModel = consciousnessStore.activeModel

function trackSession(session: ModuleSession) {
  if (previousModel !== session.model)
    trackModelSwitched(previousModel || 'none', session.model)
  previousModel = session.model
}
</script>

<template>
  <SettingsCard>
    <ModuleSessions
      module="consciousness"
      :module-title="t('settings.pages.modules.consciousness.title')"
      :description="t('settings.pages.modules.sessions.descriptions.consciousness')"
      @use="trackSession"
    />
  </SettingsCard>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.consciousness.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>
