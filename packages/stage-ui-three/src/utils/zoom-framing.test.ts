import { MathUtils } from 'three'
import { describe, expect, it } from 'vitest'

import { resolveCharacterView, resolveClosestDistance, resolveZoomLift } from './zoom-framing'

const modelSize = { x: 1, y: 1.6, z: 0.3 }
/** The hair ends at this height above the model origin. */
const hairTop = modelSize.y * 0.3

function viewAt(distance: number, fov: number) {
  const half = distance * Math.tan(MathUtils.degToRad(fov / 2))
  const center = resolveZoomLift(modelSize, distance, fov)
  return { top: center + half, bottom: center - half }
}

describe('zoom framing', () => {
  it('keeps the body in the center of a far view', () => {
    const view = viewAt(5, 40)
    const middle = (view.top + view.bottom) / 2
    expect(middle).toBeCloseTo(hairTop - modelSize.y / 2, 1)
  })

  it.each([20, 40, 80])('shows the whole body, the bust, or the head with a field of view of %i', (fov) => {
    const [full, bust, hair] = (['full', 'bust', 'hair'] as const).map(view => viewAt(resolveCharacterView(view, modelSize, fov).distance, fov))
    const feet = hairTop - modelSize.y
    const chin = hairTop - modelSize.y * 0.15

    for (const view of [full, bust, hair])
      expect(view.top).toBeGreaterThan(hairTop)
    expect(full.bottom).toBeLessThan(feet)
    expect(bust.bottom).toBeLessThan(chin)
    expect(bust.bottom).toBeGreaterThan(hairTop - modelSize.y * 0.5)
    expect(hair.bottom).toBeLessThan(chin)
    expect(hair.bottom).toBeGreaterThan(bust.bottom)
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
