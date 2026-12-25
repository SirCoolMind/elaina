import type { VRM } from '@pixiv/three-vrm'
import type { VRMHumanBoneName } from '@pixiv/three-vrm-core'
import type { Object3D } from 'three'

import {
  VRMSpringBoneCollider,
  VRMSpringBoneColliderShapeCapsule,
  VRMSpringBoneJoint,
  VRMSpringBoneManager,
} from '@pixiv/three-vrm'
import { Vector3 } from 'three'

type ColliderSet = 'head' | 'legs' | 'none'

interface SpringProfile {
  /** Matches the names of the bones that move. */
  pattern: RegExp
  stiffness: number
  gravityPower: number
  dragForce: number
  hitRadius: number
  colliders: ColliderSet
}

/**
 * The loose parts of game rigs that the exporter writes without physics. The first match wins.
 * Rigs name the last bone of each loose chain `Nub`, and it holds no skin.
 */
const PROFILES: SpringProfile[] = [
  { pattern: /^hair_base_Front/, stiffness: 2.4, gravityPower: 0.05, dragForce: 0.4, hitRadius: 0.01, colliders: 'none' },
  { pattern: /^hair_base/, stiffness: 0.9, gravityPower: 0.15, dragForce: 0.4, hitRadius: 0.02, colliders: 'head' },
  { pattern: /^qunbai/, stiffness: 1.2, gravityPower: 0.2, dragForce: 0.5, hitRadius: 0.02, colliders: 'legs' },
  { pattern: /^(?:yibai|clothes_ribbon)/, stiffness: 1.2, gravityPower: 0.2, dragForce: 0.5, hitRadius: 0.035, colliders: 'legs' },
  { pattern: /^(?:clothes_spring|lalian)/, stiffness: 0.25, gravityPower: 0.6, dragForce: 0.4, hitRadius: 0.01, colliders: 'legs' },
]

/** The body parts that loose parts cannot enter. The radius is a part of the bone length. */
const COLLIDERS: { set: ColliderSet, from: VRMHumanBoneName, to: VRMHumanBoneName, radius: number }[] = [
  { set: 'head', from: 'spine', to: 'upperChest', radius: 0.45 },
  { set: 'head', from: 'leftUpperArm', to: 'leftLowerArm', radius: 0.18 },
  { set: 'head', from: 'rightUpperArm', to: 'rightLowerArm', radius: 0.18 },
  { set: 'legs', from: 'leftUpperLeg', to: 'leftLowerLeg', radius: 0.25 },
  { set: 'legs', from: 'rightUpperLeg', to: 'rightLowerLeg', radius: 0.25 },
]

/**
 * Gives a VRM without spring bones a set of springs, so that its hair, skirt, and straps move.
 *
 * It changes only the loaded scene, not the file. A model with its own spring bones, or without bones that match,
 * stays as it is. Returns the number of joints that it added.
 */
export function addFallbackSprings(vrm: VRM): number {
  if (vrm.springBoneManager?.joints.size)
    return 0

  const chains: { bone: Object3D, child: Object3D, profile: SpringProfile }[] = []
  vrm.scene.traverse((bone) => {
    const profile = PROFILES.find(({ pattern }) => pattern.test(bone.name))
    const child = bone.children.find(({ name }) => PROFILES.some(({ pattern }) => pattern.test(name)))
    if (profile && child)
      chains.push({ bone, child, profile })
  })
  if (!chains.length)
    return 0

  vrm.scene.updateMatrixWorld(true)
  const colliders: Record<ColliderSet, VRMSpringBoneCollider[]> = { head: [], legs: [], none: [] }
  for (const { set, from, to, radius } of COLLIDERS) {
    const bone = vrm.humanoid.getRawBoneNode(from)
    const end = vrm.humanoid.getRawBoneNode(to)
    if (!bone || !end)
      continue
    const tail = bone.worldToLocal(end.getWorldPosition(new Vector3()))
    const collider = new VRMSpringBoneCollider(new VRMSpringBoneColliderShapeCapsule({ tail, radius: tail.length() * radius }))
    bone.add(collider)
    colliders[set].push(collider)
  }

  const manager = new VRMSpringBoneManager()
  for (const { bone, child, profile } of chains) {
    const { stiffness, gravityPower, dragForce, hitRadius } = profile
    const joint = new VRMSpringBoneJoint(
      bone,
      child,
      { stiffness, gravityPower, dragForce, hitRadius, gravityDir: new Vector3(0, -1, 0) },
      [{ name: profile.colliders, colliders: colliders[profile.colliders] }],
    )
    manager.addJoint(joint)
  }
  manager.setInitState()
  Object.assign(vrm, { springBoneManager: manager })
  return manager.joints.size
}
