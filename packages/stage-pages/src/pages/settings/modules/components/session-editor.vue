<script setup lang="ts">
import type { ChatReasoningChoice } from '@proj-airi/provider-inference'
import type { ModuleSessionDraft } from '@proj-airi/stage-ui/stores/modules/module-session-drafts'
import type { SessionModule } from '@proj-airi/stage-ui/stores/modules/module-sessions'
import type { VoiceInfo } from '@proj-airi/stage-ui/stores/providers/provider'

import { errorMessageFrom } from '@moeru/std'
import { translateMetadata } from '@proj-airi/i18n'
import { useConsciousnessStore } from '@proj-airi/stage-ui/stores/modules/consciousness'
import { CONFIDENCE_THRESHOLD_DISABLED, detectsSpokenLanguage } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useModuleSessionDraftsStore } from '@proj-airi/stage-ui/stores/modules/module-session-drafts'
import { useModuleSessionsStore } from '@proj-airi/stage-ui/stores/modules/module-sessions'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button, FieldCheckbox, FieldInput, FieldRange, FieldSelect, Skeleton } from '@proj-airi/ui'
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import HearingSpokenLanguages from './hearing-spoken-languages.vue'
import SessionChoiceList from './session-choice-list.vue'
import SessionConnection from './session-connection.vue'

import { sessionProviders } from '../module-session-label'

const props = defineProps<{
  module: SessionModule
  draft: ModuleSessionDraft
}>()

const { t } = useI18n()
const providersStore = useProviderStore()
const consciousnessStore = useConsciousnessStore()
const sessions = useModuleSessionsStore()
const drafts = useModuleSessionDraftsStore()

const connection = useTemplateRef<InstanceType<typeof SessionConnection>>('connection')
const pickingProvider = shallowRef(!props.draft.provider)
const saving = shallowRef(false)
const saveError = shallowRef('')

const providers = computed(() => sessionProviders(props.module))
const provider = computed(() => providers.value.find(({ id }) => id === props.draft.provider))
const values = computed(() => props.draft.values[props.draft.provider])
const inUse = computed(() => !!props.draft.id && sessions.sessionInUse(props.module)?.id === props.draft.id)

function pickProvider(id: string) {
  drafts.selectProvider(props.module, id)
  pickingProvider.value = false
}

const status = computed(() => connection.value?.status ?? 'loading')
const settled = computed(() => status.value === 'connected' || status.value === 'failed')

const models = computed(() => providersStore.getModelsForProvider(props.draft.provider).map(model => ({
  id: model.id,
  title: model.name || model.id,
  description: model.description && translateMetadata(t, model.description),
})))

/** The first choice of a new session. A saved choice stays. */
watch([settled, () => props.draft.provider], () => {
  if (!settled.value || !values.value || values.value.model)
    return
  const configured = provider.value?.defaultConfig.model
  // Only a model of the catalog can be the first choice, except when the server does not answer now.
  const offered = [providersStore.getDefaultModelForProvider(props.draft.provider), configured]
    .find((id): id is string => typeof id === 'string' && !!id && (!models.value.length || models.value.some(model => model.id === id)))
  if (offered)
    values.value.model = offered
  else if (models.value.length === 1 || (props.module === 'transcription' && models.value.length))
    values.value.model = models.value[0].id
})

const voices = shallowRef<VoiceInfo[]>([])
const voicesStatus = shallowRef<'loading' | 'ready' | 'failed'>('loading')

async function loadVoices() {
  const { provider: id, model } = values.value ?? {}
  if (props.module !== 'speech' || !id || !settled.value)
    return
  voicesStatus.value = 'loading'
  const isCurrent = () => values.value?.provider === id && values.value.model === model
  try {
    const listed = await providersStore.listProviderVoices(id, model || undefined) ?? []
    if (!isCurrent())
      return
    voices.value = listed.filter(voice => !model || !voice.compatibleModels || voice.compatibleModels.includes(model))
    voicesStatus.value = 'ready'
  }
  catch {
    if (isCurrent()) {
      voices.value = []
      voicesStatus.value = 'failed'
    }
  }
}
watch([settled, () => props.draft.provider, () => values.value?.model], loadVoices)

const voiceItems = computed(() => voices.value.map((voice) => {
  const cost = voice.costMultiplier && voice.costMultiplier !== 1
    ? t('settings.pages.modules.speech.sections.section.provider-voice-selection.cost_multiplier', { multiplier: voice.costMultiplier })
    : undefined
  return {
    id: voice.id,
    title: voice.name || voice.id,
    description: [voice.description && translateMetadata(t, voice.description), cost].filter(Boolean).join(' · '),
    previewUrl: voice.previewURL,
  }
}))

/** The levels that have a name of their own. Another level that a provider lists shows as it is. */
function reasoningLabel(choice: ChatReasoningChoice) {
  switch (choice) {
    case 'disabled': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.disabled')
    case 'enabled': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.enabled')
    case 'minimal': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.minimal')
    case 'low': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.low')
    case 'medium': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.medium')
    case 'high': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.high')
    case 'xhigh': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.xhigh')
    case 'max': return t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.max')
    default: return choice
  }
}

const reasoning = computed(() => consciousnessStore.reasoningOf(props.draft.provider, values.value?.model ?? ''))
const reasoningOptions = computed(() => [
  {
    label: reasoning.value.default
      ? t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.default-with-level', { level: reasoningLabel(reasoning.value.default) })
      : t('settings.pages.modules.consciousness.sections.section.model-options.thinking.options.default'),
    value: 'default',
  },
  ...reasoning.value.choices.map(choice => ({ label: reasoningLabel(choice), value: choice as string })),
])
/** A choice that the model does not have shows as the one that its requests carry. */
const shownReasoning = computed(() => {
  const chosen = values.value?.reasoning
  return reasoningOptions.value.some(option => option.value === chosen) ? chosen : reasoning.value.requested ?? 'default'
})

const usesConfidence = computed(() => props.module === 'transcription' && !providersStore.getTranscriptionFeatures(props.draft.provider).supportsStreamInput)
const usesLanguages = computed(() => props.module === 'transcription' && detectsSpokenLanguage(props.draft.provider))
const hasOptions = computed(() => props.module === 'consciousness' || props.module === 'speech' || usesConfidence.value || props.draft.provider === 'vision-ollama')

const canSave = computed(() => !!values.value?.model.trim() && (props.module !== 'speech' || !!values.value.voice?.trim()))

async function save(use: boolean) {
  if (!values.value || !canSave.value || saving.value)
    return
  saving.value = true
  saveError.value = ''
  try {
    await connection.value?.commit()
    const id = await sessions.saveSession(props.module, {
      ...values.value,
      // A synchronized action sends its arguments to another window, and a reactive list cannot go there.
      languages: values.value.languages && [...values.value.languages],
      model: values.value.model.trim(),
      reasoning: props.module === 'consciousness' ? shownReasoning.value : undefined,
      voiceName: voices.value.find(voice => voice.id === values.value.voice)?.name,
      id: props.draft.id,
      name: props.draft.name,
    })
    if (use)
      await sessions.useSession(props.module, id)
    drafts.close(props.module)
  }
  catch (error) {
    saveError.value = errorMessageFrom(error) ?? ''
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <section :class="['flex flex-col gap-6']" :aria-label="draft.id ? t('settings.pages.modules.sessions.editor.edit-title') : t('settings.pages.modules.sessions.editor.new-title')">
    <h2 :class="['text-lg font-medium text-neutral-800 dark:text-neutral-100']">
      {{ draft.id ? t('settings.pages.modules.sessions.editor.edit-title') : t('settings.pages.modules.sessions.editor.new-title') }}
    </h2>

    <div :class="['flex flex-col gap-3']">
      <h3 :class="['text-sm font-medium text-neutral-800 dark:text-neutral-100']">
        {{ t('settings.pages.modules.sessions.editor.provider') }}
      </h3>
      <div v-if="pickingProvider || !provider" :class="['grid gap-2 sm:grid-cols-2']">
        <button
          v-for="option in providers"
          :key="option.id"
          type="button"
          :class="[
            'flex items-center gap-3 rounded-lg px-3 py-2.5 text-left outline-none',
            'transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-primary-400',
            option.id === draft.provider ? 'bg-primary-100/70 dark:bg-primary-900/30' : 'bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800',
          ]"
          @click="pickProvider(option.id)"
        >
          <span :class="[option.icon, 'shrink-0 size-5 text-neutral-700 dark:text-neutral-200']" />
          <span :class="['min-w-0 flex flex-col']">
            <span :class="['truncate text-sm font-medium text-neutral-800 dark:text-neutral-100']">{{ option.localizedName }}</span>
            <span :title="option.localizedDescription" :class="['truncate text-xs text-neutral-600 dark:text-neutral-400']">{{ option.localizedDescription }}</span>
          </span>
        </button>
      </div>
      <div v-else :class="['flex items-center gap-3 rounded-lg px-3 py-2', 'bg-white dark:bg-neutral-900']">
        <span :class="[provider.icon, 'shrink-0 size-5 text-neutral-700 dark:text-neutral-200']" />
        <span :class="['min-w-0 flex-1 truncate text-sm font-medium text-neutral-800 dark:text-neutral-100']">{{ provider.localizedName }}</span>
        <Button size="sm" type="button" @click="pickingProvider = true">
          {{ t('settings.pages.modules.sessions.editor.change-provider') }}
        </Button>
      </div>
      <SessionConnection v-if="provider && !pickingProvider" ref="connection" :key="provider.id" :provider="provider" />
    </div>

    <template v-if="provider && values && !pickingProvider">
      <div :class="['flex flex-col gap-3']">
        <h3 :class="['text-sm font-medium text-neutral-800 dark:text-neutral-100']">
          {{ t('settings.pages.modules.consciousness.sections.section.provider-model-selection.title') }}
        </h3>
        <Skeleton v-if="!models.length && (status === 'loading' || status === 'checking')" :class="['h-24 w-full rounded-lg']" />
        <SessionChoiceList
          v-else-if="models.length"
          :key="provider.id"
          v-model="values.model"
          :label="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.title')"
          :items="models"
          :search-placeholder="t('settings.pages.modules.sessions.editor.model-search')"
          allow-custom
        />
        <template v-else>
          <p v-if="providersStore.modelLoadError[provider.id]" :class="['text-xs text-neutral-600 dark:text-neutral-400']">
            {{ t('settings.pages.modules.sessions.editor.model-error') }}
          </p>
          <FieldInput v-model="values.model" :placeholder="t('settings.pages.modules.sessions.editor.model-placeholder')" />
        </template>
      </div>

      <div v-if="module === 'speech'" :class="['flex flex-col gap-3']">
        <h3 :class="['text-sm font-medium text-neutral-800 dark:text-neutral-100']">
          {{ t('settings.pages.modules.sessions.editor.voice') }}
        </h3>
        <Skeleton v-if="voicesStatus === 'loading' && status !== 'idle'" :class="['h-24 w-full rounded-lg']" />
        <SessionChoiceList
          v-else-if="voiceItems.length"
          :key="provider.id"
          :model-value="values.voice ?? ''"
          :label="t('settings.pages.modules.sessions.editor.voice')"
          :items="voiceItems"
          :search-placeholder="t('settings.pages.modules.sessions.editor.voice-search')"
          @update:model-value="voice => values.voice = voice"
        />
        <template v-else>
          <p v-if="voicesStatus === 'failed'" :class="['text-xs text-neutral-600 dark:text-neutral-400']">
            {{ t('settings.pages.modules.sessions.editor.voice-error') }}
          </p>
          <FieldInput v-model="values.voice" :placeholder="t('settings.pages.modules.sessions.editor.voice-placeholder')" />
        </template>
      </div>

      <HearingSpokenLanguages
        v-if="usesLanguages"
        :languages="values.languages ?? []"
        :prompt="values.prompt ?? ''"
        @save="settings => Object.assign(values, settings)"
      />

      <div v-if="hasOptions" :class="['flex flex-col gap-4']">
        <h3 :class="['text-sm font-medium text-neutral-800 dark:text-neutral-100']">
          {{ t('settings.pages.modules.sessions.editor.options') }}
        </h3>
        <template v-if="module === 'consciousness'">
          <FieldSelect
            v-if="reasoning.choices.length"
            :model-value="shownReasoning"
            :label="t('settings.pages.modules.consciousness.sections.section.model-options.thinking.label')"
            :description="t('settings.pages.modules.consciousness.sections.section.model-options.thinking.description')"
            :options="reasoningOptions"
            @update:model-value="choice => values.reasoning = choice"
          />
          <FieldCheckbox
            :model-value="values.temperature !== undefined"
            :label="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.temperature_enabled')"
            :description="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.sampling_override_description')"
            @update:model-value="enabled => values.temperature = enabled ? 0.7 : undefined"
          />
          <FieldRange
            v-if="values.temperature !== undefined"
            v-model="values.temperature"
            :label="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.temperature_label')"
            :description="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.temperature_description')"
            :min="0" :max="2" :step="0.1"
            :format-value="value => value.toFixed(1)"
          />
          <FieldCheckbox
            :model-value="values.topP !== undefined"
            :label="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.top_p_enabled')"
            :description="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.sampling_override_description')"
            @update:model-value="enabled => values.topP = enabled ? 1 : undefined"
          />
          <FieldRange
            v-if="values.topP !== undefined"
            v-model="values.topP"
            :label="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.top_p_label')"
            :description="t('settings.pages.modules.consciousness.sections.section.provider-model-selection.top_p_description')"
            :min="0" :max="1" :step="0.1"
            :format-value="value => value.toFixed(1)"
          />
        </template>
        <template v-else-if="module === 'speech'">
          <FieldRange
            :model-value="values.pitch ?? 0"
            :label="t('settings.pages.providers.provider.common.fields.field.pitch.label')"
            :description="t('settings.pages.modules.speech.sections.section.voice-settings.pitch-description')"
            :min="-100" :max="100" :step="1"
            :format-value="value => `${value}%`"
            @update:model-value="pitch => values.pitch = pitch"
          />
          <FieldCheckbox
            :model-value="values.ssml ?? false"
            :label="t('settings.pages.modules.speech.sections.section.voice-settings.ssml.label')"
            :description="t('settings.pages.modules.speech.sections.section.voice-settings.ssml.description')"
            @update:model-value="ssml => values.ssml = ssml"
          />
        </template>
        <FieldRange
          v-else-if="usesConfidence"
          :model-value="values.confidenceThreshold ?? CONFIDENCE_THRESHOLD_DISABLED"
          :label="t('settings.pages.modules.hearing.sections.section.confidence-threshold.title')"
          :description="t('settings.pages.modules.hearing.sections.section.confidence-threshold.description')"
          :min="CONFIDENCE_THRESHOLD_DISABLED" :max="0" :step="0.1"
          :format-value="value => value <= CONFIDENCE_THRESHOLD_DISABLED ? t('settings.pages.modules.hearing.sections.section.confidence-threshold.disabled') : value.toFixed(1)"
          @update:model-value="threshold => values.confidenceThreshold = threshold"
        />
        <FieldCheckbox
          v-else
          :model-value="values.thinking ?? false"
          :label="t('settings.pages.modules.vision.ollama.thinking.label')"
          :description="t('settings.pages.modules.vision.ollama.thinking.description')"
          @update:model-value="thinking => values.thinking = thinking"
        />
      </div>

      <FieldInput
        :model-value="draft.name"
        :label="t('settings.pages.modules.sessions.editor.name')"
        :description="t('settings.pages.modules.sessions.editor.name-description')"
        @update:model-value="name => drafts.rename(module, name ?? '')"
      />
    </template>

    <Alert v-if="saveError" tone="danger" :title="t('settings.pages.modules.sessions.editor.save-error')">
      <span :class="['whitespace-pre-wrap break-words']">{{ saveError }}</span>
    </Alert>

    <div :class="['flex flex-wrap items-center gap-2']">
      <template v-if="provider && !pickingProvider">
        <Button v-if="!inUse" color="primary" variant="primary" :disabled="!canSave" :loading="saving" @click="save(true)">
          {{ t('settings.pages.modules.sessions.editor.save-and-use') }}
        </Button>
        <Button :color="inUse ? 'primary' : 'neutral'" :variant="inUse ? 'primary' : 'secondary'" :disabled="!canSave || saving" @click="save(false)">
          {{ t('settings.pages.modules.sessions.editor.save') }}
        </Button>
      </template>
      <Button :disabled="saving" @click="drafts.close(module)">
        {{ t('settings.pages.modules.sessions.editor.cancel') }}
      </Button>
    </div>
  </section>
</template>
