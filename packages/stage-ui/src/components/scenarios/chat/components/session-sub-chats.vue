<script setup lang="ts">
import type { SubChatRow } from './session-row-model'

import { BasicButton, TransitionVertical } from '@proj-airi/ui'
import { computed, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { SUB_CHAT_STATUS } from './sub-chat-status'

/** The sub-chats under the row of their main chat. They are folded, and the line above them always tells their count. */
const props = defineProps<{
  chats: SubChatRow[]
  compact: boolean
}>()

const emit = defineEmits<{
  select: [sessionId: string]
}>()

const { t } = useI18n()
const listId = useId()
const open = shallowRef(false)
const running = computed(() => props.chats.filter(chat => chat.status === 'running').length)
const count = computed(() => [
  t('stage.chat.sub-chats.count', props.chats.length),
  running.value ? t('stage.chat.sub-chats.running', { count: running.value }) : '',
].filter(Boolean).join(', '))

// The row of the chat that the window shows is always in view.
watch(() => props.chats.some(chat => chat.isActive), (active) => {
  if (active)
    open.value = true
}, { immediate: true })

const buttonClasses = [
  'w-full min-w-0 rounded-lg text-left text-xs outline-none active:scale-100!',
  'hover:bg-neutral-100/80 dark:hover:bg-neutral-800/80',
  'focus-visible:outline-2 focus-visible:outline-primary-500 focus-visible:outline-offset-[-2px]',
  '[&_.basic-button-content]:w-full [&_.basic-button-content]:min-w-0 [&_.basic-button-content]:justify-start [&_.basic-button-content]:gap-1.5',
]
const statusLabels = {
  queued: () => t('stage.chat.sub-chats.status.queued'),
  running: () => t('stage.chat.sub-chats.status.running'),
  done: () => t('stage.chat.sub-chats.status.done'),
  failed: () => t('stage.chat.sub-chats.status.failed'),
  interrupted: () => t('stage.chat.sub-chats.status.interrupted'),
}
</script>

<template>
  <div :class="['pl-3']">
    <BasicButton
      size="unset"
      :aria-expanded="open"
      :aria-controls="listId"
      :title="open ? t('stage.chat.sub-chats.hide') : t('stage.chat.sub-chats.show')"
      :class="[buttonClasses, 'text-neutral-500 dark:text-neutral-400', props.compact ? 'h-7 px-2' : 'h-9 px-3']"
      @click="open = !open"
    >
      <span aria-hidden="true" :class="['i-mingcute:right-line size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none', open ? 'rotate-90' : '']" />
      <span :class="['truncate']">{{ count }}</span>
    </BasicButton>
    <TransitionVertical>
      <ul v-if="open" :id="listId" :aria-label="t('stage.chat.sub-chats.label')" :class="['m-0 list-none p-0 pl-3']">
        <li v-for="chat in props.chats" :key="chat.sessionId">
          <BasicButton
            size="unset"
            :aria-current="chat.isActive ? 'true' : undefined"
            :class="[
              buttonClasses,
              props.compact ? 'h-7 px-2' : 'h-9 px-3',
              chat.isActive ? 'bg-primary-50/80 dark:bg-primary-950/80' : '',
            ]"
            @click="emit('select', chat.sessionId)"
          >
            <span role="img" :aria-label="statusLabels[chat.status]()" :title="statusLabels[chat.status]()" :class="['size-3.5 shrink-0', SUB_CHAT_STATUS[chat.status].icon, SUB_CHAT_STATUS[chat.status].color]" />
            <span :class="['truncate']">{{ chat.title }}</span>
          </BasicButton>
        </li>
      </ul>
    </TransitionVertical>
  </div>
</template>
