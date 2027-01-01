import type { VRM } from '@pixiv/three-vrm'
import type { Material } from 'three'

import { NormalBlending } from 'three'

/** Tells whether each pixel of a material is transparent, whatever its picture shows. */
export function isInvisible({ alphaTest, blending, depthWrite, opacity, transparent }: Material): boolean {
  // The shader drops each pixel below the limit, and the picture can only lower the alpha.
  if (alphaTest > 0 && opacity < alphaTest)
    return true
  return transparent && !depthWrite && blending === NormalBlending && opacity <= 0
}

/**
 * Stops the draw of the parts that nobody can see, for example the hairstyles that a model has but does not show.
 * A VRM hides them with a transparent color, and the graphics card then still calculates all of them.
 *
 * Call it after the expressions, because they change the colors.
 */
export function skipInvisibleMaterials({ materials }: Pick<VRM, 'materials'>): void {
  for (const material of materials ?? [])
    material.visible = !isInvisible(material)
}
