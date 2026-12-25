import { BufferGeometry, Float32BufferAttribute, Group, Mesh } from 'three'
import { describe, expect, it } from 'vitest'

import { measureModelBounds } from './model-bounds'

function createFace() {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute([0, 1, 0, 0.1, 1.5, 0, -0.1, 1.2, 0.1], 3))
  geometry.morphAttributes.position = [new Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)]
  geometry.morphTargetsRelative = true
  return new Mesh(geometry)
}

describe('measureModelBounds', () => {
  // ROOT CAUSE:
  //
  // `computeBoundingBox` adds the reach of each morph target, so a model with large face morphs measured too tall.
  // The face zoom uses the height, and it ended on the hair above the face.
  //
  // The measurement now reads the vertices at rest.
  it('leaves the reach of morph targets out of the height', () => {
    const face = createFace()
    face.geometry.computeBoundingBox()
    expect(face.geometry.boundingBox?.max.y).toBeGreaterThan(2)

    expect(measureModelBounds(new Group().add(face)).max.y).toBeCloseTo(1.5)
  })

  it('uses the place of the model and skips hidden meshes', () => {
    const hidden = createFace()
    hidden.visible = false
    hidden.position.y = 10
    const model = new Group().add(createFace(), hidden)
    model.position.y = 1

    const bounds = measureModelBounds(model)
    expect(bounds.min.y).toBeCloseTo(2)
    expect(bounds.max.y).toBeCloseTo(2.5)
  })
})
