/** Material `userData` key preserving glTF `alphaCutoff` after `alphaTest` is cleared for opaque textures. */
export const OPAQUE_ALPHA_CUTOFF_KEY = '__airiOpaqueAlphaCutoff'

const PNG_SIGNATURE = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]

/**
 * Checks whether a PNG buffer can contain transparent pixels.
 * Only grayscale (`0`) and RGB (`2`) images without a `tRNS` chunk before `IDAT` are guaranteed opaque.
 * Invalid or truncated inputs return `true` so alpha testing remains enabled conservatively.
 */
export function hasPngAlpha(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length)
    return true

  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i])
      return true
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = PNG_SIGNATURE.length
  let sawIhdr = false

  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    const nextOffset = dataEnd + 4

    if (dataEnd > bytes.length || nextOffset > bytes.length)
      return true

    if (!sawIhdr) {
      if (type !== 'IHDR' || length < 13)
        return true

      // Color type sits at offset 9 in IHDR: width (4), height (4), bit depth (1), color type (1).
      const colorType = bytes[dataStart + 9]
      if (colorType !== 0 && colorType !== 2)
        return true

      sawIhdr = true
    }
    else if (type === 'tRNS') {
      return true
    }
    else if (type === 'IDAT') {
      return false
    }
    else if (type === 'IEND') {
      return true
    }

    offset = nextOffset
  }

  return true
}

const KTX2_SIGNATURE = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]
const KTX2_HEADER_LENGTH = 80
const KTX2_COLOR_MODEL_ETC1S = 163
const KTX2_COLOR_MODEL_UASTC = 166
const KTX2_CHANNEL_RGB = 0
const KTX2_CHANNEL_ALPHA = 15

/**
 * Checks whether a KTX2 BasisU buffer carries an alpha channel.
 * Only ETC1S without an alpha sample and single-sample UASTC RGB are guaranteed opaque.
 * Invalid, truncated, or other formats return `true` so alpha testing stays enabled conservatively.
 */
export function hasKtx2Alpha(bytes: Uint8Array): boolean {
  if (bytes.length < KTX2_HEADER_LENGTH)
    return true

  for (let i = 0; i < KTX2_SIGNATURE.length; i++) {
    if (bytes[i] !== KTX2_SIGNATURE[i])
      return true
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const dfdByteOffset = view.getUint32(48, true)
  const dfdByteLength = view.getUint32(52, true)
  if (dfdByteLength < 28 || dfdByteOffset + dfdByteLength > bytes.length)
    return true

  // Basic DFD block starts after the 4-byte dfdTotalSize field.
  const blockOffset = dfdByteOffset + 4
  const descriptorBlockSize = view.getUint16(blockOffset + 6, true)
  if (descriptorBlockSize < 24 || blockOffset + descriptorBlockSize > dfdByteOffset + dfdByteLength)
    return true

  const sampleByteLength = descriptorBlockSize - 24
  if (sampleByteLength % 16 !== 0)
    return true

  const sampleCount = sampleByteLength / 16
  if (sampleCount < 1)
    return true

  const colorModel = bytes[blockOffset + 8]
  if (colorModel === KTX2_COLOR_MODEL_ETC1S) {
    for (let i = 0; i < sampleCount; i++) {
      const channelId = bytes[blockOffset + 24 + i * 16 + 3] & 0x0F
      if (channelId === KTX2_CHANNEL_ALPHA)
        return true
    }
    return false
  }

  if (colorModel === KTX2_COLOR_MODEL_UASTC) {
    const firstChannelId = bytes[blockOffset + 24 + 3] & 0x0F
    return sampleCount !== 1 || firstChannelId !== KTX2_CHANNEL_RGB
  }

  return true
}

/**
 * Checks whether an embedded glTF image is guaranteed to have no alpha channel.
 * Formats other than JPEG, opaque PNG, and opaque BasisU KTX2 return `false` conservatively.
 */
export function isGlbImageOpaque(mimeType: string | undefined, bytes: Uint8Array | undefined): boolean {
  if (mimeType === 'image/jpeg')
    return true
  if (mimeType === 'image/png' && bytes)
    return !hasPngAlpha(bytes)
  if (mimeType === 'image/ktx2' && bytes)
    return !hasKtx2Alpha(bytes)
  return false
}
