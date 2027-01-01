import type { VRM, VRMSpringBoneJoint } from '@pixiv/three-vrm'
import type { Material, Object3D, SkinnedMesh } from 'three'

/** Synchronizes spring bone simulation membership with the visibility of bound meshes. */
export interface HiddenSpringController {
  /** Synchronizes active spring joints with visible meshes. Returns true when any joint reactivated. */
  sync: () => boolean
}

function isObjectVisible(object: Object3D): boolean {
  let current: Object3D | null = object
  while (current) {
    if (!current.visible)
      return false
    current = current.parent
  }
  return true
}

function hasVisibleMaterial(material: Material | Material[]): boolean {
  if (Array.isArray(material))
    return material.some(item => item.visible)
  return material.visible
}

function isSkinnedMeshVisible(mesh: SkinnedMesh): boolean {
  return isObjectVisible(mesh) && hasVisibleMaterial(mesh.material)
}

function getObjectDepth(object: Object3D): number {
  let depth = 0
  let current = object.parent
  while (current) {
    depth += 1
    current = current.parent
  }
  return depth
}

function isSkinnedMesh(object: Object3D): object is SkinnedMesh {
  return 'isSkinnedMesh' in object && object.isSkinnedMesh === true
}

function collectMeshesByBone(root: Object3D): Map<Object3D, Set<SkinnedMesh>> {
  const meshesByBone = new Map<Object3D, Set<SkinnedMesh>>()

  root.traverse((object) => {
    if (!isSkinnedMesh(object))
      return

    const bones = object.skeleton?.bones
    const skinIndex = object.geometry?.getAttribute('skinIndex')
    const skinWeight = object.geometry?.getAttribute('skinWeight')
    if (!bones?.length || !skinIndex || !skinWeight)
      return

    const vertexCount = Math.min(skinIndex.count, skinWeight.count)
    const componentCount = Math.min(skinIndex.itemSize, skinWeight.itemSize)

    for (let vertex = 0; vertex < vertexCount; vertex++) {
      for (let component = 0; component < componentCount; component++) {
        if (skinWeight.getComponent(vertex, component) <= 0)
          continue

        const bone = bones[skinIndex.getComponent(vertex, component)]
        if (!bone)
          continue

        let boundMeshes = meshesByBone.get(bone)
        if (!boundMeshes) {
          boundMeshes = new Set()
          meshesByBone.set(bone, boundMeshes)
        }
        boundMeshes.add(object)
      }
    }
  })

  return meshesByBone
}

/**
 * Creates a controller that pauses spring joints whose bound skinned meshes are completely hidden.
 * Joints without any tracked skinned mesh stay active so unskinned or helper chains never freeze.
 * Call `sync()` after load and whenever `skipInvisibleMaterials` flips a material's visibility.
 */
export function createHiddenSpringController(vrm: VRM): HiddenSpringController {
  const manager = vrm.springBoneManager
  if (!manager || manager.joints.size === 0)
    return { sync: () => false }

  const allJoints = [...manager.joints]
  const activeJoints = new Set(allJoints)
  const meshesByBone = collectMeshesByBone(vrm.scene)
  const trackedMeshesByJoint = new Map<VRMSpringBoneJoint, SkinnedMesh[]>()
  const jointsByBone = new Map<Object3D, VRMSpringBoneJoint[]>()
  const depthByJoint = new Map<VRMSpringBoneJoint, number>()

  for (const joint of allJoints) {
    const tracked = new Set<SkinnedMesh>()
    joint.bone.traverse((descendant) => {
      const boundMeshes = meshesByBone.get(descendant)
      if (!boundMeshes)
        return
      for (const mesh of boundMeshes)
        tracked.add(mesh)
    })
    trackedMeshesByJoint.set(joint, Array.from(tracked))

    let boneJoints = jointsByBone.get(joint.bone)
    if (!boneJoints) {
      boneJoints = []
      jointsByBone.set(joint.bone, boneJoints)
    }
    boneJoints.push(joint)
    depthByJoint.set(joint, getObjectDepth(joint.bone))
  }

  function sync(): boolean {
    const desiredActive = new Set<VRMSpringBoneJoint>()

    for (const joint of allJoints) {
      const tracked = trackedMeshesByJoint.get(joint)!
      const isDirectlyActive = tracked.length === 0 || tracked.some(isSkinnedMeshVisible)
      if (!isDirectlyActive)
        continue

      desiredActive.add(joint)

      // Keep ancestor spring joints active because they drive the world transform of this joint.
      let parent = joint.bone.parent
      while (parent) {
        const ancestorJoints = jointsByBone.get(parent)
        if (ancestorJoints) {
          for (const ancestorJoint of ancestorJoints)
            desiredActive.add(ancestorJoint)
        }
        parent = parent.parent
      }
    }

    for (const joint of activeJoints) {
      if (desiredActive.has(joint))
        continue
      manager!.deleteJoint(joint)
      activeJoints.delete(joint)
    }

    const reactivated: VRMSpringBoneJoint[] = []
    for (const joint of allJoints) {
      if (!desiredActive.has(joint) || activeJoints.has(joint))
        continue
      manager!.addJoint(joint)
      activeJoints.add(joint)
      reactivated.push(joint)
    }

    if (reactivated.length > 0) {
      // Reset parents before children so child tails rebuild from updated ancestor matrices.
      reactivated.sort((a, b) => (depthByJoint.get(a) ?? 0) - (depthByJoint.get(b) ?? 0))
      for (const joint of reactivated) {
        joint.bone.parent?.updateWorldMatrix(true, false)
        joint.reset()
      }
      return true
    }
    return false
  }

  return { sync }
}

/** Keyed by VRM instance so cached models reuse their full joint snapshot across remounts. */
const hiddenSpringControllers = new WeakMap<VRM, HiddenSpringController>()

/** Returns the shared hidden-spring controller for a loaded VRM instance. */
export function getHiddenSpringController(vrm: VRM): HiddenSpringController {
  const existing = hiddenSpringControllers.get(vrm)
  if (existing)
    return existing

  const created = createHiddenSpringController(vrm)
  hiddenSpringControllers.set(vrm, created)
  return created
}
