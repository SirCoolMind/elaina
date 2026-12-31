<script setup lang="ts">
import type { SpeechProvider } from '@proj-airi/provider-inference'
import type { VoiceType } from '@proj-airi/stage-ui/composables'
import type { ModuleSession } from '@proj-airi/stage-ui/stores/modules/module-sessions'

import { errorMessageFrom } from '@moeru/std'
import { useAnalytics } from '@proj-airi/stage-ui/composables'
import { useSpeechStore } from '@proj-airi/stage-ui/stores/modules/speech'
import { useProviderConfigStore } from '@proj-airi/stage-ui/stores/providers/config'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import {
  Alert,
  Button,
  FieldCheckbox,
  SettingsCard,
  Textarea,
} from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ModuleSessions from './components/module-sessions.vue'

const { t } = useI18n()
const providersStore = useProviderStore()
const providerStore = useProviderConfigStore()
const speechStore = useSpeechStore()
const {
  activeSpeechProvider,
  activeSpeechModel,
  activeSpeechVoice,
  pitch,
  ssmlEnabled,
  availableVoices,
} = storeToRefs(speechStore)

const {
  trackTtsProviderSelected,
  trackVoicePreviewPlayed,
  trackVoiceSelected,
} = useAnalytics()

const useSSML = ref(false)
const testText = ref(t('settings.pages.modules.speech.sections.section.playground.default-text'))
const ssmlText = ref('')
const isGenerating = ref(false)
const audioUrl = ref('')
const audioPlayer = ref<HTMLAudioElement | null>(null)
const errorMessage = ref('')
let previewCancellation = new AbortController()

watch(() => speechStore.enabled, (enabled) => {
  if (enabled) {
    previewCancellation = new AbortController()
  }
  else {
    previewCancellation.abort()
    stopTestAudio()
    errorMessage.value = ''
  }
}, { immediate: true, flush: 'sync' })

/**
 * Builds bounded voice analytics fields for catalog, voice pack, and manual voices.
 */
function voiceAnalyticsPayload(
  voiceId: string,
  providerId = activeSpeechProvider.value,
): {
  voice_id: string
  voice_type: VoiceType
} {
  const voiceType: VoiceType = 'custom_configured'
  const isCatalogVoice = availableVoices.value[providerId]?.some(voice => voice.id === voiceId) ?? false
  const shouldBucketVoiceId = !isCatalogVoice

  return {
    voice_id: shouldBucketVoiceId ? 'custom' : voiceId,
    voice_type: voiceType,
  }
}

function trackSession(session: ModuleSession) {
  trackTtsProviderSelected({
    tts_provider_id: providerStore.providers[session.provider]?.definitionId || session.provider,
    tts_model_id: session.model || 'unknown',
    source: 'settings',
  })
  if (session.voice) {
    trackVoiceSelected({
      tts_provider_id: session.provider,
      tts_model_id: session.model || 'unknown',
      ...voiceAnalyticsPayload(session.voice, session.provider),
      source: 'settings',
    })
  }
}

// Function to generate speech
async function generateTestSpeech() {
  if (!speechStore.enabled)
    return
  const signal = previewCancellation.signal
  if (!testText.value.trim() && !useSSML.value)
    return

  if (useSSML.value && !ssmlText.value.trim())
    return

  const provider = await providersStore.getProviderInstance<SpeechProvider>(activeSpeechProvider.value)
  if (signal.aborted)
    return
  if (!provider) {
    console.error('Failed to initialize speech provider')
    return
  }

  const providerConfig = providerStore.getProviderConfig(activeSpeechProvider.value)

  // For OpenAI Compatible providers, fall back to provider config for model and voice
  let model = activeSpeechModel.value
  let voice = activeSpeechVoice.value

  if (activeSpeechProvider.value === 'openai-compatible-audio-speech') {
    if (!model && providerConfig?.model) {
      model = providerConfig.model as string
    }
    if (!voice && providerConfig?.voice) {
      voice = {
        id: providerConfig.voice as string,
        name: providerConfig.voice as string,
        description: providerConfig.voice as string,
        previewURL: '',
        languages: [{ code: 'en', title: 'English' }],
        provider: activeSpeechProvider.value,
        gender: 'neutral',
      }
    }
  }

  if (!model) {
    console.error('No model selected')
    return
  }

  if (!voice) {
    console.error('No voice selected')
    return
  }

  const previewVoice = voice
  const previewModel = model
  const previewProvider = activeSpeechProvider.value || 'unknown'
  const previewAnalytics = voiceAnalyticsPayload(previewVoice.id, previewProvider)
  const previewStartedAt = performance.now()

  isGenerating.value = true
  errorMessage.value = ''

  try {
    // Stop any currently playing audio
    if (audioUrl.value) {
      stopTestAudio()
    }

    const speechRequest = useSSML.value
      ? {
          input: ssmlText.value,
          providerConfig,
        }
      : speechStore.resolveSpeechInput({
          text: testText.value,
          voice,
          providerConfig: {
            ...providerConfig,
            pitch: ssmlEnabled.value ? pitch.value : undefined,
          },
          forceSSML: ssmlEnabled.value,
          supportsSSML: speechStore.supportsSSML,
        })

    const audioBuffer = await speechStore.speech(provider, model, speechRequest.input, voice.id, speechRequest.providerConfig)

    signal.throwIfAborted()

    audioUrl.value = URL.createObjectURL(new Blob([audioBuffer]))
    const previewDurationMs = Math.round(performance.now() - previewStartedAt)

    // Play the audio
    setTimeout(() => {
      if (!signal.aborted && audioPlayer.value) {
        void audioPlayer.value.play()
          .then(() => {
            trackVoicePreviewPlayed({
              tts_provider_id: previewProvider,
              tts_model_id: previewModel,
              ...previewAnalytics,
              source: 'manual_preview',
              is_official: false,
              duration_ms: previewDurationMs,
            })
          })
          .catch(() => {})
      }
    }, 100)
  }
  catch (error) {
    if (signal.aborted)
      return
    console.error('Error generating speech:', error)
    errorMessage.value = errorMessageFrom(error) || 'An unknown error occurred'
  }
  finally {
    isGenerating.value = false
  }
}

// Function to stop audio playback
function stopTestAudio() {
  if (audioPlayer.value) {
    audioPlayer.value.pause()
    audioPlayer.value.currentTime = 0
  }

  // Clean up the object URL to prevent memory leaks
  if (audioUrl.value) {
    URL.revokeObjectURL(audioUrl.value)
    audioUrl.value = ''
  }
}

// Clean up when component is unmounted
onUnmounted(() => {
  previewCancellation.abort()
  stopTestAudio()
})
</script>

<template>
  <div :class="['flex flex-col gap-6']">
    <SettingsCard>
      <FieldCheckbox v-model="speechStore.enabled" :label="t('settings.pages.modules.speech.title')" />
      <ModuleSessions
        module="speech"
        :module-title="t('settings.pages.modules.speech.title')"
        :description="t('settings.pages.modules.sessions.descriptions.speech')"
        :enabled="speechStore.enabled"
        @use="trackSession"
      />
    </SettingsCard>

    <SettingsCard>
      <h2 :class="['text-lg font-medium text-neutral-800 dark:text-neutral-100']">
        {{ t('settings.pages.providers.provider.elevenlabs.playground.title') }}
      </h2>
      <Textarea
        v-if="!useSSML"
        v-model="testText"
        :class="['h-24 w-full']"
        :placeholder="t('settings.pages.providers.provider.elevenlabs.playground.fields.field.input.placeholder')"
      />
      <Textarea
        v-else
        v-model="ssmlText"
        :class="['h-48 w-full font-mono']"
        :placeholder="t('settings.pages.modules.speech.sections.section.voice-settings.input-ssml.placeholder')"
      />
      <FieldCheckbox
        v-model="useSSML"
        :label="t('settings.pages.modules.speech.sections.section.voice-settings.use-ssml.label')"
        :description="t('settings.pages.modules.speech.sections.section.voice-settings.use-ssml.description')"
      />

      <Alert v-if="errorMessage" tone="danger">
        <span :class="['whitespace-pre-wrap break-words']">{{ errorMessage }}</span>
      </Alert>

      <div :class="['flex flex-wrap gap-2']">
        <Button
          icon="i-solar:play-circle-bold-duotone"
          :disabled="!speechStore.enabled || !activeSpeechVoice || !(useSSML ? ssmlText : testText).trim()"
          :loading="isGenerating"
          @click="generateTestSpeech"
        >
          {{ isGenerating ? t('settings.pages.providers.provider.elevenlabs.playground.buttons.button.test-voice.generating') : t('settings.pages.providers.provider.elevenlabs.playground.buttons.button.test-voice.label') }}
        </Button>
        <Button v-if="audioUrl" icon="i-solar:stop-circle-bold-duotone" @click="stopTestAudio">
          {{ t('settings.pages.modules.speech.sections.section.playground.buttons.stop.label') }}
        </Button>
      </div>
      <audio v-if="audioUrl" ref="audioPlayer" :src="audioUrl" controls :class="['w-full']" />
    </SettingsCard>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.speech.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>
