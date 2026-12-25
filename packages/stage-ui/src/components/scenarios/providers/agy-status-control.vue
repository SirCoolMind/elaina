<script setup lang="ts">
import { Button } from '@proj-airi/ui'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAgyStatus } from '../../../composables/use-agy-status'

/** Shows whether the Antigravity CLI is signed in, and lets the user sign in and check again. */
const props = defineProps<{
  /** For a title bar: shows the buttons only while the CLI cannot answer. */
  compact?: boolean
}>()

const { t } = useI18n()
const { checking, connection, openLogin, refresh } = useAgyStatus()

const tones = {
  'checking': { surface: 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-300', dot: 'bg-neutral-400' },
  'signed-in': { surface: 'bg-green-500/10 text-green-700 dark:text-green-200', dot: 'bg-green-500' },
  'sign-in-needed': { surface: 'bg-amber-500/12 text-amber-700 dark:text-amber-200', dot: 'bg-amber-500' },
  'not-installed': { surface: 'bg-red-500/10 text-red-700 dark:text-red-200', dot: 'bg-red-500' },
} as const
const tone = computed(() => tones[connection.value])
const ready = computed(() => connection.value === 'signed-in' || connection.value === 'checking')
</script>

<template>
  <div :class="['flex flex-wrap items-center gap-2']">
    <span
      role="status"
      data-testid="agy-status"
      :class="['inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium', tone.surface]"
    >
      <span aria-hidden="true" :class="['size-1.5 rounded-full', tone.dot]" />
      {{ t(`settings.pages.providers.provider.agy-cli.status.${connection}`) }}
    </span>
    <template v-if="!props.compact || !ready">
      <Button v-if="connection !== 'not-installed'" size="sm" variant="secondary" @click="openLogin">
        {{ t('settings.pages.providers.provider.agy-cli.sign-in') }}
      </Button>
      <Button size="sm" color="neutral" variant="secondary" :loading="checking" @click="refresh">
        {{ t('settings.pages.providers.provider.agy-cli.recheck') }}
      </Button>
    </template>
  </div>
</template>
