import { describe, expect, it } from 'vitest'

import { isMaskTransparentAt } from './alpha-mask'

/** A mask of 4 by 4 pixels with one solid pixel. The row counts from the bottom. */
function maskWith(column: number, row: number) {
  const data = new Uint8Array(4 * 4 * 4)
  data[(row * 4 + column) * 4 + 3] = 255
  return { data, width: 4, height: 4 }
}

// The canvas is 10 times larger than the mask, and it does not start at the corner of the page.
const canvas = { left: 100, top: 50, width: 40, height: 40 }

describe('isMaskTransparentAt', () => {
  it('finds a solid pixel at its place on the page', () => {
    // Column 1 and the top row.
    const mask = maskWith(1, 3)
    expect(isMaskTransparentAt(mask, canvas, 115, 55, 0, 10)).toBe(false)
    expect(isMaskTransparentAt(mask, canvas, 115, 85, 0, 10)).toBe(true)
    expect(isMaskTransparentAt(mask, canvas, 135, 55, 0, 10)).toBe(true)
  })

  it('finds a solid pixel inside the radius only', () => {
    const mask = maskWith(0, 0)
    expect(isMaskTransparentAt(mask, canvas, 125, 85, 0, 10)).toBe(true)
    expect(isMaskTransparentAt(mask, canvas, 125, 85, 25, 10)).toBe(false)
    expect(isMaskTransparentAt(mask, canvas, 135, 55, 25, 10)).toBe(true)
  })

  it('reports a point outside the canvas as transparent', () => {
    expect(isMaskTransparentAt(maskWith(0, 0), canvas, 99, 85, 25, 10)).toBe(true)
  })
})
