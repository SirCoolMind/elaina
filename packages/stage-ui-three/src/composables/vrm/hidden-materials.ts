import type { VRM } from '@pixiv/three-vrm'
import type { Material } from 'three'

import { NormalBlending } from 'three'

import { OPAQUE_ALPHA_CUTOFF_KEY } from './opaque-mask'

interface UpdatableMaterial extends Material {
  update?: (delta: number) => void
}

/** Tells whether each pixel of a material is transparent, whatever its picture shows. */
export function isInvisible(material: Material): boolean {
  const storedCutoff = material.userData?.[OPAQUE_ALPHA_CUTOFF_KEY]
  const cutoff = typeof storedCutoff === 'number' ? storedCutoff : material.alphaTest
  // The shader drops each pixel below the limit, and the picture can only lower the alpha.
  if (cutoff > 0 && material.opacity < cutoff)
    return true
  return material.transparent && !material.depthWrite && material.blending === NormalBlending && material.opacity <= 0
}

/**
 * Stops the draw of the parts that nobody can see, for example the hairstyles that a model has but does not show.
 * A VRM hides them with a transparent color, and the graphics card then still calculates all of them.
 *
 * Call it after the expressions, because they change the colors.
 * Returns whether any material visibility changed.
 */
export function skipInvisibleMaterials({ materials }: Pick<VRM, 'materials'>): boolean {
  let changed = false

  for (const material of materials ?? []) {
    const nextVisible = !isInvisible(material)
    if (material.visible === nextVisible)
      continue

    const wasHidden = !material.visible
    material.visible = nextVisible
    changed = true
    // Refresh uniforms immediately when revealed because material updates skipped this material while hidden.
    if (wasHidden)
      (material as UpdatableMaterial).update?.(0)
  }

  return changed
}
