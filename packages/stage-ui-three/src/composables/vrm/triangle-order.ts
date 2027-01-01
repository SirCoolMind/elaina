import type { BufferGeometry, Material, Object3D } from 'three'

import { BufferAttribute, Mesh } from 'three'

/** The number of vertices that a graphics card surely keeps. A real cache is often larger, and this order suits it too. */
const CACHE_SIZE = 16

/**
 * Orders triangles so that neighbors follow each other. The graphics card then reuses most vertices that it already
 * calculated. The triangles and their winding stay the same.
 *
 * This is the Tipsify algorithm: https://gfx.cs.princeton.edu/pubs/Sander_2007_%3ETR/tipsy.pdf
 */
export function orderTriangles<T extends Uint16Array | Uint32Array>(indices: T, vertexCount: number): T {
  const triangleCount = Math.floor(indices.length / 3)
  /** The triangles of each vertex that are not in the result yet. */
  const live = new Uint32Array(vertexCount)
  for (const vertex of indices)
    live[vertex]++

  const starts = new Uint32Array(vertexCount + 1)
  for (let vertex = 0; vertex < vertexCount; vertex++)
    starts[vertex + 1] = starts[vertex] + live[vertex]
  const filled = starts.slice(0, vertexCount)
  const trianglesOf = new Uint32Array(indices.length)
  for (let corner = 0; corner < indices.length; corner++)
    trianglesOf[filled[indices[corner]]++] = Math.floor(corner / 3)

  const result = indices.slice() as T
  const isDone = new Uint8Array(triangleCount)
  /** The time when a vertex went into the cache. The time counts the vertices that went in. */
  const cachedAt = new Uint32Array(vertexCount)
  const recent: number[] = []
  let time = CACHE_SIZE + 1
  let written = 0
  let cursor = 0

  function nextWithoutNeighbor() {
    while (recent.length) {
      const vertex = recent.pop()!
      if (live[vertex])
        return vertex
    }
    while (cursor < vertexCount && !live[cursor])
      cursor++
    return cursor < vertexCount ? cursor : -1
  }

  let center = nextWithoutNeighbor()
  while (center >= 0) {
    const ring: number[] = []
    for (let at = starts[center]; at < starts[center + 1]; at++) {
      const triangle = trianglesOf[at]
      if (isDone[triangle])
        continue
      isDone[triangle] = 1
      for (let corner = triangle * 3; corner < triangle * 3 + 3; corner++) {
        const vertex = indices[corner]
        result[written++] = vertex
        ring.push(vertex)
        recent.push(vertex)
        live[vertex]--
        if (time - cachedAt[vertex] > CACHE_SIZE)
          cachedAt[vertex] = time++
      }
    }

    // The oldest vertex that stays in the cache until all of its triangles are drawn is the best next center.
    let best = -1
    let bestAge = -1
    for (const vertex of ring) {
      if (!live[vertex])
        continue
      const age = time - cachedAt[vertex]
      const usefulAge = age + 2 * live[vertex] <= CACHE_SIZE ? age : 0
      if (usefulAge > bestAge) {
        best = vertex
        bestAge = usefulAge
      }
    }
    center = best >= 0 ? best : nextWithoutNeighbor()
  }
  return result
}

/** Tells whether the order of the triangles can change the picture, for example because they blend with each other. */
const dependsOnOrder = (material: Material) => material.transparent || !material.depthTest || !material.depthWrite

function canOrder({ index, groups, drawRange }: BufferGeometry) {
  if (!index || index.count % 3)
    return false
  // An outline uses all triangles again in a second group. A group with some of the triangles needs its own place.
  return drawRange.start === 0 && drawRange.count >= index.count
    && groups.every(({ start, count }) => start === 0 && count >= index.count)
}

/** Orders the triangles of each solid mesh of a loaded model. Models from many tools have a slow order. */
export function orderModelTriangles(model: Object3D): void {
  const usable = new Map<BufferGeometry, boolean>()
  model.traverse((object) => {
    if (!(object instanceof Mesh))
      return
    const geometry = object.geometry as BufferGeometry
    const isSolid = ![object.material].flat().some(dependsOnOrder)
    usable.set(geometry, isSolid && canOrder(geometry) && usable.get(geometry) !== false)
  })
  for (const [geometry, isUsable] of usable) {
    const { index } = geometry
    if (isUsable && index && (index.array instanceof Uint16Array || index.array instanceof Uint32Array))
      geometry.setIndex(new BufferAttribute(orderTriangles(index.array, geometry.getAttribute('position').count), 1))
  }
}
