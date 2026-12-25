import { MathUtils } from 'three'
import { describe, expect, it } from 'vitest'

import { resolveClosestDistance, resolveZoomLift } from './zoom-framing'

const modelSize = { x: 1, y: 1.6, z: 0.3 }
/** The hair ends at this height above the model origin. */
const hairTop = modelSize.y * 0.3

function viewAt(distance: number, fov: number) {
  const half = distance * Math.tan(MathUtils.degToRad(fov / 2))
  const center = resolveZoomLift(modelSize, distance, fov)
  return { top: center + half, bottom: center - half }
}

describe('zoom framing', () => {
  it('does not move a view that already shows the hair', () => {
    expect(resolveZoomLift(modelSize, 5, 40)).toBe(0)
  })

  it.each([20, 40, 80])('keeps the hair and the chin in view at each distance with a field of view of %i', (fov) => {
    const closest = resolveClosestDistance(modelSize, fov)
    for (const factor of [1, 1.2, 1.5, 2, 3]) {
      const view = viewAt(closest * factor, fov)
      expect(view.top).toBeGreaterThan(hairTop)
      // The chin of a typical model is 15% of the height below the hair.
      expect(view.bottom).toBeLessThan(hairTop - modelSize.y * 0.15)
    }
  })
})
