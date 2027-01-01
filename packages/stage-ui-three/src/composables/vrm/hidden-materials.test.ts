import { MeshBasicMaterial } from 'three'
import { expect, it } from 'vitest'

import { skipInvisibleMaterials } from './hidden-materials'

it('skips a hairstyle with a transparent color, and draws it again when it shows', () => {
  const hidden = new MeshBasicMaterial({ alphaTest: 0.5, opacity: 0 })
  const shown = new MeshBasicMaterial({ alphaTest: 0.5, opacity: 1 })
  const solid = new MeshBasicMaterial({ opacity: 0 })
  const blush = new MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0 })
  const materials = [hidden, shown, solid, blush]

  skipInvisibleMaterials({ materials })
  expect(materials.map(material => material.visible)).toEqual([false, true, true, false])

  hidden.opacity = 1
  blush.opacity = 0.2
  skipInvisibleMaterials({ materials })
  expect(materials.every(material => material.visible)).toBe(true)
})
