<script setup lang="ts">
import type { VoicePluginHandle } from '@proj-airi/core-agent'

import { errorMessageFrom } from '@moeru/std'
import { encodeWav } from '@proj-airi/audio/encoding'
import { LevelMeter, MicrophonePicker, ProviderAdvancedSettings, ThresholdMeter, TimeSeriesChart } from '@proj-airi/stage-ui/components'
import { useHearingPlaygroundSegments } from '@proj-airi/stage-ui/composables'
import { useVoiceController } from '@proj-airi/stage-ui/composables/audio/voice-controller'
import { hearingProviderViewContextKey } from '@proj-airi/stage-ui/libs'
import { createVoiceActivityPlugin } from '@proj-airi/stage-ui/libs/voice/voice-activity-plugin'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useProviderConfigStore } from '@proj-airi/stage-ui/stores/providers/config'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { useSettingsAudioDevice } from '@proj-airi/stage-ui/stores/settings'
import { SileroVad } from '@proj-airi/stage-ui/workers/vad/silero-vad'
import { Alert, Button, FieldCheckbox, FieldRange, SettingsCard } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, defineAsyncComponent, onUnmounted, provide, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HearingPlaygroundTranscripts from '../components/hearing-playground-transcripts.vue'
import ModuleSessions from '../components/module-sessions.vue'

const { t } = useI18n()

const hearingStore = useHearingStore()
const { activeTranscriptionProvider, activeTranscriptionModel, verboseJsonNotSupported } = storeToRefs(hearingStore)
/** Empty while Hearing is off. */
const selectedProvider = computed(() => hearingStore.enabled ? activeTranscriptionProvider.value : '')
const providersStore = useProviderStore()
const providerStore = useProviderConfigStore()

const settingsAudioDeviceStore = useSettingsAudioDevice()
const { audioInputOptions, permission, selectedAudioInput } = storeToRefs(settingsAudioDeviceStore)
const error = shallowRef('')
const isMonitoring = shallowRef(false)
const activeProviderConfig = computed(() => {
  if (!activeTranscriptionProvider.value)
    return undefined
  return providerStore.providers[activeTranscriptionProvider.value]?.config
})
const activeProviderHearingView = computed(() => {
  const loadView = providersStore.findProviderDefinition(activeTranscriptionProvider.value)?.views?.hearing
  return loadView ? defineAsyncComponent(loadView) : undefined
})

const {
  current: currentTranscription,
  segments: playgroundSegments,
  replaceStreamingText,
  finishStreaming,
  startRecording,
  finishRecording,
  finishError,
  clear: clearPlaygroundSegments,
} = useHearingPlaygroundSegments()

const useVADThreshold = shallowRef(0.6) // 0.1 - 0.9
const useVolumeThreshold = shallowRef(10) // 1 - 80
const useVADMinSilenceDurationMs = shallowRef(800)
const useVADModel = shallowRef(true) // Toggle between VAD and volume-based detection
function formatVADThreshold(value: number) {
  return value.toFixed(2)
}

const isSpeechProb = shallowRef(0)
const isSpeechHistory = shallowRef<number[]>([])
const volumeLevel = shallowRef(0)
const loadedVAD = shallowRef(false)
const loadingVAD = shallowRef(false)
const vadModelError = shallowRef('')
/** A WAV preview per input, encoded from a copy of the PCM that the provider receives. */
const recordings = new Map<string, Promise<ReturnType<typeof startRecording> | undefined>>()
let listening: VoicePluginHandle | undefined
let monitoringStartup: AbortController | undefined
const { controller, state: inputState, snapshot, error: transcriptionPipelineError } = useVoiceController({
  transcriber: ({ inputId: id }) => {
    const transcriber = hearingStore.createTranscriber()
    return { transcribe: (request) => {
      const [audio, preview] = request.audio.tee()
      recordings.set(id, encodeWav(preview, { sampleRate: 16000, channels: 1 }, request.signal).then(startRecording, () => undefined))
      return transcriber.transcribe({ ...request, audio })
    } }
  },
  submit: async (submission) => {
    const recording = await recordings.get(submission.submissionId)
    if (recording)
      finishRecording(recording, submission.text)
    else
      finishStreaming(submission.text)
    recordings.delete(submission.submissionId)
    error.value = ''
    return { status: 'drafted', draftId: submission.submissionId }
  },
})
controller.onInput((attempt) => {
  void attempt.done.then(async (outcome) => {
    const recording = await recordings.get(attempt.id)
    if (outcome.status === 'failed')
      finishError(recording, errorMessageFrom(outcome.error) ?? 'Transcription failed')
    recordings.delete(attempt.id)
  })
})
watch(snapshot, value => replaceStreamingText(value?.corrected.text ?? ''))
const isSpeech = computed(() => inputState.value?.phase === 'capturing')
const isSpeechVolume = isSpeech

async function setupAudioMonitoring() {
  if (!hearingStore.enabled)
    return
  const stopped = stopAudioMonitoring()
  const startup = new AbortController()
  monitoringStartup = startup
  isMonitoring.value = true
  try {
    await stopped
    if (startup.signal.aborted)
      return
    // Surface a denied or missing microphone before the detector starts. The plugin then subscribes by itself.
    if (!await settingsAudioDeviceStore.askPermission())
      throw new Error(settingsAudioDeviceStore.error || 'Microphone access was denied')
    if (startup.signal.aborted)
      return
    const model = useVADModel.value ? new SileroVad() : undefined
    loadingVAD.value = !!model
    loadedVAD.value = false
    const policy = createVoiceActivityPlugin({
      target: () => ({ sessionId: 'hearing-preview', interruptTurns: [] }),
      get threshold() { return model ? useVADThreshold.value : 0.5 },
      get silenceMs() { return useVADMinSilenceDurationMs.value },
      detect: async (window, signal) => {
        let square = 0
        for (const sample of window.channels[0])
          square += sample * sample
        volumeLevel.value = Math.min(100, Math.sqrt(square / window.channels[0].length) * 300)
        const score = model ? await model.score(window, signal) : Number(volumeLevel.value > useVolumeThreshold.value)
        signal.throwIfAborted()
        loadingVAD.value = false
        loadedVAD.value = !!model
        isSpeechProb.value = score
        isSpeechHistory.value = [...isSpeechHistory.value.slice(-49), score]
        return score
      },
    })
    listening = controller.use({ ...policy, setup(scope) {
      policy.setup(scope)
      scope.onDispose(() => model?.close())
      return undefined
    } }, { grants: ['input-control', 'cancel-input'], onError: (event) => {
      vadModelError.value = errorMessageFrom(event.error) ?? 'Speech detection failed'
      error.value = vadModelError.value
    } })
    error.value = ''
  }
  catch (cause) {
    if (startup.signal.aborted)
      return
    error.value = errorMessageFrom(cause) ?? t('settings.pages.modules.hearing.sections.section.playground.transcription-failed')
    await stopAudioMonitoring()
  }
}

async function stopAudioMonitoring() {
  monitoringStartup?.abort('Monitoring replaced or stopped')
  monitoringStartup = undefined
  isMonitoring.value = false
  const previous = listening
  listening = undefined
  controller.activeInput?.cancel('Hearing preview stopped')
  await previous?.dispose()
}

// Monitoring toggle
async function toggleMonitoring() {
  if (!isMonitoring.value) {
    await setupAudioMonitoring()
  }
  else {
    isMonitoring.value = false
    try {
      await stopAudioMonitoring()
    }
    catch (cause) {
      error.value = errorMessageFrom(cause) ?? t('settings.pages.modules.hearing.sections.section.playground.transcription-failed')
    }
  }
}

// Speaking indicator with enhanced VAD visualization
const speakingIndicatorClass = computed(() => {
  if (!useVADModel.value || !loadedVAD.value) {
    // Volume-based: simple green/white
    return isSpeechVolume.value
      ? 'bg-green-500 shadow-lg shadow-green-500/50'
      : 'bg-white dark:bg-neutral-900 border-2 border-neutral-300 dark:border-neutral-600'
  }

  // VAD-based: color intensity based on probability
  const prob = isSpeechProb.value
  const threshold = useVADThreshold.value

  if (prob > threshold) {
    // Speaking: green (could add intensity in future)
    return `bg-green-500 shadow-lg shadow-green-500/50`
  }
  else if (prob > threshold * 0.5) {
    // Close to threshold: yellow
    return 'bg-yellow-500 shadow-lg shadow-yellow-500/30'
  }
  else {
    // Low probability: neutral
    return 'bg-white dark:bg-neutral-900 border-2 border-neutral-300 dark:border-neutral-600'
  }
})

async function updateActiveProviderConfig(patch: Record<string, unknown>) {
  const providerId = activeTranscriptionProvider.value
  if (!providerId)
    throw new Error('No transcription Provider is active.')

  const shouldRestartMonitoring = isMonitoring.value

  try {
    await providersStore.initializeProvider(providerId)
    const provider = providerStore.getProvider(providerId)
    if (!provider)
      throw new Error('The transcription Provider configuration is unavailable.')

    const update = providerStore.updateProviderConfig(
      providerId,
      { ...provider.config, ...patch },
      'configured',
    )

    if (shouldRestartMonitoring) {
      isMonitoring.value = false
      await stopAudioMonitoring()
    }

    await update
    await providersStore.disposeProviderInstance(providerId)
    clearPlaygroundSegments()

    // The selected Provider can change while a remote configuration save is pending.
    // Only restart the monitoring session for the Provider that requested the save.
    if (shouldRestartMonitoring && activeTranscriptionProvider.value === providerId)
      await setupAudioMonitoring()
  }
  catch (cause) {
    error.value = errorMessageFrom(cause) ?? t('settings.pages.providers.catalog.edit.config.save-error')
    throw cause
  }
}

provide(hearingProviderViewContextKey, {
  providerConfig: activeProviderConfig,
  updateProviderConfig: updateActiveProviderConfig,
})

watch([selectedAudioInput, useVADModel], async () => {
  if (!isMonitoring.value)
    return

  await setupAudioMonitoring()
})

watch([selectedProvider, activeTranscriptionModel], async ([provider], _previous, onCleanup) => {
  let cancelled = false
  onCleanup(() => cancelled = true)
  const shouldRestartMonitoring = isMonitoring.value

  if (shouldRestartMonitoring) {
    isMonitoring.value = false
    await stopAudioMonitoring()
  }

  clearPlaygroundSegments()
  error.value = ''
  vadModelError.value = ''

  if (provider && shouldRestartMonitoring && !cancelled)
    await setupAudioMonitoring()
})

// Opening this page does not request microphone permission. Monitoring requests it when the user starts it.
onUnmounted(() => {
  void stopAudioMonitoring().catch(cause => console.warn('[Hearing Module] Failed to stop playground monitoring:', cause))
})
</script>

<template>
  <div :class="['flex flex-col gap-6']">
    <SettingsCard>
      <FieldCheckbox v-model="hearingStore.enabled" :label="t('settings.pages.modules.hearing.title')" />
      <ModuleSessions
        module="transcription"
        :module-title="t('settings.pages.modules.hearing.title')"
        :description="t('settings.pages.modules.sessions.descriptions.transcription')"
        :enabled="hearingStore.enabled"
      />
      <component
        :is="activeProviderHearingView"
        v-if="hearingStore.enabled && activeProviderHearingView"
      />
      <div v-if="verboseJsonNotSupported" :class="['flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400']">
        <div :class="['i-solar:warning-circle-line-duotone shrink-0']" />
        {{ t('settings.pages.modules.hearing.sections.section.confidence-threshold.verbose-json-unsupported') }}
      </div>
    </SettingsCard>

    <SettingsCard>
      <div>
        <h2 :class="['text-lg font-medium text-neutral-800 dark:text-neutral-100']">
          {{ t('settings.pages.modules.hearing.sections.section.playground.title') }}
        </h2>
        <p :class="['text-sm text-neutral-600 dark:text-neutral-400']">
          {{ t('settings.pages.modules.hearing.sections.section.playground.description') }}
        </p>
      </div>

      <MicrophonePicker
        v-model="selectedAudioInput"
        :label="t('settings.pages.modules.hearing.sections.section.input-device.label')"
        :description="t('settings.pages.modules.hearing.sections.section.input-device.playground-description')"
        :options="audioInputOptions"
        :placeholder="t('settings.pages.modules.hearing.sections.section.input-device.placeholder')"
        :permission="permission"
        :request-access="settingsAudioDeviceStore.askPermission"
      />

      <Alert
        v-if="hearingStore.enabled && (error || transcriptionPipelineError)"
        tone="danger"
        :title="t('settings.pages.modules.hearing.sections.section.playground.error-title')"
      >
        <span :class="['whitespace-pre-wrap break-words']">{{ error || transcriptionPipelineError }}</span>
      </Alert>

      <!-- Browsers list device IDs only after permission, so starting with no selection uses the default device and asks for permission. -->
      <Button
        :class="['self-start']"
        :icon="isMonitoring ? 'i-solar:stop-circle-bold-duotone' : 'i-solar:microphone-3-bold-duotone'"
        data-testid="hearing-playground-monitor-toggle"
        :disabled="!selectedProvider"
        @click="toggleMonitoring"
      >
        {{ isMonitoring
          ? t('settings.pages.modules.hearing.sections.section.playground.stop')
          : t('settings.pages.modules.hearing.sections.section.playground.start') }}
      </Button>

      <HearingPlaygroundTranscripts
        :current="currentTranscription"
        :is-monitoring="isMonitoring"
        :segments="playgroundSegments"
      />

      <LevelMeter :level="volumeLevel" :label="t('settings.pages.modules.hearing.sections.section.playground.input-level')" />

      <ProviderAdvancedSettings :title="t('settings.pages.modules.hearing.sections.section.playground.detection.title')">
        <div :class="['flex flex-col gap-4']">
          <!-- VAD Probability Meter (when VAD model is active) -->
          <ThresholdMeter
            v-if="useVADModel && loadedVAD"
            :value="isSpeechProb"
            :threshold="useVADThreshold"
            :label="t('settings.pages.modules.hearing.sections.section.playground.speech-probability')"
            :below-label="t('settings.pages.modules.hearing.sections.section.playground.silence')"
            :above-label="t('settings.pages.modules.hearing.sections.section.playground.speech')"
            :threshold-label="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.label')"
          />

          <!-- Threshold Controls -->
          <div v-if="useVADModel && loadedVAD" :class="['space-y-3']">
            <FieldRange
              v-model="useVADThreshold"
              :label="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.label')"
              :description="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.description')"
              :min="0.1"
              :max="0.9"
              :step="0.05"
              :format-value="formatVADThreshold"
            />

            <FieldRange
              v-model="useVADMinSilenceDurationMs"
              :label="t('settings.pages.modules.hearing.sections.section.playground.end-pause.label')"
              :description="t('settings.pages.modules.hearing.sections.section.playground.end-pause.description')"
              :min="200"
              :max="1500"
              :step="50"
              :format-value="value => `${value} ms`"
            />
          </div>

          <div v-else :class="['space-y-3']">
            <FieldRange
              v-model="useVolumeThreshold"
              :label="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.label')"
              :description="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.description')"
              :min="1"
              :max="80"
              :step="1"
              :format-value="value => `${value}%`"
            />
          </div>

          <!-- Speaking Indicator -->
          <div :class="['flex items-center gap-3']">
            <div :class="['h-4 w-4 rounded-full transition-all duration-200', speakingIndicatorClass]" />
            <span :class="['text-sm font-medium']">
              {{ isSpeech ? t('settings.pages.modules.hearing.sections.section.playground.speaking') : t('settings.pages.modules.hearing.sections.section.playground.silence') }}
            </span>
            <span :class="['ml-auto text-xs text-neutral-500']">
              {{ useVADModel && loadedVAD ? t('settings.pages.modules.hearing.sections.section.playground.detection.model') : t('settings.pages.modules.hearing.sections.section.playground.detection.volume') }}
            </span>
          </div>

          <!-- VAD Method Selection -->
          <div>
            <FieldCheckbox
              v-model="useVADModel"
              :label="t('settings.pages.modules.hearing.sections.section.playground.detection.use-model.label')"
              :description="t('settings.pages.modules.hearing.sections.section.playground.detection.use-model.description')"
            />

            <!-- VAD Model Status -->
            <div v-if="useVADModel" :class="['mt-3 space-y-2']">
              <div v-if="loadingVAD" :class="['flex items-center gap-2 text-primary-600 dark:text-primary-400']">
                <div :class="['i-solar:spinner-line-duotone animate-spin text-sm']" />
                <span :class="['text-sm']">{{ t('settings.pages.modules.hearing.sections.section.playground.detection.loading') }}</span>
              </div>

              <Alert
                v-else-if="vadModelError"
                tone="danger"
                :title="t('settings.pages.modules.hearing.sections.section.playground.vad-error-title')"
              >
                <pre :class="['whitespace-pre-wrap break-all']">{{ String(vadModelError) }}</pre>
              </Alert>

              <div v-else-if="loadedVAD" :class="['flex items-center gap-2 text-green-600 dark:text-green-400']">
                <div :class="['i-solar:check-circle-bold-duotone text-sm']" />
                <span :class="['text-sm']">{{ t('settings.pages.modules.hearing.sections.section.playground.detection.ready') }}</span>
                <span :class="['ml-auto text-xs text-neutral-500']">
                  {{ t('settings.pages.modules.hearing.sections.section.playground.detection.probability', { value: `${(isSpeechProb * 100).toFixed(1)}%` }) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Voice Activity Visualization (when VAD model is active) -->
          <TimeSeriesChart
            v-if="useVADModel && loadedVAD"
            :history="isSpeechHistory"
            :current-value="isSpeechProb"
            :threshold="useVADThreshold"
            :is-active="isSpeech"
            :title="t('settings.pages.modules.hearing.sections.section.playground.activity.title')"
            :subtitle="t('settings.pages.modules.hearing.sections.section.playground.activity.subtitle')"
            :active-label="t('settings.pages.modules.hearing.sections.section.playground.activity.speaking')"
            :active-legend-label="t('settings.pages.modules.hearing.sections.section.playground.activity.voice-detected')"
            :inactive-legend-label="t('settings.pages.modules.hearing.sections.section.playground.silence')"
            :threshold-label="t('settings.pages.modules.hearing.sections.section.playground.detection-threshold.label')"
            :format-threshold="formatVADThreshold"
          />
        </div>
      </ProviderAdvancedSettings>
    </SettingsCard>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.hearing.transcriber.title
  subtitleKey: settings.pages.modules.hearing.title
  icon: i-solar:soundwave-bold-duotone
  stageTransition:
    name: slide
</route>
