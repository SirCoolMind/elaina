import type { VRMCore } from '@pixiv/three-vrm-core'

const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'] as const

/** The highest mouth weight. A silent mouth moves less than a voiced one. */
const STRENGTH = 0.6
const SYLLABLES_PER_SECOND = 5.2

/** Moves the mouth in a speech rhythm while a reply has no voice. */
export class SilentMouth {
  private seconds = 0
  private strength = 0
  private vowel = 0
  private syllable = 0
  private active = false

  /** Writes the vowel weights of one frame. Returns whether this class owns the mouth. */
  update(expressions: VRMCore['expressionManager'], talking: boolean, deltaSeconds: number) {
    if (!expressions)
      return false

    this.strength += ((talking ? 1 : 0) - this.strength) * Math.min(1, deltaSeconds * 12)
    if (!talking && this.strength < 0.02) {
      if (this.active) {
        for (const name of VISEMES)
          expressions.setValue(name, 0)
      }
      this.active = false
      this.strength = 0
      return false
    }

    this.active = true
    this.seconds += deltaSeconds
    const position = this.seconds * SYLLABLES_PER_SECOND
    const syllable = Math.floor(position)
    if (syllable !== this.syllable) {
      this.syllable = syllable
      this.vowel = Math.floor(Math.random() * VISEMES.length)
    }
    // Every ninth and tenth beat is a short pause, as between two phrases.
    const pause = syllable % 10 >= 8
    const open = pause ? 0 : Math.sin((position - syllable) * Math.PI) * STRENGTH * this.strength
    VISEMES.forEach((name, index) => expressions.setValue(name, index === this.vowel ? open : 0))
    return true
  }
}
