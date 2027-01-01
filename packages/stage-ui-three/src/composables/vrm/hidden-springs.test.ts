import type { VRM } from '@pixiv/three-vrm'

import { VRMSpringBoneJoint, VRMSpringBoneManager } from '@pixiv/three-vrm'
import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  MeshBasicMaterial,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
} from 'three'
import { describe, expect, it, vi } from 'vitest'

import { createHiddenSpringController } from './hidden-springs'

function createSkinnedMeshForBones(
  bones: Bone[],
  weights: Array<{ index: number, weight: number }>,
  material: MeshBasicMaterial | MeshBasicMaterial[],
) {
  const geometry = new BufferGeometry()
  const positions = new Float32Array(weights.length * 3)
  const skinIndices = new Uint16Array(weights.length * 4)
  const skinWeights = new Float32Array(weights.length * 4)

  weights.forEach((entry, vertex) => {
    skinIndices[vertex * 4] = entry.index
    skinWeights[vertex * 4] = entry.weight
  })

  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(skinIndices, 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(skinWeights, 4))

  const mesh = new SkinnedMesh(geometry, material)
  mesh.bind(new Skeleton(bones))
  return mesh
}

function createVrmWithManager(scene: Group, joints: VRMSpringBoneJoint[]): VRM {
  const manager = new VRMSpringBoneManager()
  for (const joint of joints)
    manager.addJoint(joint)
  manager.setInitState()
  return { scene, springBoneManager: manager } as unknown as VRM
}

describe('createHiddenSpringController', () => {
  it('deactivates hidden chains and resets reactivated joints from parent to child', () => {
    const scene = new Group()
    const rootBone = new Bone()
    const childBone = new Bone()
    rootBone.add(childBone)
    scene.add(rootBone)

    const material = new MeshBasicMaterial()
    material.visible = false
    const mesh = createSkinnedMeshForBones([rootBone, childBone], [{ index: 0, weight: 1 }, { index: 1, weight: 1 }], material)
    scene.add(mesh)

    const rootJoint = new VRMSpringBoneJoint(rootBone, childBone)
    const childJoint = new VRMSpringBoneJoint(childBone, null)
    const resetOrder: string[] = []
    vi.spyOn(rootJoint, 'reset').mockImplementation(() => resetOrder.push('root'))
    vi.spyOn(childJoint, 'reset').mockImplementation(() => resetOrder.push('child'))

    const vrm = createVrmWithManager(scene, [childJoint, rootJoint])
    const controller = createHiddenSpringController(vrm)

    controller.sync()
    expect(vrm.springBoneManager!.joints.size).toBe(0)

    material.visible = true
    controller.sync()
    expect(vrm.springBoneManager!.joints.has(rootJoint)).toBe(true)
    expect(vrm.springBoneManager!.joints.has(childJoint)).toBe(true)
    expect(resetOrder).toEqual(['root', 'child'])
  })

  it('keeps an ancestor spring joint active while a descendant spring joint is visible', () => {
    const scene = new Group()
    const parentBone = new Bone()
    const childBone = new Bone()
    parentBone.add(childBone)
    scene.add(parentBone)

    const hiddenMaterial = new MeshBasicMaterial()
    hiddenMaterial.visible = false
    const visibleMaterial = new MeshBasicMaterial()
    const parentMesh = createSkinnedMeshForBones([parentBone], [{ index: 0, weight: 1 }], hiddenMaterial)
    const childMesh = createSkinnedMeshForBones([childBone], [{ index: 0, weight: 1 }], visibleMaterial)
    scene.add(parentMesh, childMesh)

    const parentJoint = new VRMSpringBoneJoint(parentBone, childBone)
    const childJoint = new VRMSpringBoneJoint(childBone, null)
    const vrm = createVrmWithManager(scene, [parentJoint, childJoint])
    const controller = createHiddenSpringController(vrm)

    controller.sync()
    expect(vrm.springBoneManager!.joints.has(parentJoint)).toBe(true)
    expect(vrm.springBoneManager!.joints.has(childJoint)).toBe(true)
  })

  it('keeps a joint active when a descendant bone carries a visible skinned mesh', () => {
    const scene = new Group()
    const springBone = new Bone()
    const tipBone = new Bone()
    springBone.add(tipBone)
    scene.add(springBone)

    const tipMaterial = new MeshBasicMaterial()
    const tipMesh = createSkinnedMeshForBones([tipBone], [{ index: 0, weight: 1 }], tipMaterial)
    scene.add(tipMesh)

    const joint = new VRMSpringBoneJoint(springBone, tipBone)
    const vrm = createVrmWithManager(scene, [joint])
    const controller = createHiddenSpringController(vrm)

    controller.sync()
    expect(vrm.springBoneManager!.joints.has(joint)).toBe(true)

    tipMaterial.visible = false
    controller.sync()
    expect(vrm.springBoneManager!.joints.size).toBe(0)
  })

  it('keeps untracked joints active and ignores zero-weight bone references', () => {
    const scene = new Group()
    const untrackedBone = new Bone()
    const zeroWeightBone = new Bone()
    scene.add(untrackedBone, zeroWeightBone)

    const visibleMesh = createSkinnedMeshForBones([zeroWeightBone], [{ index: 0, weight: 0 }], new MeshBasicMaterial())
    scene.add(visibleMesh)

    const untrackedJoint = new VRMSpringBoneJoint(untrackedBone, null)
    const zeroWeightJoint = new VRMSpringBoneJoint(zeroWeightBone, null)
    const vrm = createVrmWithManager(scene, [untrackedJoint, zeroWeightJoint])
    const controller = createHiddenSpringController(vrm)

    controller.sync()
    expect(vrm.springBoneManager!.joints.has(untrackedJoint)).toBe(true)
    expect(vrm.springBoneManager!.joints.has(zeroWeightJoint)).toBe(true)

    const hiddenMesh = createSkinnedMeshForBones([zeroWeightBone], [{ index: 0, weight: 0 }], Object.assign(new MeshBasicMaterial(), { visible: false }))
    const weightedBone = new Bone()
    scene.add(weightedBone, hiddenMesh)
    const weightedHidden = createSkinnedMeshForBones([weightedBone, zeroWeightBone], [{ index: 0, weight: 1 }, { index: 1, weight: 0 }], Object.assign(new MeshBasicMaterial(), { visible: false }))
    scene.add(weightedHidden)
    const weightedJoint = new VRMSpringBoneJoint(weightedBone, null)
    const secondVrm = createVrmWithManager(scene, [weightedJoint, zeroWeightJoint])
    createHiddenSpringController(secondVrm).sync()
    expect(secondVrm.springBoneManager!.joints.has(weightedJoint)).toBe(false)
    expect(secondVrm.springBoneManager!.joints.has(zeroWeightJoint)).toBe(true)
  })

  it('respects object hierarchy visibility, multi-material visibility, and missing managers', () => {
    const scene = new Group()
    const group = new Group()
    const bone = new Bone()
    group.add(bone)
    scene.add(group)

    const hidden = new MeshBasicMaterial()
    hidden.visible = false
    const shown = new MeshBasicMaterial()
    const mesh = createSkinnedMeshForBones([bone], [{ index: 0, weight: 1 }], [hidden, shown])
    group.add(mesh)

    const joint = new VRMSpringBoneJoint(bone, null)
    const vrm = createVrmWithManager(scene, [joint])
    const controller = createHiddenSpringController(vrm)

    controller.sync()
    expect(vrm.springBoneManager!.joints.has(joint)).toBe(true)

    group.visible = false
    controller.sync()
    expect(vrm.springBoneManager!.joints.size).toBe(0)

    group.visible = true
    shown.visible = false
    controller.sync()
    expect(vrm.springBoneManager!.joints.size).toBe(0)

    const emptyController = createHiddenSpringController({ scene } as unknown as VRM)
    expect(() => emptyController.sync()).not.toThrow()
  })
})
