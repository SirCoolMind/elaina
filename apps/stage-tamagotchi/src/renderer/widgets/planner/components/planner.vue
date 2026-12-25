<script setup lang="ts">
import type { PlannerChange, PlannerItem } from '../../../../shared/eventa/laptop'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { Button, IconButton, Input } from '@proj-airi/ui'
import { format, isToday, isTomorrow } from 'date-fns'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { plannerApply, plannerChanged, plannerGet } from '../../../../shared/eventa/laptop'

const { t } = useI18n()
const context = useElectronEventaContext()
const getItems = useElectronEventaInvoke(plannerGet)
const applyChange = useElectronEventaInvoke(plannerApply)

const items = shallowRef<PlannerItem[]>()
const draft = ref('')
const problem = ref('')
let stopListening: (() => void) | undefined

const groups = computed(() => {
  const all = items.value ?? []
  const open = all.filter(item => !item.done)
  return [
    { key: 'reminders', items: open.filter(item => item.kind === 'reminder').sort((first, second) => (first.dueAt ?? 0) - (second.dueAt ?? 0)) },
    { key: 'tasks', items: open.filter(item => item.kind === 'task') },
    { key: 'notes', items: open.filter(item => item.kind === 'note') },
    { key: 'done', items: all.filter(item => item.done).toReversed().slice(0, 5) },
  ].filter(group => group.items.length)
})

function timeOf(item: PlannerItem) {
  if (item.kind !== 'reminder')
    return ''
  if (item.dueAt === null)
    return t('tamagotchi.stage.planner.came')
  let day = format(item.dueAt, 'EEE d MMM')
  if (isToday(item.dueAt))
    day = t('tamagotchi.stage.planner.today')
  else if (isTomorrow(item.dueAt))
    day = t('tamagotchi.stage.planner.tomorrow')
  const repeat = item.repeat === 'none' ? '' : ` · ${t(`tamagotchi.stage.planner.repeat.${item.repeat}`)}`
  return `${day} ${format(item.dueAt, 'HH:mm')}${repeat}`
}

async function change(input: Partial<PlannerChange> & Pick<PlannerChange, 'action'>) {
  try {
    problem.value = ''
    items.value = await applyChange({ id: null, kind: null, text: null, inMinutes: null, at: null, repeat: null, ...input })
    return true
  }
  catch (error) {
    problem.value = errorMessageFrom(error) ?? t('tamagotchi.stage.planner.failed')
    return false
  }
}

async function addTask() {
  const text = draft.value.trim()
  if (text && await change({ action: 'add', kind: 'task', text }))
    draft.value = ''
}

onMounted(async () => {
  stopListening = context.value.on(plannerChanged, ({ body }) => {
    items.value = body
  })
  try {
    items.value = await getItems()
  }
  catch (error) {
    problem.value = errorMessageFrom(error) ?? t('tamagotchi.stage.planner.failed')
  }
})
onBeforeUnmount(() => stopListening?.())
</script>

<template>
  <div
    :class="[
      'h-full w-full flex flex-col gap-3 overflow-hidden rounded-2xl p-4 pt-6 font-sans',
      'bg-neutral-50/95 text-neutral-800 dark:bg-neutral-900/95 dark:text-neutral-100',
    ]"
  >
    <h1 :class="['m-0 pr-20 text-base font-medium']">
      {{ t('tamagotchi.stage.planner.title') }}
    </h1>
    <form :class="['flex items-center gap-2']" @submit.prevent="addTask">
      <Input v-model="draft" :placeholder="t('tamagotchi.stage.planner.placeholder')" :aria-label="t('tamagotchi.stage.planner.placeholder')" :class="['min-w-0 flex-1']" />
      <Button type="submit" size="sm" :disabled="!draft.trim()" :label="t('tamagotchi.stage.planner.add')" />
    </form>
    <p v-if="problem" role="alert" :class="['m-0 text-xs text-red-600 dark:text-red-400']">
      {{ problem }}
    </p>
    <div :class="['min-h-0 flex-1 overflow-y-auto']">
      <p v-if="items && !groups.length" :class="['m-0 py-6 text-center text-sm text-neutral-500 dark:text-neutral-400']">
        {{ t('tamagotchi.stage.planner.empty') }}
      </p>
      <section v-for="group in groups" :key="group.key" :class="['mb-3']">
        <h2 :class="['m-0 mb-1 text-xs font-medium text-neutral-500 dark:text-neutral-400']">
          {{ t(`tamagotchi.stage.planner.groups.${group.key}`) }}
        </h2>
        <ul :class="['m-0 flex flex-col list-none gap-1 p-0']">
          <li
            v-for="item in group.items"
            :key="item.id"
            :class="['flex items-start gap-2 rounded-lg px-2 py-1.5', 'bg-neutral-100/70 dark:bg-neutral-800/60']"
          >
            <IconButton
              v-if="item.kind !== 'note'"
              :icon="item.done ? 'i-mingcute:check-circle-fill' : 'i-mingcute:round-line'"
              :aria-label="t(item.done ? 'tamagotchi.stage.planner.reopen' : 'tamagotchi.stage.planner.complete', { text: item.text })"
              :class="['mt-0.5 shrink-0', item.done ? 'text-primary-500' : 'text-neutral-400']"
              @click="change({ action: item.done ? 'reopen' : 'complete', id: item.id })"
            />
            <div :class="['min-w-0 flex-1']">
              <div :class="['break-words text-sm', item.done && 'line-through opacity-60']">
                {{ item.text }}
              </div>
              <div v-if="timeOf(item) && !item.done" :class="['text-xs text-neutral-500 dark:text-neutral-400']">
                {{ timeOf(item) }}
              </div>
            </div>
            <IconButton
              icon="i-mingcute:close-line"
              :aria-label="t('tamagotchi.stage.planner.delete', { text: item.text })"
              :class="['mt-0.5 shrink-0 text-neutral-400']"
              @click="change({ action: 'delete', id: item.id })"
            />
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
