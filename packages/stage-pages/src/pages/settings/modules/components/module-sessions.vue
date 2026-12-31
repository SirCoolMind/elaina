<script setup lang="ts">
import type { ModuleSession, SessionModule } from '@proj-airi/stage-ui/stores/modules/module-sessions'

import { errorMessageFrom } from '@moeru/std'
import { useModuleSessionDraftsStore } from '@proj-airi/stage-ui/stores/modules/module-session-drafts'
import { useModuleSessionsStore } from '@proj-airi/stage-ui/stores/modules/module-sessions'
import { Alert, Button, IconButton } from '@proj-airi/ui'
import { computed, onMounted, shallowRef, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import SessionEditor from './session-editor.vue'

import { sessionLabel } from '../module-session-label'
import { moduleSessionSearchKey } from '../module-session-search'

/** The saved sessions of a module. A press on a card switches to it, and New opens the editor in the same place. */
const props = withDefaults(defineProps<{
  module: SessionModule
  moduleTitle: string
  description: string
  /** Whether the module is on. While it is off, no card shows as the one in use. */
  enabled?: boolean
}>(), {
  enabled: true,
})

const emit = defineEmits<{
  /** Fires after the module runs on another session. */
  use: [session: ModuleSession]
}>()

const { t } = useI18n()
const name = useId()
const store = useModuleSessionsStore()
const drafts = useModuleSessionDraftsStore()

const error = shallowRef('')
const switching = shallowRef('')
const confirmingDelete = shallowRef('')

const draft = computed(() => drafts.drafts[props.module])
const cards = computed(() => store.sessionsOf(props.module).map(session => ({ session, ...sessionLabel(props.module, session) })))
const inUseId = computed(() => props.enabled ? store.sessionInUse(props.module)?.id : undefined)
/** What the module uses when no saved session has it, for example after the first start. */
const unsaved = computed(() => {
  const values = store.current[props.module]
  return props.enabled && values && !inUseId.value ? { values, ...sessionLabel(props.module, values) } : undefined
})

async function run(action: () => Promise<unknown>) {
  error.value = ''
  try {
    await action()
  }
  catch (cause) {
    error.value = errorMessageFrom(cause) ?? t('settings.pages.modules.sessions.switch-error')
  }
}

async function use(session: ModuleSession) {
  switching.value = session.id
  await run(async () => {
    await store.useSession(props.module, session.id)
    emit('use', session)
  })
  switching.value = ''
}

async function remove(id: string) {
  if (confirmingDelete.value !== id) {
    confirmingDelete.value = id
    return
  }
  confirmingDelete.value = ''
  await run(() => store.deleteSession(props.module, id))
}

onMounted(() => run(() => store.adoptCurrent(props.module)))
</script>

<template>
  <SessionEditor v-if="draft" :module="module" :draft="draft" />
  <section v-else :class="['flex flex-col gap-4']" :aria-label="t('settings.pages.modules.sessions.title')">
    <div :class="['flex items-start justify-between gap-4']">
      <div :class="['min-w-0']">
        <h2 :class="['text-lg font-medium text-neutral-800 dark:text-neutral-100']">
          {{ t('settings.pages.modules.sessions.title') }}
        </h2>
        <p :class="['max-w-prose text-sm text-neutral-600 dark:text-neutral-400']">
          {{ description }}
        </p>
      </div>
      <Button color="primary" variant="primary" icon="i-solar:add-circle-linear" :class="['shrink-0']" @click="drafts.open(module)">
        {{ t('settings.pages.modules.sessions.new') }}
      </Button>
    </div>

    <Alert v-if="error" tone="danger" :title="t('settings.pages.modules.sessions.switch-error')">
      <span :class="['whitespace-pre-wrap break-words']">{{ error }}</span>
    </Alert>

    <div v-if="unsaved" :class="['flex items-center gap-3 rounded-lg px-4 py-3', 'bg-primary-100/70 dark:bg-primary-900/30']">
      <span :class="[unsaved.icon, 'shrink-0 size-6 text-neutral-700 dark:text-neutral-200']" />
      <div :class="['min-w-0 flex flex-1 flex-col']">
        <span :class="['truncate text-sm font-medium text-neutral-800 dark:text-neutral-100']">{{ unsaved.title }}</span>
        <span :class="['truncate text-xs text-neutral-700 dark:text-neutral-300']">{{ t('settings.pages.modules.sessions.not-saved') }} · {{ unsaved.details }}</span>
      </div>
      <Button size="sm" @click="drafts.open(module, unsaved.values)">
        {{ t('settings.pages.modules.sessions.save-current') }}
      </Button>
    </div>
    <p v-else-if="cards.length && !inUseId" role="status" :class="['text-sm text-neutral-700 dark:text-neutral-300']">
      {{ enabled ? t('settings.pages.modules.sessions.none-in-use') : t('settings.pages.modules.sessions.off', { module: moduleTitle }) }}
    </p>

    <div v-if="!cards.length && !unsaved" :class="['rounded-lg px-4 py-6', 'bg-white dark:bg-neutral-900']">
      <p :class="['text-sm font-medium text-neutral-800 dark:text-neutral-100']">
        {{ t('settings.pages.modules.sessions.empty.title') }}
      </p>
      <p :class="['max-w-prose text-sm text-neutral-600 dark:text-neutral-400']">
        {{ t('settings.pages.modules.sessions.empty.description') }}
      </p>
    </div>

    <div v-if="cards.length" role="radiogroup" :aria-label="t('settings.pages.modules.sessions.title')" :class="['grid gap-2 sm:grid-cols-2']">
      <div
        v-for="card in cards"
        :key="card.session.id"
        :data-settings-search="moduleSessionSearchKey(module, card.session.id)"
        :class="[
          'flex items-center rounded-lg pr-2 transition-colors duration-150',
          card.session.id === inUseId
            ? 'bg-primary-100/70 dark:bg-primary-900/30'
            : 'bg-white hover:bg-neutral-50 dark:bg-neutral-900 dark:hover:bg-neutral-800',
          'has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-primary-400',
        ]"
        @mouseleave="confirmingDelete = ''"
        @keydown.esc="confirmingDelete = ''"
      >
        <label :class="['min-w-0 flex flex-1 cursor-pointer items-center gap-3 py-3 pl-4 pr-2']">
          <input
            type="radio"
            :name="name"
            :value="card.session.id"
            :checked="card.session.id === inUseId"
            :disabled="!!switching"
            :class="['sr-only']"
            @change="use(card.session)"
          >
          <span
            v-if="switching === card.session.id"
            :class="['i-svg-spinners:ring-resize shrink-0 size-5 text-primary-500 dark:text-primary-400']"
          />
          <span
            v-else
            :class="[
              'shrink-0 size-5',
              card.session.id === inUseId
                ? 'i-solar:check-circle-bold text-primary-500 dark:text-primary-400'
                : [card.icon, 'text-neutral-600 dark:text-neutral-300'],
            ]"
          />
          <span :class="['min-w-0 flex flex-col']">
            <span :title="card.title" :class="['truncate text-sm font-medium text-neutral-800 dark:text-neutral-100']">{{ card.title }}</span>
            <span :title="card.details" :class="['truncate text-xs', card.session.id === inUseId ? 'text-neutral-700 dark:text-neutral-300' : 'text-neutral-600 dark:text-neutral-400']">{{ card.details }}</span>
          </span>
        </label>
        <Button
          v-if="confirmingDelete === card.session.id"
          size="sm"
          icon="i-solar:trash-bin-minimalistic-bold"
          :class="['text-red-600! font-bold! dark:text-red-400!']"
          @blur="confirmingDelete = ''"
          @click="remove(card.session.id)"
        >
          {{ t('settings.pages.modules.sessions.delete-confirm') }}
        </Button>
        <template v-else>
          <IconButton
            icon="i-solar:pen-2-linear"
            :aria-label="t('settings.pages.modules.sessions.edit', { name: card.title })"
            :class="['size-9 rounded-md text-neutral-600 dark:text-neutral-300', 'hover:bg-neutral-200/70 dark:hover:bg-neutral-700']"
            @click="drafts.open(module, card.session)"
          />
          <IconButton
            icon="i-solar:trash-bin-minimalistic-linear"
            :aria-label="t('settings.pages.modules.sessions.delete', { name: card.title })"
            :class="['size-9 rounded-md text-neutral-600 dark:text-neutral-300', 'hover:bg-neutral-200/70 dark:hover:bg-neutral-700']"
            @click="remove(card.session.id)"
          />
        </template>
      </div>
    </div>
  </section>
</template>
