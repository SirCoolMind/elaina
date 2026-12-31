<script setup lang="ts">
import { ProviderAdvancedSettings } from '@proj-airi/stage-ui/components'
import { useVisionActivityStore, useVisionProcessingStore, useVisionStore } from '@proj-airi/stage-ui/stores/modules/vision'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { FieldCheckbox, FieldRange, SettingsCard } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ModuleSessions from './components/module-sessions.vue'

const providersStore = useProviderStore()
const visionStore = useVisionStore()
const visionProcessingStore = useVisionProcessingStore()
const visionActivityStore = useVisionActivityStore()
const { useForChat, useForToolImages } = storeToRefs(visionStore)
const { captureIntervalMs } = storeToRefs(visionProcessingStore)
const {
  captureCount,
  contextUpdateCount,
  lastCaptureAt,
  lastContextUpdateAt,
  inferenceCount,
  failedInferenceCount,
  lastInference,
} = storeToRefs(visionActivityStore)

const { t, locale } = useI18n()

const formattedLastCapture = computed(() => formatRelativeTime(lastCaptureAt.value))
const formattedLastContextUpdate = computed(() => formatRelativeTime(lastContextUpdateAt.value))
const formattedLastInferenceDuration = computed(() => lastInference.value
  ? new Intl.NumberFormat(locale.value, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' }).format(lastInference.value.durationMs)
  : '')
const formattedLastInference = computed(() => formatRelativeTime(lastInference.value?.at ?? null))
const lastInferenceProviderName = computed(() => {
  const providerId = lastInference.value?.provider
  return providersStore.allVisionProvidersMetadata.find(metadata => metadata.id === providerId)?.localizedName ?? providerId
})

function formatRelativeTime(timestamp: number | null) {
  if (!timestamp)
    return t('settings.pages.modules.vision.stats.never')

  const formatter = new Intl.RelativeTimeFormat(locale.value, { numeric: 'auto' })
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (diffSeconds < 60)
    return formatter.format(-diffSeconds, 'second')
  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60)
    return formatter.format(-diffMinutes, 'minute')
  return formatter.format(-Math.floor(diffMinutes / 60), 'hour')
}
</script>

<template>
  <div :class="['flex', 'flex-col', 'gap-6']">
    <SettingsCard>
      <FieldCheckbox v-model="visionStore.enabled" :label="t('settings.pages.modules.vision.title')" />
      <FieldCheckbox
        v-model="useForChat"
        :label="t('stage.chat.images.use-vision')"
        :description="t('stage.chat.images.use-vision-description')"
      />
      <FieldCheckbox
        v-model="useForToolImages"
        :label="t('settings.pages.modules.vision.tool-images.label')"
        :description="t('settings.pages.modules.vision.tool-images.description')"
      />
    </SettingsCard>

    <SettingsCard>
      <ModuleSessions
        module="vision"
        :module-title="t('settings.pages.modules.vision.title')"
        :description="t('settings.pages.modules.sessions.descriptions.vision')"
        :enabled="visionStore.enabled"
      />
    </SettingsCard>

    <SettingsCard>
      <div :class="['flex', 'flex-col', 'gap-4']">
        <div>
          <h2 :class="['text-lg font-medium text-neutral-800 dark:text-neutral-100']">
            {{ t('settings.pages.modules.vision.capture.title') }}
          </h2>
          <div :class="['text-sm text-neutral-600 dark:text-neutral-400']">
            {{ t('settings.pages.modules.vision.capture.description') }}
          </div>
        </div>

        <FieldRange
          v-model="captureIntervalMs"
          :label="t('settings.pages.modules.vision.capture.interval.label')"
          :description="t('settings.pages.modules.vision.capture.interval.description')"
          :min="500"
          :max="15000"
          :step="250"
          :format-value="value => `${(value / 1000).toFixed(2)}s`"
        />

        <ProviderAdvancedSettings :title="t('settings.pages.modules.vision.stats.title')">
          <div :class="['grid', 'gap-4', 'md:grid-cols-3']">
            <div :class="['rounded-lg p-3', 'bg-white dark:bg-neutral-900']">
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.captures') }}
              </div>
              <div :class="['text-sm', 'font-medium', 'text-neutral-600', 'dark:text-neutral-200']">
                {{ captureCount }}
              </div>
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.last-update', { time: formattedLastCapture }) }}
              </div>
            </div>

            <div :class="['rounded-lg p-3', 'bg-white dark:bg-neutral-900']">
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.context-updates') }}
              </div>
              <div :class="['text-sm', 'font-medium', 'text-neutral-600', 'dark:text-neutral-200']">
                {{ contextUpdateCount }}
              </div>
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.last-update', { time: formattedLastContextUpdate }) }}
              </div>
            </div>

            <div :class="['rounded-lg p-3', 'bg-white dark:bg-neutral-900']">
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.inferences') }}
              </div>
              <div :class="['text-sm', 'font-medium', 'text-neutral-600', 'dark:text-neutral-200']">
                {{ inferenceCount }}
              </div>
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.inferences-description') }}
              </div>
            </div>

            <div :class="['rounded-lg p-3', 'bg-white dark:bg-neutral-900']">
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.failed-inferences') }}
              </div>
              <div :class="['text-sm', 'font-medium', ...(failedInferenceCount > 0 ? ['text-red-500'] : ['text-neutral-600', 'dark:text-neutral-200'])]">
                {{ failedInferenceCount }}
              </div>
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.since-start') }}
              </div>
            </div>

            <div :class="['rounded-lg p-3', 'bg-white dark:bg-neutral-900']">
              <div :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ t('settings.pages.modules.vision.stats.last-inference') }}
              </div>
              <div :class="['text-sm', 'font-medium', 'text-neutral-600', 'dark:text-neutral-200']">
                {{ formattedLastInference }}
              </div>
              <div v-if="lastInference" :class="['text-xs', 'text-neutral-600', 'dark:text-neutral-400']">
                {{ lastInferenceProviderName }} / {{ lastInference.model }} · {{ formattedLastInferenceDuration }}
              </div>
              <div
                v-if="lastInference?.error"
                :class="['mt-1', 'flex', 'items-start', 'gap-1', 'text-xs', 'text-red-500']"
              >
                <div :class="['mt-0.5', 'shrink-0', 'i-solar:danger-triangle-bold-duotone']" />
                <span :class="['max-h-40', 'overflow-y-auto', 'whitespace-pre-wrap']">
                  <span :class="['font-medium']">{{ t('settings.pages.modules.vision.stats.error') }}</span>
                  {{ lastInference.error }}
                </span>
              </div>
              <div
                v-else-if="lastInference"
                :class="['mt-1', 'max-h-40', 'overflow-y-auto', 'whitespace-pre-wrap', 'text-xs', 'text-neutral-500']"
              >
                {{ lastInference.text }}
              </div>
            </div>
          </div>
        </ProviderAdvancedSettings>
      </div>
    </SettingsCard>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: settings.pages.modules.vision.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>
