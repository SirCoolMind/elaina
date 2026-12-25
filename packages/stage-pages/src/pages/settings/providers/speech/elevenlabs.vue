<script setup lang="ts">
import type { SpeechProvider } from '@proj-airi/provider-inference'

import { SpeechPlayground, SpeechProviderSettings } from '@proj-airi/stage-ui/components'
import { useProviderValidation } from '@proj-airi/stage-ui/composables/use-provider-validation'
import { useSpeechStore } from '@proj-airi/stage-ui/stores/modules/speech'
import { useProviderConfigStore } from '@proj-airi/stage-ui/stores/providers/config'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button, FieldCheckbox, FieldRange } from '@proj-airi/ui'
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const providerId = 'elevenlabs'
const defaultModel = 'eleven_flash_v2_5'

const { t } = useI18n()
const speechStore = useSpeechStore()
const providersStore = useProviderStore()
const providerStore = useProviderConfigStore()
const { forceValid, isValid, isValidating, validationMessage } = useProviderValidation(providerId)

const apiKeyConfigured = computed(() => Boolean(providerStore.configs[providerId]?.apiKey))
const availableVoices = computed(() => speechStore.availableVoices[providerId] || [])

// The voice list needs a key that ElevenLabs accepted. The check of a new key ends after this page mounts.
watch(() => providerStore.configuredProviders[providerId], async (configured) => {
  if (configured)
    await speechStore.loadVoicesForProvider(providerId)
})

async function handleGenerateSpeech(input: string, voiceId: string) {
  const provider = await providersStore.getProviderInstance<SpeechProvider>(providerId)
  const activeModel = speechStore.activeSpeechProvider === providerId ? speechStore.activeSpeechModel : ''
  return await speechStore.speech(provider, activeModel || defaultModel, input, voiceId, { ...providerStore.getProviderConfig(providerId) })
}
</script>

<template>
  <SpeechProviderSettings :provider-id="providerId" :default-model="defaultModel">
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

    <template #voice-settings="{ voiceSettings }">
      <FieldRange
        v-model="voiceSettings.speed"
        :label="t('settings.pages.providers.provider.elevenlabs.fields.field.speed.label')"
        :description="t('settings.pages.providers.provider.elevenlabs.fields.field.speed.description')"
        :min="0.7" :max="1.2" :step="0.01"
      />
      <FieldRange
        v-model="voiceSettings.stability"
        :label="t('settings.pages.providers.provider.elevenlabs.fields.field.stability.label')"
        :description="t('settings.pages.providers.provider.elevenlabs.fields.field.stability.description')"
        :min="0" :max="1" :step="0.01"
      />
      <FieldRange
        v-model="voiceSettings.similarityBoost"
        :label="t('settings.pages.providers.provider.elevenlabs.fields.field.simularity-boost.label')"
        :description="t('settings.pages.providers.provider.elevenlabs.fields.field.simularity-boost.description')"
        :min="0" :max="1" :step="0.01"
      />
      <FieldRange
        v-model="voiceSettings.style"
        :label="t('settings.pages.providers.provider.elevenlabs.fields.field.style.label')"
        :description="t('settings.pages.providers.provider.elevenlabs.fields.field.style.description')"
        :min="0" :max="1" :step="0.01"
      />
      <FieldCheckbox
        v-model="voiceSettings.useSpeakerBoost"
        :label="t('settings.pages.providers.provider.elevenlabs.fields.field.speaker-boost.label')"
        :description="t('settings.pages.providers.provider.elevenlabs.fields.field.speaker-boost.description')"
      />
    </template>

    <template #playground>
      <SpeechPlayground
        :available-voices="availableVoices"
        :generate-speech="handleGenerateSpeech"
        :api-key-configured="apiKeyConfigured"
      />
    </template>
  </SpeechProviderSettings>
</template>

<route lang="yaml">
meta:
  layout: settings
  stageTransition:
    name: slide
</route>
