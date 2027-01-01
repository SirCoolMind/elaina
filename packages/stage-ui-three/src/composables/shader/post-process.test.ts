import type { Camera, Scene, WebGLRenderer, WebGLRenderTarget } from 'three'

import { HalfFloatType, LinearFilter, RGBAFormat, Vector2 } from 'three'
import { describe, expect, it, vi } from 'vitest'

import {
  clampMultisampling,
  clampSaturation,
  resolveRenderTargetSize,
  StagePostProcess,
} from './post-process'

function createFakeRenderer(options: {
  width?: number
  height?: number
  pixelRatio?: number
  isWebGL2?: boolean
  maxSamples?: number
} = {}) {
  const width = options.width ?? 640
  const height = options.height ?? 360
  const pixelRatio = options.pixelRatio ?? 1
  const currentSize = new Vector2(Math.floor(width * pixelRatio), Math.floor(height * pixelRatio))
  let currentTarget: WebGLRenderTarget | null = null

  const renderer = {
    autoClear: true,
    capabilities: {
      isWebGL2: options.isWebGL2 ?? true,
      maxSamples: options.maxSamples ?? 4,
    },
    info: {
      autoReset: true,
      reset: vi.fn(),
    },
    getDrawingBufferSize: vi.fn((target: Vector2) => target.copy(currentSize)),
    getRenderTarget: vi.fn(() => currentTarget),
    setRenderTarget: vi.fn((target: WebGLRenderTarget | null) => {
      currentTarget = target
    }),
    clear: vi.fn(),
    render: vi.fn(),
  }

  return {
    renderer: renderer as unknown as WebGLRenderer,
    mock: renderer,
    setDrawingBufferSize: (w: number, h: number) => {
      currentSize.set(w, h)
    },
    setCurrentTarget: (target: WebGLRenderTarget | null) => {
      currentTarget = target
    },
  }
}

describe('clampMultisampling', () => {
  it('clamps samples to the hardware maximum', () => {
    expect(clampMultisampling(8, 4)).toBe(4)
  })

  it('floors fractional values and rejects negative or non-finite inputs', () => {
    expect(clampMultisampling(2.9, 4)).toBe(2)
    expect(clampMultisampling(-2, 4)).toBe(0)
    expect(clampMultisampling(Number.NaN, 4)).toBe(0)
    expect(clampMultisampling(4, 0)).toBe(0)
  })
})

describe('clampSaturation', () => {
  it('clamps values into [-1, 1] and defaults non-finite inputs to 0', () => {
    expect(clampSaturation(1.5)).toBe(1)
    expect(clampSaturation(-2)).toBe(-1)
    expect(clampSaturation(0.3)).toBe(0.3)
    expect(clampSaturation(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('resolveRenderTargetSize', () => {
  it('scales CSS dimensions by pixel ratio and floors to physical pixels', () => {
    expect(resolveRenderTargetSize(641, 361, 1.5)).toEqual({ width: 961, height: 541 })
  })

  it('returns null for zero, negative, or non-finite dimensions', () => {
    expect(resolveRenderTargetSize(0, 360, 1)).toBeNull()
    expect(resolveRenderTargetSize(640, -1, 1)).toBeNull()
    expect(resolveRenderTargetSize(640, 360, 0)).toBeNull()
    expect(resolveRenderTargetSize(Number.NaN, 360, 1)).toBeNull()
  })
})

describe('stagePostProcess', () => {
  it('creates one HalfFloat RGBA render target and forces 0 samples on WebGL1', () => {
    const { renderer, mock } = createFakeRenderer({ isWebGL2: false, maxSamples: 8 })
    const pass = new StagePostProcess(renderer, { width: 320, height: 180, pixelRatio: 2, samples: 4 })

    pass.render({} as Scene, {} as Camera)

    const target = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    expect(target.width).toBe(640)
    expect(target.height).toBe(360)
    expect(target.samples).toBe(0)
    expect(target.texture.type).toBe(HalfFloatType)
    expect(target.texture.format).toBe(RGBAFormat)
    expect(target.texture.minFilter).toBe(LinearFilter)
    expect(target.texture.magFilter).toBe(LinearFilter)
    expect(target.texture.generateMipmaps).toBe(false)
    expect(target.depthBuffer).toBe(true)
    expect(target.stencilBuffer).toBe(false)
    pass.dispose()
  })

  it('recreates the render target only when clamped multisampling changes', () => {
    const { renderer, mock } = createFakeRenderer({ isWebGL2: true, maxSamples: 4 })
    const pass = new StagePostProcess(renderer, { width: 640, height: 360, pixelRatio: 1, samples: 4 })

    pass.render({} as Scene, {} as Camera)
    const firstTarget = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    const disposeSpy = vi.spyOn(firstTarget, 'dispose')

    pass.setMultisampling(8)
    expect(disposeSpy).not.toHaveBeenCalled()

    pass.setMultisampling(2)
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    mock.setRenderTarget.mockClear()
    pass.render({} as Scene, {} as Camera)
    const nextTarget = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    expect(nextTarget).not.toBe(firstTarget)
    expect(nextTarget.samples).toBe(2)

    const quad = mock.render.mock.calls[1]?.[0] as { material: { uniforms: { tDiffuse: { value: unknown } } } }
    expect(quad.material.uniforms.tDiffuse.value).toBe(nextTarget.texture)
    pass.dispose()
  })

  it('resizes the target only when physical pixel dimensions change', () => {
    const { renderer, mock } = createFakeRenderer({ width: 640, height: 360, pixelRatio: 1 })
    const pass = new StagePostProcess(renderer, { width: 640, height: 360, pixelRatio: 1 })

    pass.render({} as Scene, {} as Camera)
    const target = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    const setSizeSpy = vi.spyOn(target, 'setSize')

    pass.setSize(640, 360, 1)
    expect(setSizeSpy).not.toHaveBeenCalled()

    pass.setSize(320, 180, 2)
    expect(setSizeSpy).not.toHaveBeenCalled()

    pass.setSize(800, 600, 1.5)
    expect(setSizeSpy).toHaveBeenCalledWith(1200, 900)
    pass.dispose()
  })

  it('syncs target size when renderer drawing buffer size drifts before render', () => {
    const { renderer, mock, setDrawingBufferSize } = createFakeRenderer({ width: 640, height: 360, pixelRatio: 1 })
    const pass = new StagePostProcess(renderer, { width: 640, height: 360, pixelRatio: 1 })

    setDrawingBufferSize(1280, 720)
    pass.render({} as Scene, {} as Camera)

    const target = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    expect(target.width).toBe(1280)
    expect(target.height).toBe(720)
    pass.dispose()
  })

  it('restores render target, autoClear, and info.autoReset even when scene rendering throws', () => {
    const { renderer, mock, setCurrentTarget } = createFakeRenderer()
    const previousTarget = { id: 99 } as unknown as WebGLRenderTarget
    setCurrentTarget(previousTarget)
    mock.autoClear = true
    mock.info.autoReset = true

    const pass = new StagePostProcess(renderer, { width: 640, height: 360, pixelRatio: 1 })
    mock.render.mockImplementationOnce(() => {
      throw new Error('draw failure')
    })

    expect(() => pass.render({} as Scene, {} as Camera)).toThrow('draw failure')
    expect(mock.info.reset).toHaveBeenCalledTimes(1)
    expect(mock.clear).toHaveBeenCalledWith(true, true, false)
    expect(mock.setRenderTarget).toHaveBeenLastCalledWith(previousTarget)
    expect(mock.autoClear).toBe(true)
    expect(mock.info.autoReset).toBe(true)
    pass.dispose()
  })

  it('updates saturation and tone-mapping uniforms and ignores calls after dispose', () => {
    const { renderer, mock } = createFakeRenderer()
    const pass = new StagePostProcess(renderer, { width: 640, height: 360, pixelRatio: 1 })

    pass.setSaturation(2)
    pass.setToneMapping(false, 1.4)
    pass.render({} as Scene, {} as Camera)

    const quad = mock.render.mock.calls[1]?.[0] as {
      material: {
        uniforms: {
          uSaturation: { value: number }
          uToneMappingEnabled: { value: boolean }
          uExposure: { value: number }
        }
      }
    }
    expect(quad.material.uniforms.uSaturation.value).toBe(1)
    expect(quad.material.uniforms.uToneMappingEnabled.value).toBe(false)
    expect(quad.material.uniforms.uExposure.value).toBe(1.4)

    const target = mock.setRenderTarget.mock.calls[0]?.[0] as WebGLRenderTarget
    const disposeSpy = vi.spyOn(target, 'dispose')

    pass.dispose()
    pass.dispose()
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    mock.render.mockClear()
    pass.setMultisampling(2)
    pass.setSize(800, 600, 1)
    pass.render({} as Scene, {} as Camera)
    expect(mock.render).not.toHaveBeenCalled()
  })
})
