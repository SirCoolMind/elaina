import type { Mesh, Object3D } from 'three'

import { Box3 } from 'three'

/**
 * Measures the visible meshes of a model in world space.
 *
 * It reads the vertices at rest. The bounding box of a geometry also holds the reach of all morph targets, and a face
 * with large morphs then counts as extra body height.
 */
export function measureModelBounds(root: Object3D): Box3 {
  const box = new Box3()
  const childBox = new Box3()

  root.updateMatrixWorld(true)
  root.traverse((object) => {
    const mesh = object as Mesh
    if (!mesh.visible || !mesh.isMesh || mesh.name.startsWith('VRMC_springBone_collider'))
      return
    const position = mesh.geometry?.getAttribute('position')
    if (!position)
      return
    // `setFromBufferAttribute` reads interleaved attributes too, but its type names only `BufferAttribute`.
    childBox.makeEmpty()
    childBox.setFromBufferAttribute(position as Parameters<Box3['setFromBufferAttribute']>[0])
    box.union(childBox.applyMatrix4(mesh.matrixWorld))
  })

  return box
}
