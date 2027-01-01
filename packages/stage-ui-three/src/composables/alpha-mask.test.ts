import type { WebGLRenderer } from 'three'

import { describe, expect, it, vi } from 'vitest'

import { CanvasAlphaMask, isMaskTransparentAt } from './alpha-mask'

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

function createMockRenderer(options?: {
  drawingBufferWidth?: number
  drawingBufferHeight?: number
  rect?: { left: number, top: number, right: number, bottom: number, width: number, height: number }
}) {
  const rect = options?.rect ?? { left: 0, top: 0, right: 1024, bottom: 512, width: 1024, height: 512 }
  let lost = false
  const sync = {} as WebGLSync
  const gl = {
    READ_FRAMEBUFFER: 0x8CA8,
    DRAW_FRAMEBUFFER: 0x8CA9,
    FRAMEBUFFER: 0x8D40,
    COLOR_ATTACHMENT0: 0x8CE0,
    RENDERBUFFER: 0x8D41,
    RGBA8: 0x8058,
    COLOR_BUFFER_BIT: 0x4000,
    NEAREST: 0x2600,
    PIXEL_PACK_BUFFER: 0x88EB,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    SYNC_STATUS: 0x9114,
    SIGNALED: 0x9119,
    STREAM_READ: 0x88E1,
    drawingBufferWidth: options?.drawingBufferWidth ?? 1024,
    drawingBufferHeight: options?.drawingBufferHeight ?? 512,
    createFramebuffer: vi.fn(() => ({} as WebGLFramebuffer)),
    createRenderbuffer: vi.fn(() => ({} as WebGLRenderbuffer)),
    createBuffer: vi.fn(() => ({} as WebGLBuffer)),
    bindRenderbuffer: vi.fn(),
    renderbufferStorage: vi.fn(),
    bindFramebuffer: vi.fn(),
    framebufferRenderbuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    blitFramebuffer: vi.fn(),
    readPixels: vi.fn(),
    fenceSync: vi.fn(() => sync),
    getSyncParameter: vi.fn(() => 0x9119),
    getBufferSubData: vi.fn(),
    flush: vi.fn(),
    deleteSync: vi.fn(),
    deleteFramebuffer: vi.fn(),
    deleteRenderbuffer: vi.fn(),
    deleteBuffer: vi.fn(),
    isContextLost: vi.fn(() => lost),
  }
  const getBoundingClientRect = vi.fn(() => rect)
  const renderer = {
    getContext: () => gl,
    domElement: { getBoundingClientRect },
  } as unknown as WebGLRenderer

  return {
    gl,
    renderer,
    getBoundingClientRect,
    setContextLost: (value: boolean) => {
      lost = value
    },
  }
}

describe('canvasAlphaMask', () => {
  it('caps the mask side at 256 and reuses the read buffer across copies', () => {
    const { gl, renderer } = createMockRenderer({ drawingBufferWidth: 1024, drawingBufferHeight: 512 })
    const mask = new CanvasAlphaMask(renderer)

    mask.isTransparentAt(10, 10, 0, 10)
    const now = performance.now()
    const first = mask.copy(now)
    expect(first).toEqual({ copied: true, width: 256, height: 128 })
    expect(mask.copy(now + 10)).toEqual({ copied: false, width: 0, height: 0 })

    const second = mask.copy(now + 60)
    expect(second).toEqual({ copied: true, width: 256, height: 128 })
    expect(gl.getBufferSubData).toHaveBeenCalledTimes(1)

    mask.copy(now + 120)
    expect(gl.getBufferSubData).toHaveBeenCalledTimes(2)
    const firstBuffer = gl.getBufferSubData.mock.calls[0][2]
    const secondBuffer = gl.getBufferSubData.mock.calls[1][2]
    expect(secondBuffer).toBe(firstBuffer)
    expect(firstBuffer.byteLength).toBe(256 * 128 * 4)
  })

  it('uses cached bounds when available and falls back when empty', () => {
    const { renderer, getBoundingClientRect } = createMockRenderer()
    let cached: { left: number, top: number, width: number, height: number } | undefined = {
      left: 50,
      top: 50,
      width: 100,
      height: 100,
    }
    const mask = new CanvasAlphaMask(renderer, { getCanvasBox: () => cached })

    expect(mask.isTransparentAt(60, 60, 0, 10)).toBe(true)
    expect(getBoundingClientRect).not.toHaveBeenCalled()

    cached = { left: 0, top: 0, width: 0, height: 0 }
    expect(mask.isTransparentAt(60, 60, 0, 10)).toBe(true)
    expect(getBoundingClientRect).toHaveBeenCalledTimes(1)
  })

  it('skips GL calls after dispose or context loss and disposes once', () => {
    const { gl, renderer, setContextLost } = createMockRenderer()
    const mask = new CanvasAlphaMask(renderer)
    mask.isTransparentAt(10, 10, 0, 10)

    const now = performance.now()
    expect(mask.copy(now)).toEqual({ copied: true, width: 256, height: 128 })

    setContextLost(true)
    expect(mask.copy(now + 60)).toEqual({ copied: false, width: 0, height: 0 })
    expect(gl.getSyncParameter).not.toHaveBeenCalled()

    mask.dispose()
    mask.dispose()
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1)
    expect(gl.deleteRenderbuffer).toHaveBeenCalledTimes(1)
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(1)
    expect(mask.copy(now + 120)).toEqual({ copied: false, width: 0, height: 0 })
  })
})
