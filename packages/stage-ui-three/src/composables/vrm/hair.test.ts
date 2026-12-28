import type { VRM } from '@pixiv/three-vrm'

import { describe, expect, it, vi } from 'vitest'

import { applyVrmHair, defaultVrmHair, vrmHairShapes, vrmHairWeights } from './hair'

function createModel(expressionNames: string[]) {
  const joints = [
    { bone: { name: 'J_Pony_01' }, settings: { stiffness: 2 } },
    { bone: { name: 'J_Skirt_01' }, settings: { stiffness: 2 } },
  ]
  const setValue = vi.fn()
  const vrm = {
    expressionManager: { expressionMap: Object.fromEntries(expressionNames.map(name => [name, {}])), setValue },
    springBoneManager: { joints: new Set(joints) },
  } as unknown as VRM
  return { vrm, setValue, joints }
}

describe('vrm hair', () => {
  it('lists only the hairstyles that the model has', () => {
    expect(vrmHairShapes(['happy', 'hairBun', 'hairPonytail'])).toEqual(['ponytail', 'bun'])
    expect(vrmHairShapes(['happy', 'blink'])).toEqual([])
  })

  it('shows one shape and one color', () => {
    const weights = vrmHairWeights({ ...defaultVrmHair(['ponytail', 'bun']), shape: 'bun', color: 'caramel', length: 0.25, volume: -0.5, overShoulder: true })

    expect(weights).toMatchObject({ hairPonytail: 0, hairBun: 1, hairLoose: 0, hairCaramel: 1, hairBrunette: 0, hairShort: 0.75, hairSlimmer: 0.5, hairFuller: 0 })
    // Only a ponytail can lie over the shoulder.
    expect(weights.hairOverShoulder).toBe(0)
  })

  it('gives zero weights for the hair of the file', () => {
    expect(Object.values(vrmHairWeights(null)).every(weight => weight === 0)).toBe(true)
  })

  it('changes the bounce of the hair from the value in the file', () => {
    const { vrm, joints } = createModel(['hairPonytail'])
    const hair = defaultVrmHair(['ponytail'])

    applyVrmHair(vrm, { ...hair, bounce: 1 })
    applyVrmHair(vrm, { ...hair, bounce: 1 })
    expect(joints.map(joint => joint.settings.stiffness)).toEqual([1, 2])

    applyVrmHair(vrm, null)
    expect(joints.map(joint => joint.settings.stiffness)).toEqual([2, 2])
  })

  it('leaves a model without hair controls as it is', () => {
    const { vrm, setValue, joints } = createModel(['happy'])

    applyVrmHair(vrm, { ...defaultVrmHair([]), bounce: 1 })

    expect(setValue).not.toHaveBeenCalled()
    expect(joints[0].settings.stiffness).toBe(2)
  })
})
