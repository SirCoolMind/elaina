import { readFileSync } from 'node:fs'

const VERTEX_MORPH = 1

/** Reads primitive values of a PMX file one after the other. */
class PmxReader {
  constructor(file) {
    this.buffer = readFileSync(file)
    this.offset = 0
  }

  skip(bytes) {
    this.offset += bytes
    return this.offset - bytes
  }

  u8() {
    return this.buffer.readUInt8(this.skip(1))
  }

  u16() {
    return this.buffer.readUInt16LE(this.skip(2))
  }

  i32() {
    return this.buffer.readInt32LE(this.skip(4))
  }

  f32() {
    return this.buffer.readFloatLE(this.skip(4))
  }

  floats(count) {
    return Array.from({ length: count }, () => this.f32())
  }

  list(read) {
    return Array.from({ length: this.i32() }, read)
  }

  /** Reads an index into another list. The value -1 means that there is no entry. */
  index(size) {
    if (size === 1)
      return this.buffer.readInt8(this.skip(1))
    return size === 2 ? this.buffer.readInt16LE(this.skip(2)) : this.i32()
  }

  /** Vertex indices have no sign, because each one points to a vertex. */
  vertexIndex(size) {
    if (size === 1)
      return this.u8()
    return size === 2 ? this.u16() : this.i32()
  }

  text() {
    const length = this.i32()
    const start = this.skip(length)
    return this.buffer.toString(this.encoding, start, start + length)
  }
}

/**
 * Reads the parts of a PMX 2.0 model that a VRM file needs: vertices, materials, bones, and vertex morphs.
 *
 * It stops before the physics, because VRM spring bones replace them.
 */
export function readPmx(file) {
  const reader = new PmxReader(file)
  if (reader.buffer.toString('latin1', 0, 4) !== 'PMX ')
    throw new Error(`${file} is not a PMX model.`)
  reader.skip(8)

  const settings = Array.from({ length: reader.u8() }, () => reader.u8())
  const [encoding, extraUvs, vertexSize, textureSize, materialSize, boneSize, morphSize] = settings
  reader.encoding = encoding === 1 ? 'utf8' : 'utf16le'
  const bone = () => reader.index(boneSize)
  // The names and the comments of the model.
  for (let i = 0; i < 4; i++)
    reader.text()

  const vertices = reader.list(() => {
    const vertex = { position: reader.floats(3), normal: reader.floats(3), uv: reader.floats(2) }
    reader.floats(extraUvs * 4)
    const skinning = reader.u8()
    if (skinning === 0) {
      vertex.bones = [bone()]
      vertex.weights = [1]
    }
    else if (skinning === 1 || skinning === 3) {
      vertex.bones = [bone(), bone()]
      const weight = reader.f32()
      vertex.weights = [weight, 1 - weight]
      if (skinning === 3)
        reader.floats(9)
    }
    else {
      vertex.bones = [bone(), bone(), bone(), bone()]
      vertex.weights = reader.floats(4)
    }
    reader.f32()
    return vertex
  })

  const indices = reader.list(() => reader.vertexIndex(vertexSize))
  const textures = reader.list(() => reader.text())

  const materials = reader.list(() => {
    const material = { name: reader.text() }
    reader.text()
    material.color = reader.floats(4)
    reader.floats(7)
    const flags = reader.u8()
    material.doubleSided = (flags & 0x01) !== 0
    material.outline = (flags & 0x10) !== 0
    reader.floats(5)
    material.texture = reader.index(textureSize)
    reader.index(textureSize)
    reader.u8()
    if (reader.u8() === 1)
      reader.u8()
    else
      reader.index(textureSize)
    reader.text()
    material.indexCount = reader.i32()
    return material
  })

  const bones = reader.list(() => {
    const entry = { name: reader.text() }
    reader.text()
    entry.position = reader.floats(3)
    entry.parent = bone()
    reader.i32()
    const flags = reader.u16()
    if (flags & 0x0001)
      bone()
    else
      reader.floats(3)
    if (flags & 0x0300) {
      bone()
      reader.f32()
    }
    if (flags & 0x0400)
      reader.floats(3)
    if (flags & 0x0800)
      reader.floats(6)
    if (flags & 0x2000)
      reader.i32()
    if (flags & 0x0020) {
      bone()
      reader.i32()
      reader.f32()
      reader.list(() => {
        bone()
        if (reader.u8() === 1)
          reader.floats(6)
      })
    }
    return entry
  })

  const morphs = new Map()
  reader.list(() => {
    const name = reader.text()
    reader.text()
    reader.u8()
    const type = reader.u8()
    const offsets = reader.list(() => {
      switch (type) {
        case 0:
        case 9:
          reader.index(morphSize)
          return reader.f32()
        case VERTEX_MORPH:
          return { vertex: reader.vertexIndex(vertexSize), offset: reader.floats(3) }
        case 2:
          bone()
          return reader.floats(7)
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
          reader.vertexIndex(vertexSize)
          return reader.floats(4)
        case 8:
          reader.index(materialSize)
          reader.u8()
          return reader.floats(28)
        default:
          throw new Error(`The morph "${name}" has the unknown type ${type}.`)
      }
    })
    if (type === VERTEX_MORPH)
      morphs.set(name, offsets)
  })

  return { vertices, indices, textures, materials, bones, morphs }
}
