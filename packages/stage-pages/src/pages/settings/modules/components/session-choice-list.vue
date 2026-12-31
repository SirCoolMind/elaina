<script setup lang="ts">
import { IconButton } from '@proj-airi/ui'
import { computed, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

/** One searchable list for the models and for the voices of the session editor. It scrolls inside its own height, so the page stays short. */
const props = defineProps<{
  /** The accessible name of the list. */
  label: string
  items: { id: string, title: string, description?: string, previewUrl?: string }[]
  searchPlaceholder: string
  /** Offers the search text as a value that the list does not have. */
  allowCustom?: boolean
}>()

const { t } = useI18n()
const name = useId()
const selected = defineModel<string>({ required: true })
const query = shallowRef('')
const list = useTemplateRef<HTMLElement>('list')

/** A short list needs no search. A custom value always needs the field. */
const searchable = computed(() => props.allowCustom || props.items.length > 6)

const shown = computed(() => {
  const text = query.value.trim().toLowerCase()
  // A saved value that the provider does not list stays visible, so the choice is never hidden.
  const all = selected.value && !props.items.some(item => item.id === selected.value)
    ? [{ id: selected.value, title: selected.value }, ...props.items]
    : props.items
  return text
    ? all.filter(item => [item.title, item.id, item.description].some(part => part?.toLowerCase().includes(text)))
    : all
})

const custom = computed(() => {
  const text = query.value.trim()
  return props.allowCustom && text && !props.items.some(item => item.id === text) ? text : ''
})

function useCustom() {
  selected.value = custom.value
  query.value = ''
}

let audio: HTMLAudioElement | undefined
const playing = shallowRef('')

function togglePreview(item: { id: string, previewUrl?: string }) {
  audio?.pause()
  if (playing.value === item.id || !item.previewUrl) {
    playing.value = ''
    return
  }
  const stop = () => {
    if (playing.value === item.id)
      playing.value = ''
  }
  audio = new Audio(item.previewUrl)
  audio.addEventListener('ended', stop)
  playing.value = item.id
  audio.play().catch(stop)
}

onMounted(() => {
  const container = list.value
  const row = container?.querySelector<HTMLInputElement>('input:checked')?.closest('label')
  if (container && row)
    container.scrollTop = row.offsetTop - container.clientHeight / 2
})
onBeforeUnmount(() => audio?.pause())
</script>

<template>
  <div :class="['flex flex-col gap-2']">
    <label
      v-if="searchable"
      :class="[
        'flex items-center gap-2 rounded-lg px-3 h-9',
        'bg-white dark:bg-neutral-900',
        'text-neutral-500 dark:text-neutral-400',
        'focus-within:ring-2 focus-within:ring-primary-400',
      ]"
    >
      <span :class="['i-solar:magnifer-linear shrink-0 size-4']" />
      <input
        v-model="query"
        type="search"
        :aria-label="searchPlaceholder"
        :placeholder="searchPlaceholder"
        :class="[
          'min-w-0 flex-1 bg-transparent text-sm outline-none',
          'text-neutral-900 dark:text-neutral-100',
          'placeholder:text-neutral-500 dark:placeholder:text-neutral-400',
        ]"
        @keydown.enter.prevent="custom && shown.length === 0 && useCustom()"
        @keydown.esc="query = ''"
      >
    </label>

    <div
      ref="list"
      role="radiogroup"
      :aria-label="label"
      :class="['relative flex flex-col max-h-72 overflow-y-auto rounded-lg p-1', 'bg-white dark:bg-neutral-900']"
    >
      <div
        v-for="item in shown"
        :key="item.id"
        :class="[
          'flex items-center gap-1 rounded-md pr-1 transition-colors duration-150',
          selected === item.id
            ? 'bg-primary-100/70 dark:bg-primary-900/30'
            : 'hover:bg-neutral-100 dark:hover:bg-neutral-800',
          'has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-primary-400 has-[input:focus-visible]:ring-inset',
        ]"
      >
        <label :class="['min-w-0 flex flex-1 cursor-pointer items-center gap-3 px-3 py-2']">
          <input v-model="selected" type="radio" :name="name" :value="item.id" :class="['sr-only']">
          <span :class="['min-w-0 flex flex-1 flex-col']">
            <span :class="['truncate text-sm text-neutral-800 dark:text-neutral-100', selected === item.id && 'font-medium']">{{ item.title }}</span>
            <span v-if="item.description" :title="item.description" :class="['truncate text-xs text-neutral-600 dark:text-neutral-400']">{{ item.description }}</span>
          </span>
          <span v-if="selected === item.id" :class="['i-solar:check-circle-bold shrink-0 size-5 text-primary-500 dark:text-primary-400']" />
        </label>
        <IconButton
          v-if="item.previewUrl"
          type="button"
          :icon="playing === item.id ? 'i-solar:stop-circle-bold' : 'i-solar:play-circle-linear'"
          :aria-label="playing === item.id ? t('settings.pages.modules.sessions.editor.stop', { name: item.title }) : t('settings.pages.modules.sessions.editor.play', { name: item.title })"
          :class="['size-8 rounded-md text-neutral-600 dark:text-neutral-300', 'hover:bg-neutral-200 dark:hover:bg-neutral-700']"
          @click="togglePreview(item)"
        />
      </div>
      <button
        v-if="custom"
        type="button"
        :class="['flex items-center gap-2 rounded-md px-3 py-2 text-left text-sm', 'text-neutral-800 dark:text-neutral-100', 'hover:bg-neutral-100 dark:hover:bg-neutral-800']"
        @click="useCustom"
      >
        <span :class="['i-solar:add-circle-linear shrink-0 size-4']" />
        <span :class="['truncate']">{{ t('settings.pages.modules.sessions.editor.use-custom', { value: custom }) }}</span>
      </button>
      <p v-else-if="shown.length === 0" :class="['px-3 py-2 text-sm text-neutral-600 dark:text-neutral-400']">
        {{ t('settings.pages.modules.sessions.editor.no-match') }}
      </p>
    </div>
  </div>
</template>
