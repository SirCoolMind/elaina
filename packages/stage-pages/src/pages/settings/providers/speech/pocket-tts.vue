<script setup lang="ts">
import type { SpeechProvider } from '@proj-airi/provider-inference'

import { SpeechPlayground, SpeechProviderSettings } from '@proj-airi/stage-ui/components'
import { useSpeechStore } from '@proj-airi/stage-ui/stores/modules/speech'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

const providerId = 'pocket-tts'
const model = 'english'
const speechStore = useSpeechStore()
const providerStore = useProviderStore()
const { t } = useI18n()

const availableVoices = computed(() => speechStore.availableVoices[providerId])

async function handleGenerateSpeech(input: string, voiceId: string) {
  const provider = await providerStore.getProviderInstance<SpeechProvider>(providerId)
  return await speechStore.speech(provider, model, input, voiceId)
}

onMounted(() => speechStore.loadVoicesForProvider(providerId))
</script>

<template>
  <SpeechProviderSettings :provider-id="providerId" :default-model="model" hide-api-key>
    <template #playground>
      <SpeechPlayground
        :available-voices="availableVoices ?? []"
        :generate-speech="handleGenerateSpeech"
        :api-key-configured="true"
        :default-text="t('settings.pages.providers.provider.pocket-tts.playground.default-text')"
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
