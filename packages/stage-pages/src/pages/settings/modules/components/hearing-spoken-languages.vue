<script setup lang="ts">
import { parseSpokenLanguages, spokenLanguageName } from '@proj-airi/provider-inference'
import { FieldInput } from '@proj-airi/ui'
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

/** The languages and the example sentence that a transcription request gives to the server. */
const props = defineProps<{
  /** Codes of the languages that the user speaks. */
  languages: string[]
  prompt: string
}>()

const emit = defineEmits<{
  /** Fires when the user leaves a field, so an unfinished word does not change the provider. */
  save: [settings: { languages: string[], prompt: string }]
}>()

const { t } = useI18n()

const languagesText = shallowRef('')
const promptText = shallowRef('')
const parsed = computed(() => parseSpokenLanguages(languagesText.value))

watch(() => props.languages, languages => languagesText.value = languages.map(spokenLanguageName).join(', '), { immediate: true })
watch(() => props.prompt, prompt => promptText.value = prompt, { immediate: true })

function save() {
  // An unknown word stays in the field, so the user can correct it.
  if (parsed.value.unknown.length > 0)
    return
  emit('save', { languages: parsed.value.languages, prompt: promptText.value.trim() })
}
</script>

<template>
  <div :class="['flex flex-col gap-4']" data-testid="hearing-spoken-languages" @change="save">
    <div>
      <h2 :class="['text-lg text-neutral-500 md:text-2xl dark:text-neutral-500']">
        {{ t('settings.pages.modules.hearing.sections.section.spoken-languages.title') }}
      </h2>
      <div :class="['text-neutral-400 dark:text-neutral-400']">
        {{ t('settings.pages.modules.hearing.sections.section.spoken-languages.description') }}
      </div>
    </div>
    <FieldInput
      v-model="languagesText"
      :label="t('settings.pages.modules.hearing.sections.section.spoken-languages.languages.label')"
      :description="t('settings.pages.modules.hearing.sections.section.spoken-languages.languages.description')"
      :placeholder="t('settings.pages.modules.hearing.sections.section.spoken-languages.languages.placeholder')"
      :required="false"
    />
    <div v-if="parsed.unknown.length > 0" role="alert" :class="['flex items-center gap-1.5 text-xs text-amber-500 dark:text-amber-400']">
      <div :class="['i-solar:warning-circle-line-duotone shrink-0']" />
      {{ t('settings.pages.modules.hearing.sections.section.spoken-languages.languages.unknown', { names: parsed.unknown.join(', ') }) }}
    </div>
    <FieldInput
      v-model="promptText"
      :label="t('settings.pages.modules.hearing.sections.section.spoken-languages.example.label')"
      :description="t('settings.pages.modules.hearing.sections.section.spoken-languages.example.description')"
      :placeholder="t('settings.pages.modules.hearing.sections.section.spoken-languages.example.placeholder')"
      :required="false"
    />
  </div>
</template>
