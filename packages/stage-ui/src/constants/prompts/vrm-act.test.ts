import { normalizeActPayload } from '@proj-airi/pipelines-audio'
import { findVrmBodyMotion } from '@proj-airi/stage-ui-three/body-motions'
import { describe, expect, it } from 'vitest'

import { formatVrmActPrompt } from './vrm-act'

describe('vrm ACT prompt', () => {
  it('offers only motions that the stage can play', () => {
    const names = [...formatVrmActPrompt().matchAll(/^- "(\w+)":/gm)].map(match => match[1])

    expect(names.length).toBeGreaterThan(5)
    expect(names.filter(name => findVrmBodyMotion(name) !== name)).toEqual([])
  })

  it('gives only example tokens that the stage reads', () => {
    const examples = [...formatVrmActPrompt().matchAll(/<\|ACT (.*?)\|>/g)].map(match => normalizeActPayload(JSON.parse(match[1])))

    expect(examples).toContainEqual(expect.objectContaining({ motion: 'peace', repeat: 4 }))
    expect(examples).toContainEqual(expect.objectContaining({ motion: 'peace', hold: true }))
    expect(examples).toContainEqual({ hold: false })
  })
})
