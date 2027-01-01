import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial } from 'three'
import { describe, expect, it } from 'vitest'

import { orderModelTriangles, orderTriangles } from './triangle-order'

/** A flat grid whose triangles are in a random order, like the export of some tools. */
function shuffledGrid(size: number) {
  const triangles: number[][] = []
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const at = y * size + x
      triangles.push([at, at + 1, at + size], [at + 1, at + size + 1, at + size])
    }
  }
  let seed = 7
  for (let index = triangles.length - 1; index > 0; index--) {
    seed = (seed * 16807) % 2147483647
    const other = seed % (index + 1)
    ;[triangles[index], triangles[other]] = [triangles[other], triangles[index]]
  }
  return new Uint16Array(triangles.flat())
}

/** The triangles without their order. A changed winding gives another text. */
function triangleSet(indices: ArrayLike<number>) {
  return Array.from({ length: indices.length / 3 }, (_, triangle) => {
    const corners = [0, 1, 2].map(corner => indices[triangle * 3 + corner])
    const first = corners.indexOf(Math.min(...corners))
    return [...corners.slice(first), ...corners.slice(0, first)].join()
  }).sort()
}

function calculatedVertices(indices: ArrayLike<number>, cacheSize = 32) {
  const cache: number[] = []
  let count = 0
  for (const vertex of Array.from(indices)) {
    if (cache.includes(vertex))
      continue
    count++
    cache.push(vertex)
    if (cache.length > cacheSize)
      cache.shift()
  }
  return count
}

describe('orderTriangles', () => {
  it('keeps each triangle and calculates far fewer vertices', () => {
    const before = shuffledGrid(40)
    const after = orderTriangles(before, 40 * 40)

    expect(triangleSet(after)).toEqual(triangleSet(before))
    expect(calculatedVertices(after)).toBeLessThan(calculatedVertices(before) / 3)
  })

  it('keeps repeated and flat triangles, and separate parts', () => {
    const indices = new Uint16Array([0, 1, 2, 0, 1, 2, 5, 5, 6, 8, 9, 10])
    expect(triangleSet(orderTriangles(indices, 12))).toEqual(triangleSet(indices))
  })
})

describe('orderModelTriangles', () => {
  function mesh(transparent: boolean, groups: { start: number, count: number }[] = []) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(20 * 20 * 3), 3))
    geometry.setIndex(new BufferAttribute(shuffledGrid(20), 1))
    for (const { start, count } of groups)
      geometry.addGroup(start, count, 0)
    return new Mesh(geometry, new MeshBasicMaterial({ transparent }))
  }

  it('changes solid meshes and leaves meshes that need their order', () => {
    const solid = mesh(false)
    const outlined = mesh(false, [{ start: 0, count: Infinity }, { start: 0, count: Infinity }])
    const blended = mesh(true)
    const parts = mesh(false, [{ start: 0, count: 30 }, { start: 30, count: 60 }])
    const before = shuffledGrid(20)
    orderModelTriangles(new Group().add(solid, outlined, blended, parts))

    expect(solid.geometry.index?.array).not.toEqual(before)
    expect(outlined.geometry.index?.array).not.toEqual(before)
    expect(blended.geometry.index?.array).toEqual(before)
    expect(parts.geometry.index?.array).toEqual(before)
  })
})
