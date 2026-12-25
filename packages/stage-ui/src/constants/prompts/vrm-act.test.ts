import { findVrmBodyMotion } from '@proj-airi/stage-ui-three/body-motions'
import { describe, expect, it } from 'vitest'

import { formatVrmActPrompt } from './vrm-act'

describe('vrm ACT prompt', () => {
  it('offers only motions that the stage can play', () => {
    const names = [...formatVrmActPrompt().matchAll(/^- "(\w+)":/gm)].map(match => match[1])

    expect(names.length).toBeGreaterThan(5)
    expect(names.filter(name => findVrmBodyMotion(name) !== name)).toEqual([])
  })
})
