import type { Camera, Scene, WebGLRenderer } from 'three'

import {
  BufferAttribute,
  BufferGeometry,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OrthographicCamera,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from 'three'

const DEFAULT_SATURATION = 0.3
const DEFAULT_EXPOSURE = 1

const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

const FULLSCREEN_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uSaturation;
uniform float uExposure;
uniform bool uToneMappingEnabled;
varying vec2 vUv;

// Khronos PBR Neutral tone mapping (matches Three.js NeutralToneMapping).
// Preserves midtones and skin hues while compressing HDR highlights above 0.76.
vec3 applyNeutralToneMapping(vec3 color, float exposure) {
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  color = max(color * exposure, vec3(0.0));
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < startCompression) {
    return color;
  }
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}

// Matches postprocessing HueSaturationEffect with hue = 0.
vec3 applySaturation(vec3 color, float saturation) {
  float average = (color.r + color.g + color.b) / 3.0;
  vec3 diff = average - color;
  if (saturation > 0.0) {
    color += diff * (1.0 - 1.0 / (1.001 - saturation));
  }
  else {
    color += diff * -saturation;
  }
  return color;
}

void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  vec3 color = max(texel.rgb, vec3(0.0));
  if (uToneMappingEnabled) {
    color = applyNeutralToneMapping(color, uExposure);
  }
  color = applySaturation(color, uSaturation);
  // Clamp RGB to [0, 1] before sRGB encoding so boosted channels cannot produce negative pow inputs.
  // Keep alpha intact for the transparent desktop window and CanvasAlphaMask blit.
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), clamp(texel.a, 0.0, 1.0));
  #include <colorspace_fragment>
}
`

export interface StagePostProcessOptions {
  /** Initial CSS pixel width of the canvas. */
  width: number
  /** Initial CSS pixel height of the canvas. */
  height: number
  /** Initial device pixel ratio or render scale. */
  pixelRatio: number
  /**
   * Requested MSAA sample count. Clamped to the WebGL2 hardware maximum, or 0 on WebGL1.
   * @default 0
   */
  samples?: number
  /**
   * HueSaturation-compatible saturation factor in [-1, 1], where 0 leaves color unchanged.
   * @default 0.3
   */
  saturation?: number
  /**
   * Enables Khronos PBR Neutral tone mapping before saturation and sRGB encoding.
   * @default true
   */
  toneMappingEnabled?: boolean
  /**
   * Linear exposure multiplier used when tone mapping is enabled.
   * @default 1
   */
  exposure?: number
}

export interface PhysicalSize {
  width: number
  height: number
}

/**
 * Clamps a requested MSAA sample count to the supported hardware range.
 *
 * @example
 * clampMultisampling(8, 4)
 * // => 4
 */
export function clampMultisampling(samples: number, maxSamples: number): number {
  if (!Number.isFinite(samples) || !Number.isFinite(maxSamples) || maxSamples <= 0)
    return 0
  return Math.min(Math.max(0, Math.floor(samples)), Math.floor(maxSamples))
}

/**
 * Clamps a saturation factor to [-1, 1] so the shader denominator never reaches zero.
 *
 * @example
 * clampSaturation(1.5)
 * // => 1
 */
export function clampSaturation(saturation: number): number {
  if (!Number.isFinite(saturation))
    return 0
  return Math.min(Math.max(saturation, -1), 1)
}

/**
 * Converts CSS dimensions and pixel ratio to physical render-target pixels.
 * Returns null when any input is non-finite or not positive.
 *
 * @example
 * resolveRenderTargetSize(640, 360, 1.5)
 * // => { width: 960, height: 540 }
 */
export function resolveRenderTargetSize(width: number, height: number, pixelRatio: number): PhysicalSize | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(pixelRatio))
    return null
  if (width <= 0 || height <= 0 || pixelRatio <= 0)
    return null
  return {
    width: Math.max(1, Math.floor(width * pixelRatio)),
    height: Math.max(1, Math.floor(height * pixelRatio)),
  }
}

function createFullscreenTriangleGeometry(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([
    -1,
    -1,
    0,
    3,
    -1,
    0,
    -1,
    3,
    0,
  ]), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array([
    0,
    0,
    2,
    0,
    0,
    2,
  ]), 2))
  return geometry
}

function createColorTarget(width: number, height: number, samples: number): WebGLRenderTarget {
  return new WebGLRenderTarget(width, height, {
    samples,
    type: HalfFloatType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    generateMipmaps: false,
  })
}

/**
 * Single-target post-processing pass for ThreeScene.
 *
 * Renders the scene into one HalfFloat RGBA render target (optionally multisampled),
 * then draws one fullscreen triangle straight to the canvas with Neutral tone mapping,
 * saturation adjustment, exact alpha preservation, and sRGB output encoding.
 *
 * Owns the render target, fullscreen geometry, and shader material until {@link dispose} runs.
 * Methods become no-ops after disposal.
 */
export class StagePostProcess {
  private readonly renderer: WebGLRenderer
  private readonly geometry: BufferGeometry
  private readonly material: ShaderMaterial
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>
  private readonly quadCamera: OrthographicCamera
  private readonly drawingBufferSize = new Vector2()
  private target: WebGLRenderTarget
  private pixelWidth: number
  private pixelHeight: number
  private samples: number
  private disposed = false

  constructor(renderer: WebGLRenderer, options: StagePostProcessOptions) {
    this.renderer = renderer
    const initialSize = resolveRenderTargetSize(options.width, options.height, options.pixelRatio) ?? { width: 1, height: 1 }
    this.pixelWidth = initialSize.width
    this.pixelHeight = initialSize.height
    this.samples = clampMultisampling(options.samples ?? 0, this.getMaxSamples())
    this.target = createColorTarget(this.pixelWidth, this.pixelHeight, this.samples)

    this.geometry = createFullscreenTriangleGeometry()
    this.material = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uSaturation: { value: clampSaturation(options.saturation ?? DEFAULT_SATURATION) },
        uExposure: { value: options.exposure ?? DEFAULT_EXPOSURE },
        uToneMappingEnabled: { value: options.toneMappingEnabled ?? true },
      },
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: FULLSCREEN_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
    })

    this.quad = new Mesh(this.geometry, this.material)
    this.quad.frustumCulled = false
    this.quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  }

  /** Resizes the offscreen target when the physical pixel dimensions change. */
  setSize(width: number, height: number, pixelRatio: number) {
    if (this.disposed)
      return
    const nextSize = resolveRenderTargetSize(width, height, pixelRatio)
    if (!nextSize)
      return
    this.resizePixels(nextSize.width, nextSize.height)
  }

  /** Updates MSAA sample count live. Recreates the render target only when the clamped count changes. */
  setMultisampling(samples: number) {
    if (this.disposed)
      return
    const nextSamples = clampMultisampling(samples, this.getMaxSamples())
    if (nextSamples === this.samples)
      return

    this.samples = nextSamples
    this.target.dispose()
    this.target = createColorTarget(this.pixelWidth, this.pixelHeight, this.samples)
    this.material.uniforms.tDiffuse.value = this.target.texture
  }

  /** Sets the HueSaturation-compatible saturation factor clamped to [-1, 1]. */
  setSaturation(saturation: number) {
    if (this.disposed)
      return
    this.material.uniforms.uSaturation.value = clampSaturation(saturation)
  }

  /** Enables or disables Neutral tone mapping and optionally updates its linear exposure. */
  setToneMapping(enabled: boolean, exposure?: number) {
    if (this.disposed)
      return
    this.material.uniforms.uToneMappingEnabled.value = enabled
    if (exposure !== undefined && Number.isFinite(exposure))
      this.material.uniforms.uExposure.value = Math.max(0, exposure)
  }

  /** Renders the scene into the single target and composites it directly to the screen buffer. */
  render(scene: Scene, camera: Camera) {
    if (this.disposed)
      return

    const bufferSize = this.renderer.getDrawingBufferSize(this.drawingBufferSize)
    if (bufferSize.x > 0 && bufferSize.y > 0)
      this.resizePixels(Math.floor(bufferSize.x), Math.floor(bufferSize.y))

    const prevTarget = this.renderer.getRenderTarget()
    const prevAutoClear = this.renderer.autoClear
    const prevAutoReset = this.renderer.info.autoReset

    // Keep renderer.info scoped to the scene draw plus the fullscreen pass instead of resetting before the blit.
    if (prevAutoReset)
      this.renderer.info.reset()

    try {
      this.renderer.autoClear = false
      this.renderer.info.autoReset = false

      this.renderer.setRenderTarget(this.target)
      this.renderer.clear(true, true, false)
      this.renderer.render(scene, camera)

      this.renderer.setRenderTarget(null)
      this.renderer.render(this.quad, this.quadCamera)
    }
    finally {
      this.renderer.setRenderTarget(prevTarget)
      this.renderer.autoClear = prevAutoClear
      this.renderer.info.autoReset = prevAutoReset
    }
  }

  /** Releases GPU resources owned by this pass. Safe to call more than once. */
  dispose() {
    if (this.disposed)
      return
    this.disposed = true
    this.target.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }

  private getMaxSamples(): number {
    if (!this.renderer.capabilities.isWebGL2)
      return 0
    return this.renderer.capabilities.maxSamples
  }

  private resizePixels(width: number, height: number) {
    if (width === this.pixelWidth && height === this.pixelHeight)
      return
    this.pixelWidth = width
    this.pixelHeight = height
    this.target.setSize(width, height)
  }
}
