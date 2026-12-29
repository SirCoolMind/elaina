<script setup lang="ts">
import { ChatToolCallScrollArea } from '@proj-airi/stage-ui/components'

/** The texts that the model got with a picture of the screen or of a web page. The reply shows the picture itself. */
defineProps<{
  picture: string
  title: string
  texts: string[]
}>()
</script>

<template>
  <div
    v-for="(text, index) in texts"
    :key="index"
    :class="['rounded-[10px] px-2.5 py-2 text-xs whitespace-pre-wrap break-words', 'bg-white text-neutral-800 dark:bg-neutral-900/60 dark:text-neutral-100']"
  >
    <ChatToolCallScrollArea>{{ text }}</ChatToolCallScrollArea>
  </div>
</template>
