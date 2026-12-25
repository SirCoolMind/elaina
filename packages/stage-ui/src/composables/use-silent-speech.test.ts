import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { useSilentSpeech } from './use-silent-speech'

describe('useSilentSpeech', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('speaks for longer when the text is longer, and runs actions between the parts', () => {
    const scope = effectScope()
    const speech = scope.run(useSilentSpeech)!
    const played: string[] = []

    speech.after(() => played.push('first'))
    speech.say('a'.repeat(20))
    speech.after(() => played.push('second'))
    speech.say('b'.repeat(20))

    expect(played).toEqual(['first'])
    expect(speech.speaking.value).toBe(true)

    vi.advanceTimersByTime(1300)
    expect(played).toEqual(['first', 'second'])
    expect(speech.speaking.value).toBe(true)

    vi.advanceTimersByTime(1300)
    expect(speech.speaking.value).toBe(false)
    scope.stop()
  })

  it('drops the pending actions when a new message stops the reply', () => {
    const scope = effectScope()
    const speech = scope.run(useSilentSpeech)!
    const action = vi.fn()

    speech.say('hello there')
    speech.after(action)
    speech.stop()
    vi.runAllTimers()

    expect(action).not.toHaveBeenCalled()
    expect(speech.speaking.value).toBe(false)
    scope.stop()
  })
})
