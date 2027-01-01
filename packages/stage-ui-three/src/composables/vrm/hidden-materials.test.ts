import { MeshBasicMaterial } from 'three'
import { expect, it, vi } from 'vitest'

import { skipInvisibleMaterials } from './hidden-materials'
import { OPAQUE_ALPHA_CUTOFF_KEY } from './opaque-mask'

it('skips a hairstyle with a transparent color, and draws it again when it shows', () => {
  const hidden = new MeshBasicMaterial({ alphaTest: 0.5, opacity: 0 })
  const shown = new MeshBasicMaterial({ alphaTest: 0.5, opacity: 1 })
  const solid = new MeshBasicMaterial({ opacity: 0 })
  const blush = new MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0 })
  const materials = [hidden, shown, solid, blush]

  expect(skipInvisibleMaterials({ materials })).toBe(true)
  expect(materials.map(material => material.visible)).toEqual([false, true, true, false])
  expect(skipInvisibleMaterials({ materials })).toBe(false)

  hidden.opacity = 1
  blush.opacity = 0.2
  expect(skipInvisibleMaterials({ materials })).toBe(true)
  expect(materials.every(material => material.visible)).toBe(true)
})

it('uses the stored opaque cutoff when alphaTest was cleared and refreshes uniforms on reveal', () => {
  const update = vi.fn()
  const material = Object.assign(new MeshBasicMaterial({ alphaTest: 0, opacity: 0 }), { update })
  material.userData[OPAQUE_ALPHA_CUTOFF_KEY] = 0.5

  expect(skipInvisibleMaterials({ materials: [material] })).toBe(true)
  expect(material.visible).toBe(false)
  expect(update).not.toHaveBeenCalled()

  material.opacity = 0.4
  expect(skipInvisibleMaterials({ materials: [material] })).toBe(false)
  expect(material.visible).toBe(false)

  material.opacity = 0.6
  expect(skipInvisibleMaterials({ materials: [material] })).toBe(true)
  expect(material.visible).toBe(true)
  expect(update).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(0)

  expect(skipInvisibleMaterials({ materials: [material] })).toBe(false)
  expect(update).toHaveBeenCalledTimes(1)
})
