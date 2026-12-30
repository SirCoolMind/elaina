<script setup lang="ts">
import type { TranscriptionProvider } from '@proj-airi/provider-inference'

import { TranscriptionPlayground, TranscriptionProviderSettings } from '@proj-airi/stage-ui/components'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'

const providerId = 'global-stt'
const defaultModel = 'tinyasr'

const hearingStore = useHearingStore()
const providersStore = useProviderStore()

async function handleGenerateTranscription(file: File) {
  const provider = await providersStore.getProviderInstance<TranscriptionProvider>(providerId)
  const activeModel = hearingStore.activeTranscriptionProvider === providerId ? hearingStore.activeTranscriptionModel : ''
  return await hearingStore.transcription(providerId, provider, activeModel || defaultModel, file, 'json')
}
</script>

<template>
  <TranscriptionProviderSettings :provider-id="providerId" :default-model="defaultModel" hide-api-key>
    <template #playground>
      <TranscriptionPlayground :generate-transcription="handleGenerateTranscription" api-key-configured />
    </template>
  </TranscriptionProviderSettings>
</template>

<route lang="yaml">
meta:
  layout: settings
  stageTransition:
    name: slide
</route>
