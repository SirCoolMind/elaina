<script setup lang="ts">
import type { TranscriptionProvider } from '@proj-airi/provider-inference'

import { TranscriptionPlayground, TranscriptionProviderSettings } from '@proj-airi/stage-ui/components'
import { useProviderValidation } from '@proj-airi/stage-ui/composables/use-provider-validation'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useProviderConfigStore } from '@proj-airi/stage-ui/stores/providers/config'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button } from '@proj-airi/ui'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const providerId = 'elevenlabs-transcription'
const defaultModel = 'scribe_v3'

const { t } = useI18n()
const hearingStore = useHearingStore()
const providersStore = useProviderStore()
const providerStore = useProviderConfigStore()
const { forceValid, isValid, isValidating, validationMessage } = useProviderValidation(providerId)

const apiKeyConfigured = computed(() => Boolean(providerStore.configs[providerId]?.apiKey))

async function handleGenerateTranscription(file: File) {
  const provider = await providersStore.getProviderInstance<TranscriptionProvider>(providerId)
  const activeModel = hearingStore.activeTranscriptionProvider === providerId ? hearingStore.activeTranscriptionModel : ''
  return await hearingStore.transcription(providerId, provider, activeModel || defaultModel, file, 'json')
}
</script>

<template>
  <TranscriptionProviderSettings :provider-id="providerId" :default-model="defaultModel">
    <template #basic-settings>
      <Alert v-if="isValidating > 0" tone="info" loading :title="t('settings.dialogs.onboarding.validationRunning')" />
      <Alert v-else-if="!isValid && validationMessage" tone="danger" :title="t('settings.dialogs.onboarding.validationFailed')">
        <div :class="['whitespace-pre-wrap break-all']">
          {{ validationMessage }}
        </div>
        <template #actions>
          <Button size="sm" color="red" @click="forceValid">
            {{ t('settings.pages.providers.common.continueAnyway') }}
          </Button>
        </template>
      </Alert>
      <Alert v-else-if="isValid" tone="success" :title="t('settings.dialogs.onboarding.validationSuccess')" />
    </template>

    <template #playground>
      <TranscriptionPlayground
        :generate-transcription="handleGenerateTranscription"
        :api-key-configured="apiKeyConfigured"
      />
    </template>
  </TranscriptionProviderSettings>
</template>

<route lang="yaml">
meta:
  layout: settings
  stageTransition:
    name: slide
</route>
