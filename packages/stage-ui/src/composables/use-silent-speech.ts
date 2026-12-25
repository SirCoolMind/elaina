import { onScopeDispose, readonly, shallowRef } from 'vue'

/** The time that a voice needs for one Latin character. */
const CHARACTER_MS = 62
/** Other scripts, for example Chinese or Japanese, put more sound into one character. */
const WIDE_CHARACTER_MS = 170
const MAX_BACKLOG_MS = 45_000

/**
 * Paces a reply that has no voice, so the character still moves her mouth and hands while she says it.
 *
 * The text usually arrives faster than speech. The composable adds the reading time of each part, and it
 * runs the actions between two parts at the time when a voice reaches them.
 */
export function useSilentSpeech() {
  const speaking = shallowRef(false)
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let endsAt = 0
  let endTimer: ReturnType<typeof setTimeout> | undefined

  function say(text: string) {
    const spoken = text.trim()
    if (!spoken)
      return
    let duration = 0
    for (const character of spoken)
      duration += character.codePointAt(0)! > 0x2E7F ? WIDE_CHARACTER_MS : CHARACTER_MS

    const now = performance.now()
    endsAt = Math.min(Math.max(now, endsAt) + duration, now + MAX_BACKLOG_MS)
    speaking.value = true
    clearTimeout(endTimer)
    endTimer = setTimeout(() => speaking.value = false, endsAt - now)
  }

  /** Runs `action` after the text that `say` received before it. */
  function after(action: () => void) {
    const wait = endsAt - performance.now()
    if (wait <= 0) {
      action()
      return
    }
    const timer = setTimeout(() => {
      timers.delete(timer)
      action()
    }, wait)
    timers.add(timer)
  }

  /** Drops the rest of the reply. */
  function stop() {
    clearTimeout(endTimer)
    for (const timer of timers)
      clearTimeout(timer)
    timers.clear()
    endsAt = 0
    speaking.value = false
  }

  onScopeDispose(stop)

  return { speaking: readonly(speaking), say, after, stop }
}
