import type { ChatSessionTaskStatus } from '../../../../types/chat-session'

/** The icon and the color of each state of a sub-chat. The chat list and the panel above the composer show the same ones. */
export const SUB_CHAT_STATUS: Record<ChatSessionTaskStatus | 'question', { icon: string, color: string }> = {
  queued: { icon: 'i-mingcute:time-line', color: 'text-neutral-400 dark:text-neutral-500' },
  running: { icon: 'i-mingcute:loading-3-line animate-spin motion-reduce:animate-none', color: 'text-primary-500 dark:text-primary-400' },
  question: { icon: 'i-mingcute:question-line', color: 'text-amber-600 dark:text-amber-400' },
  done: { icon: 'i-mingcute:check-circle-line', color: 'text-green-600 dark:text-green-400' },
  failed: { icon: 'i-mingcute:warning-line', color: 'text-red-500 dark:text-red-400' },
  interrupted: { icon: 'i-mingcute:stop-circle-line', color: 'text-neutral-400 dark:text-neutral-500' },
}
