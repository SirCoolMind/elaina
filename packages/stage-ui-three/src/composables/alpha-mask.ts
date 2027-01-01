import type { WebGLRenderer } from 'three'

import { clamp } from 'es-toolkit/math'
import { shallowRef } from 'vue'

/** The longest side of a mask. A larger canvas is scaled down. */
const MAX_MASK_SIDE = 256
/** The shortest time between two copies. The model moves only a few pixels in this time. */
const COPY_INTERVAL_MS = 50
/** The copies stop this long after the last question, so a cursor that is far away costs nothing. */
const DEMAND_MS = 500
const NOT_COPIED: AlphaMaskCopyResult = Object.freeze({ copied: false, width: 0, height: 0 })

/** The alpha of one drawn frame. The rows start at the bottom, as WebGL writes them. */
export interface AlphaMask {
  /** RGBA bytes. */
  data: Uint8Array
  width: number
  height: number
}

export interface CanvasBox {
  left: number
  top: number
  width: number
  height: number
}

export interface AlphaMaskCopyResult {
  copied: boolean
  width: number
  height: number
}

export interface CanvasAlphaMaskOptions {
  /** Optional cached canvas bounds in CSS pixels. Falls back to `getBoundingClientRect` when omitted or empty. */
  getCanvasBox?: () => CanvasBox | undefined
}

/** Tells whether every pixel in a circle on the canvas is transparent. The point and the radius are in CSS pixels. */
export function isMaskTransparentAt(mask: AlphaMask, canvas: CanvasBox, clientX: number, clientY: number, radius: number, threshold: number): boolean {
  const x = clientX - canvas.left
  const y = clientY - canvas.top
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height)
    return true

  const scaleX = mask.width / canvas.width
  const scaleY = mask.height / canvas.height
  const centerX = Math.floor(x * scaleX)
  const centerY = Math.ceil(mask.height - y * scaleY) - 1
  const startX = clamp(centerX - Math.ceil(radius * scaleX), 0, mask.width - 1)
  const endX = clamp(centerX + Math.ceil(radius * scaleX), 0, mask.width - 1)
  const startY = clamp(centerY - Math.ceil(radius * scaleY), 0, mask.height - 1)
  const endY = clamp(centerY + Math.ceil(radius * scaleY), 0, mask.height - 1)

  for (let row = startY; row <= endY; row++) {
    for (let column = startX; column <= endX; column++) {
      if (((column - centerX) / scaleX) ** 2 + ((row - centerY) / scaleY) ** 2 > radius * radius)
        continue
      if (mask.data[(row * mask.width + column) * 4 + 3] >= threshold)
        return false
    }
  }
  return true
}

/**
 * Keeps the alpha of the drawn canvas in memory, so a cursor test needs no second draw of the scene.
 *
 * `copy` runs right after a frame is drawn. It scales the frame down on the graphics card and starts a read that does not
 * wait. A later `copy` collects the result. The canvas must have no antialiasing of its own, because WebGL
 * cannot scale such a buffer.
 */
export class CanvasAlphaMask {
  private readonly mask = shallowRef<AlphaMask>()
  private readonly gl: WebGL2RenderingContext
  private readonly canvas: HTMLCanvasElement
  private readonly getCanvasBox?: () => CanvasBox | undefined
  private readonly framebuffer: WebGLFramebuffer | null
  private readonly colorBuffer: WebGLRenderbuffer | null
  private readonly pixelBuffer: WebGLBuffer | null
  private readBuffer = new Uint8Array(0)
  private width = 0
  private height = 0
  private pending: WebGLSync | null = null
  private nextCopyAt = 0
  private demandUntil = 0
  private disposed = false

  constructor(renderer: WebGLRenderer, options: CanvasAlphaMaskOptions = {}) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    this.canvas = renderer.domElement
    this.getCanvasBox = options.getCanvasBox
    this.framebuffer = this.gl.createFramebuffer()
    this.colorBuffer = this.gl.createRenderbuffer()
    this.pixelBuffer = this.gl.createBuffer()
  }

  /** Reads the last mask. A computed value that calls this updates with each new mask. */
  isTransparentAt(clientX: number, clientY: number, radius: number, threshold: number): boolean {
    if (this.disposed)
      return true
    const mask = this.mask.value
    const box = this.readCanvasBox()
    if (clientX < box.left || clientY < box.top || clientX >= box.left + box.width || clientY >= box.top + box.height)
      return true
    this.demandUntil = performance.now() + DEMAND_MS
    return !mask || isMaskTransparentAt(mask, box, clientX, clientY, radius, threshold)
  }

  /** Call this in the same task as the draw. Later, the browser clears the canvas buffer. */
  copy(now: number): AlphaMaskCopyResult {
    if (this.disposed)
      return NOT_COPIED
    this.collect()
    if (this.pending || now < this.nextCopyAt || now > this.demandUntil || this.gl.isContextLost())
      return NOT_COPIED
    this.nextCopyAt = now + COPY_INTERVAL_MS

    const { gl } = this
    const { drawingBufferWidth: sourceWidth, drawingBufferHeight: sourceHeight } = gl
    if (!sourceWidth || !sourceHeight)
      return NOT_COPIED
    const scale = Math.min(1, MAX_MASK_SIDE / Math.max(sourceWidth, sourceHeight))
    this.resize(Math.max(1, Math.round(sourceWidth * scale)), Math.max(1, Math.round(sourceHeight * scale)))

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.framebuffer)
    gl.blitFramebuffer(0, 0, sourceWidth, sourceHeight, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.framebuffer)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer)
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    // Three.js keeps its own record of the bound framebuffer. After a draw to the canvas, that record is null.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.pending = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    return { copied: true, width: this.width, height: this.height }
  }

  dispose() {
    if (this.disposed)
      return
    this.disposed = true
    this.gl.deleteSync(this.pending)
    this.pending = null
    this.gl.deleteFramebuffer(this.framebuffer)
    this.gl.deleteRenderbuffer(this.colorBuffer)
    this.gl.deleteBuffer(this.pixelBuffer)
    this.readBuffer = new Uint8Array(0)
    this.mask.value = undefined
  }

  private readCanvasBox(): CanvasBox {
    const cached = this.getCanvasBox?.()
    if (cached && cached.width > 0 && cached.height > 0)
      return cached
    return this.canvas.getBoundingClientRect()
  }

  private collect() {
    if (this.disposed || this.gl.isContextLost()) {
      this.pending = null
      return
    }
    const { gl } = this
    if (!this.pending || gl.getSyncParameter(this.pending, gl.SYNC_STATUS) !== gl.SIGNALED)
      return
    gl.deleteSync(this.pending)
    this.pending = null
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer)
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.readBuffer)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    this.mask.value = { data: this.readBuffer, width: this.width, height: this.height }
  }

  private resize(width: number, height: number) {
    if (width === this.width && height === this.height)
      return
    this.width = width
    this.height = height
    this.readBuffer = new Uint8Array(width * height * 4)
    const { gl } = this
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.colorBuffer)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height)
    gl.bindRenderbuffer(gl.RENDERBUFFER, null)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.framebuffer)
    gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.colorBuffer)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pixelBuffer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 4, gl.STREAM_READ)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
  }
}
