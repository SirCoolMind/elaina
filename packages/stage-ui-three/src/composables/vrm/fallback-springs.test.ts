import type { VRM } from '@pixiv/three-vrm'

import { VRMSpringBoneManager } from '@pixiv/three-vrm'
import { Object3D, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

import { addFallbackSprings } from './fallback-springs'

function createBone(name: string, y: number, ...children: Object3D[]) {
  const bone = new Object3D()
  bone.name = name
  bone.position.y = y
  if (children.length)
    bone.add(...children)
  return bone
}

function createVrm(hairName: string) {
  const tip = createBone(`${hairName}_03_jnt_ctrl_Nub`, -0.1)
  const hair = createBone(`${hairName}_01_jnt_ctrl`, 0, createBone(`${hairName}_02_jnt_ctrl`, -0.1, tip))
  const upperLeg = createBone('thigh', 0.9, createBone('calf', -0.4))
  const scene = createBone('root', 0, createBone('Bip001_Head', 1.5, hair), upperLeg)
  const vrm = {
    scene,
    humanoid: { getRawBoneNode: (name: string) => ({ leftUpperLeg: upperLeg, leftLowerLeg: upperLeg.children[0] })[name] ?? null },
  } as unknown as VRM
  return { vrm, hair, tip }
}

describe('addFallbackSprings', () => {
  it('lets loose hair fall when the head tilts', () => {
    const { vrm, tip } = createVrm('hair_base_Back_a')
    expect(addFallbackSprings(vrm)).toBe(2)

    vrm.scene.rotation.z = Math.PI / 2
    vrm.scene.updateMatrixWorld(true)
    const stiffHeight = tip.getWorldPosition(new Vector3()).y
    for (let frame = 0; frame < 120; frame++)
      vrm.springBoneManager?.update(1 / 60)

    expect(tip.getWorldPosition(new Vector3()).y).toBeLessThan(stiffHeight - 0.005)
  })

  it('leaves a model without known loose bones as it is', () => {
    const { vrm } = createVrm('J_Sec_Hair')
    expect(addFallbackSprings(vrm)).toBe(0)
    expect(vrm.springBoneManager).toBeUndefined()
  })

  it('keeps the spring bones of the model', () => {
    const { vrm } = createVrm('hair_base_Back_a')
    addFallbackSprings(vrm)
    const own = vrm.springBoneManager
    expect(own).toBeInstanceOf(VRMSpringBoneManager)
    expect(addFallbackSprings(vrm)).toBe(0)
    expect(vrm.springBoneManager).toBe(own)
  })
})
