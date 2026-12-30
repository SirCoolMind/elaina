<script setup lang="ts">
import type { SubChat } from '../../../../stores/chat/sub-chats'

import { errorMessageFrom } from '@moeru/std'
import { BasicButton, Button, IconButton, ScrollableArea, TransitionVertical } from '@proj-airi/ui'
import { storeToRefs } from 'pinia'
import { computed, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from 'vue-sonner'

import { isOpenTask, useChatStore } from '../../../../stores/chat'
import { useChatSessionStore } from '../../../../stores/chat/session-store'
import { SUB_CHAT_STATUS } from './sub-chat-status'

/**
 * The live view of the sub-chats of the open chat, above its composer. It shows the current step of each one, and the
 * questions that wait for the user. In a sub-chat, it shows the way back and the questions of that sub-chat.
 *
 * It opens when a sub-chat starts. After the last one ends, it stays until the user closes it. The chat list keeps them.
 */
const { t } = useI18n()
const chat = useChatStore()
const chatSession = useChatSessionStore()
const { subChatList } = storeToRefs(chat)
const { activeSessionId, sessionMetas } = storeToRefs(chatSession)

const listId = useId()
const folded = shallowRef(false)
/** The sub-chats that the panel lists. One enters while it works and stays until the user closes the panel. */
const shown = shallowRef(new Set<string>())

/** The sub-chat that the window shows, if it shows one. */
const current = computed(() => subChatList.value.find(entry => entry.sessionId === activeSessionId.value))
const chats = computed(() => subChatList.value.filter(entry => entry.parentSessionId === activeSessionId.value && shown.value.has(entry.sessionId)))
const parentName = computed(() => current.value ? sessionMetas.value[current.value.parentSessionId]?.title || t('stage.chat.sessions.new-chat-fallback') : '')
const questions = computed(() => (current.value ? [current.value] : chats.value)
  .flatMap(entry => entry.activity?.questions.map(question => ({ entry, question })) ?? []))
const anyOpen = computed(() => chats.value.some(entry => isOpenTask(entry.status)))
const summary = computed(() => {
  const running = chats.value.filter(entry => entry.status === 'running').length
  return [
    t('stage.chat.sub-chats.count', chats.value.length),
    running ? t('stage.chat.sub-chats.running', { count: running }) : '',
    questions.value.length ? t('stage.chat.sub-chats.waiting', questions.value.length) : '',
  ].filter(Boolean).join(', ')
})

watch(subChatList, (entries) => {
  const added = entries.filter(entry => isOpenTask(entry.status) && !shown.value.has(entry.sessionId))
  if (added.length)
    shown.value = new Set([...shown.value, ...added.map(entry => entry.sessionId)])
}, { immediate: true })

/** The chats whose sub-chats all reported. A main chat that enters it while the user reads another one gives a hint. */
const reported = computed(() => {
  const parents = Map.groupBy(subChatList.value, entry => entry.parentSessionId)
  return [...parents].filter(([, entries]) => entries.every(entry => sessionMetas.value[entry.sessionId]?.task?.reported)).map(([parent]) => parent)
})
const pending = new Set<string>()
watch([subChatList, reported], () => {
  for (const entry of subChatList.value) {
    if (isOpenTask(entry.status))
      pending.add(entry.parentSessionId)
  }
  for (const parent of reported.value) {
    // An archived chat gets no result.
    if (!pending.delete(parent) || parent === activeSessionId.value || sessionMetas.value[parent]?.archivedAt !== undefined)
      continue
    toast(t('stage.chat.sub-chats.ready', { name: sessionMetas.value[parent]?.title || t('stage.chat.sessions.new-chat-fallback') }), {
      action: { label: t('stage.chat.sub-chats.open-parent'), onClick: () => open(parent) },
    })
  }
}, { immediate: true })

function close() {
  const closed = new Set(chats.value.map(entry => entry.sessionId))
  shown.value = new Set([...shown.value].filter(sessionId => !closed.has(sessionId)))
}

async function run(action: () => Promise<unknown>) {
  try {
    await action()
  }
  catch (error) {
    toast.error(errorMessageFrom(error) ?? t('stage.chat.sessions.save-failed'))
  }
}

function open(sessionId: string) {
  void run(() => chatSession.setActiveSession(sessionId))
}

const statusLabels = {
  queued: () => t('stage.chat.sub-chats.status.queued'),
  running: () => t('stage.chat.sub-chats.status.running'),
  question: () => t('stage.chat.sub-chats.status.question'),
  done: () => t('stage.chat.sub-chats.status.done'),
  failed: () => t('stage.chat.sub-chats.status.failed'),
  interrupted: () => t('stage.chat.sub-chats.status.interrupted'),
}
function stateOf(entry: SubChat) {
  return entry.activity?.questions.length ? 'question' as const : entry.status
}
/** The second part of a row: what the sub-chat does now, or how it ended. */
function stepOf(entry: SubChat) {
  const state = stateOf(entry)
  return state === 'running' && entry.activity?.step ? entry.activity.step : statusLabels[state]()
}

const quietButton = [
  'size-7 shrink-0 rounded-lg text-neutral-500 dark:text-neutral-400',
  'hover:bg-neutral-500/10 hover:text-neutral-700 dark:hover:text-neutral-200',
  'outline-none focus-visible:outline-2 focus-visible:outline-primary-500',
]
const rowButton = [
  'h-7 min-w-0 flex-1 rounded-lg px-1.5 text-left text-xs outline-none active:scale-100!',
  'hover:bg-neutral-500/10 focus-visible:outline-2 focus-visible:outline-primary-500',
  '[&_.basic-button-content]:w-full [&_.basic-button-content]:min-w-0 [&_.basic-button-content]:justify-start [&_.basic-button-content]:gap-1.5',
]
</script>

<template>
  <TransitionVertical>
    <section
      v-if="current || chats.length"
      data-testid="sub-chats-panel"
      :aria-label="t('stage.chat.sub-chats.label')"
      :class="['px-1 pb-1 text-neutral-700 dark:text-neutral-200']"
    >
      <div v-if="current" :class="['flex items-center gap-1']">
        <BasicButton size="unset" :title="t('stage.chat.sub-chats.back')" :class="rowButton" @click="open(current.parentSessionId)">
          <span aria-hidden="true" :class="['i-mingcute:arrow-left-line size-3.5 shrink-0']" />
          <span :class="['truncate']">{{ t('stage.chat.sub-chats.parent', { name: parentName }) }}</span>
          <span :class="['ml-auto max-w-1/2 shrink-0 truncate', SUB_CHAT_STATUS[stateOf(current)].color]">{{ stepOf(current) }}</span>
        </BasicButton>
        <IconButton
          v-if="isOpenTask(current.status)"
          :aria-label="t('stage.chat.sub-chats.stop', { name: current.title })"
          :title="t('stage.chat.sub-chats.stop', { name: current.title })"
          :class="quietButton"
          @click="run(() => chat.stopSubChat(activeSessionId))"
        >
          <span aria-hidden="true" :class="['i-mingcute:stop-circle-line size-4']" />
        </IconButton>
      </div>

      <template v-else>
        <div :class="['flex items-center gap-1']">
          <BasicButton
            size="unset"
            :aria-expanded="!folded"
            :aria-controls="listId"
            :title="folded ? t('stage.chat.sub-chats.show') : t('stage.chat.sub-chats.hide')"
            :class="[rowButton, 'font-medium']"
            @click="folded = !folded"
          >
            <span aria-hidden="true" :class="['i-mingcute:right-line size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none', folded ? '' : 'rotate-90']" />
            <span :class="['truncate']">{{ summary }}</span>
          </BasicButton>
          <IconButton v-if="!anyOpen" :aria-label="t('stage.chat.sub-chats.close')" :title="t('stage.chat.sub-chats.close')" :class="quietButton" @click="close">
            <span aria-hidden="true" :class="['i-mingcute:close-line size-4']" />
          </IconButton>
        </div>
        <TransitionVertical>
          <ScrollableArea v-if="!folded" :id="listId" :class="['max-h-32']">
            <ul :class="['m-0 list-none p-0 pl-3 pr-2']">
              <li v-for="entry in chats" :key="entry.sessionId" :class="['flex items-center gap-1']">
                <BasicButton size="unset" :title="t('stage.chat.sub-chats.open', { name: entry.title })" :class="rowButton" @click="open(entry.sessionId)">
                  <span aria-hidden="true" :class="['size-3.5 shrink-0', SUB_CHAT_STATUS[stateOf(entry)].icon, SUB_CHAT_STATUS[stateOf(entry)].color]" />
                  <span :class="['max-w-1/2 shrink-0 truncate font-medium']">{{ entry.title }}</span>
                  <span :class="['min-w-0 flex-1 truncate text-neutral-500 dark:text-neutral-400']">{{ stepOf(entry) }}</span>
                </BasicButton>
                <IconButton
                  v-if="isOpenTask(entry.status)"
                  :aria-label="t('stage.chat.sub-chats.stop', { name: entry.title })"
                  :title="t('stage.chat.sub-chats.stop', { name: entry.title })"
                  :class="quietButton"
                  @click="run(() => chat.stopSubChat(entry.sessionId))"
                >
                  <span aria-hidden="true" :class="['i-mingcute:stop-circle-line size-4']" />
                </IconButton>
              </li>
            </ul>
          </ScrollableArea>
        </TransitionVertical>
      </template>

      <!-- The question stays outside the folded list, because a sub-chat waits for the answer. Only the first one shows, so the
      conversation keeps its room. The next one follows after the answer. -->
      <div
        v-for="{ entry, question } in questions.slice(0, 1)"
        :key="question.id"
        role="group"
        :aria-label="question.message"
        :class="['mt-1 flex flex-col gap-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-xs']"
      >
        <p :class="['m-0 text-amber-700 dark:text-amber-300']">
          {{ entry.title }}
        </p>
        <p :class="['m-0 text-sm font-medium']">
          {{ question.message }}
        </p>
        <p :class="['m-0 max-h-20 overflow-y-auto whitespace-pre-wrap break-words text-neutral-600 dark:text-neutral-300']">
          {{ question.detail }}
        </p>
        <div :class="['flex flex-wrap gap-1.5']">
          <Button
            v-for="(label, index) in question.buttons"
            :key="label"
            size="sm"
            :title="label"
            :class="['max-w-full [&_.basic-button-content]:min-w-0']"
            variant="secondary"
            :color="index === question.cancel ? 'neutral' : 'primary'"
            @click="run(() => chat.answerSubChat(entry.sessionId, question.id, index))"
          >
            <span :class="['truncate']">{{ label }}</span>
          </Button>
        </div>
      </div>
    </section>
  </TransitionVertical>
</template>
