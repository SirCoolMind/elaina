import { describe, expect, it } from 'vitest'

import { hasKtx2Alpha, hasPngAlpha, isGlbImageOpaque } from './opaque-mask'

const KTX2_HEADER = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]

function makeKtx2(colorModel: number, channelIds: number[]): Uint8Array {
  const descriptorBlockSize = 24 + channelIds.length * 16
  const dfdByteOffset = 80
  const dfdByteLength = 4 + descriptorBlockSize
  const bytes = new Uint8Array(dfdByteOffset + dfdByteLength)
  const view = new DataView(bytes.buffer)
  bytes.set(KTX2_HEADER, 0)
  view.setUint32(48, dfdByteOffset, true)
  view.setUint32(52, dfdByteLength, true)
  view.setUint32(dfdByteOffset, dfdByteLength, true)
  const blockOffset = dfdByteOffset + 4
  view.setUint16(blockOffset + 6, descriptorBlockSize, true)
  bytes[blockOffset + 8] = colorModel
  for (let i = 0; i < channelIds.length; i++)
    bytes[blockOffset + 24 + i * 16 + 3] = channelIds[i]
  return bytes
}

const PNG_HEADER = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]

function makeChunk(type: string, data: Uint8Array = new Uint8Array()): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i++)
    chunk[4 + i] = type.charCodeAt(i)
  chunk.set(data, 8)
  return chunk
}

function makeIhdr(colorType: number): Uint8Array {
  const data = new Uint8Array(13)
  const view = new DataView(data.buffer)
  view.setUint32(0, 1, false)
  view.setUint32(4, 1, false)
  data[8] = 8
  data[9] = colorType
  return makeChunk('IHDR', data)
}

function makePng(chunks: Uint8Array[]): Uint8Array {
  const totalLength = PNG_HEADER.length + chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const bytes = new Uint8Array(totalLength)
  bytes.set(PNG_HEADER, 0)
  let offset = PNG_HEADER.length
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

describe('hasPngAlpha', () => {
  it('treats RGB and grayscale PNGs without tRNS as opaque', () => {
    const rgb = makePng([makeIhdr(2), makeChunk('IDAT'), makeChunk('IEND')])
    const grayscale = makePng([makeIhdr(0), makeChunk('IDAT'), makeChunk('IEND')])

    expect(hasPngAlpha(rgb)).toBe(false)
    expect(hasPngAlpha(grayscale)).toBe(false)
  })

  it('detects alpha channels in indexed, grayscale+alpha, and RGBA PNGs', () => {
    expect(hasPngAlpha(makePng([makeIhdr(3), makeChunk('IDAT'), makeChunk('IEND')]))).toBe(true)
    expect(hasPngAlpha(makePng([makeIhdr(4), makeChunk('IDAT'), makeChunk('IEND')]))).toBe(true)
    expect(hasPngAlpha(makePng([makeIhdr(6), makeChunk('IDAT'), makeChunk('IEND')]))).toBe(true)
  })

  it('treats tRNS before IDAT as transparent and ignores tRNS after IDAT', () => {
    const trnsBefore = makePng([makeIhdr(2), makeChunk('tRNS', new Uint8Array(6)), makeChunk('IDAT'), makeChunk('IEND')])
    const trnsAfter = makePng([makeIhdr(2), makeChunk('IDAT'), makeChunk('tRNS', new Uint8Array(6)), makeChunk('IEND')])

    expect(hasPngAlpha(trnsBefore)).toBe(true)
    expect(hasPngAlpha(trnsAfter)).toBe(false)
  })

  it('falls back to true for truncated or invalid buffers', () => {
    const truncatedIdat = makePng([makeIhdr(2), makeChunk('IDAT', new Uint8Array(4))]).slice(0, -1)
    const truncatedIhdr = makePng([makeIhdr(2)]).slice(0, -1)

    expect(hasPngAlpha(new Uint8Array())).toBe(true)
    expect(hasPngAlpha(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBe(true)
    expect(hasPngAlpha(truncatedIhdr)).toBe(true)
    expect(hasPngAlpha(truncatedIdat)).toBe(true)
    expect(hasPngAlpha(makePng([makeIhdr(2), makeChunk('IEND')]))).toBe(true)
  })
})

describe('hasKtx2Alpha', () => {
  it('treats UASTC RGB and ETC1S without alpha sample as opaque', () => {
    const uastcRgb = makeKtx2(166, [0])
    const etc1sRgb = makeKtx2(163, [0])

    expect(hasKtx2Alpha(uastcRgb)).toBe(false)
    expect(hasKtx2Alpha(etc1sRgb)).toBe(false)
  })

  it('detects alpha in UASTC RGBA and ETC1S with alpha sample', () => {
    const uastcRgba = makeKtx2(166, [3])
    const etc1sRgba = makeKtx2(163, [0, 15])

    expect(hasKtx2Alpha(uastcRgba)).toBe(true)
    expect(hasKtx2Alpha(etc1sRgba)).toBe(true)
  })

  it('falls back to true for truncated or invalid KTX2 buffers', () => {
    expect(hasKtx2Alpha(new Uint8Array())).toBe(true)
    expect(hasKtx2Alpha(new Uint8Array(80))).toBe(true)
    expect(hasKtx2Alpha(makeKtx2(166, [0]).slice(0, -1))).toBe(true)
    expect(hasKtx2Alpha(makeKtx2(99, [0]))).toBe(true)
  })
})

describe('isGlbImageOpaque', () => {
  it('accepts JPEG, opaque PNG, and opaque KTX2 images and rejects other formats conservatively', () => {
    const opaqueRgb = makePng([makeIhdr(2), makeChunk('IDAT'), makeChunk('IEND')])
    const rgba = makePng([makeIhdr(6), makeChunk('IDAT'), makeChunk('IEND')])
    const uastcRgb = makeKtx2(166, [0])
    const uastcRgba = makeKtx2(166, [3])

    expect(isGlbImageOpaque('image/jpeg', undefined)).toBe(true)
    expect(isGlbImageOpaque('image/png', opaqueRgb)).toBe(true)
    expect(isGlbImageOpaque('image/png', rgba)).toBe(false)
    expect(isGlbImageOpaque('image/png', undefined)).toBe(false)
    expect(isGlbImageOpaque('image/ktx2', uastcRgb)).toBe(true)
    expect(isGlbImageOpaque('image/ktx2', uastcRgba)).toBe(false)
    expect(isGlbImageOpaque('image/ktx2', undefined)).toBe(false)
    expect(isGlbImageOpaque('image/webp', opaqueRgb)).toBe(false)
    expect(isGlbImageOpaque(undefined, opaqueRgb)).toBe(false)
  })
})
