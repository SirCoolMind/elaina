import { Buffer } from 'node:buffer'

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const VERTEX_TARGET = 34962
const INDEX_TARGET = 34963

function componentType(values) {
  if (values instanceof Float32Array)
    return 5126
  return values instanceof Uint16Array ? 5123 : 5125
}

const align = length => (4 - length % 4) % 4

/** Collects the parts of one glTF document and writes them as a binary glTF file. */
export class GlbBuilder {
  constructor(generator) {
    this.chunks = []
    this.length = 0
    this.json = {
      asset: { version: '2.0', generator },
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      skins: [],
      materials: [],
      textures: [],
      images: [],
      samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
      accessors: [],
      bufferViews: [],
    }
  }

  /** Adds an entry to a list of the document, and returns its index. */
  add(list, entry) {
    this.json[list].push(entry)
    return this.json[list].length - 1
  }

  view(bytes, target) {
    const padding = align(this.length)
    this.chunks.push(Buffer.alloc(padding), bytes)
    this.length += padding + bytes.length
    return this.add('bufferViews', { buffer: 0, byteOffset: this.length - bytes.length, byteLength: bytes.length, target })
  }

  accessor(values, type) {
    const size = COMPONENTS[type]
    const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength)
    const target = type === 'MAT4' ? undefined : type === 'SCALAR' ? INDEX_TARGET : VERTEX_TARGET
    const accessor = { bufferView: this.view(bytes, target), componentType: componentType(values), count: values.length / size, type }
    // glTF needs the bounds of positions. They cost little for the other vectors.
    if (type === 'VEC3') {
      accessor.min = [Infinity, Infinity, Infinity]
      accessor.max = [-Infinity, -Infinity, -Infinity]
      values.forEach((value, i) => {
        accessor.min[i % size] = Math.min(accessor.min[i % size], value)
        accessor.max[i % size] = Math.max(accessor.max[i % size], value)
      })
    }
    return this.add('accessors', accessor)
  }

  texture(name, png) {
    const source = this.add('images', { name, mimeType: 'image/png', bufferView: this.view(png) })
    return this.add('textures', { sampler: 0, source })
  }

  build() {
    const binary = Buffer.concat([...this.chunks, Buffer.alloc(align(this.length))])
    const text = Buffer.from(JSON.stringify({ ...this.json, buffers: [{ byteLength: binary.length }] }))
    const json = Buffer.concat([text, Buffer.alloc(align(text.length), ' ')])

    const header = Buffer.alloc(20)
    header.write('glTF', 0)
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(28 + json.length + binary.length, 8)
    header.writeUInt32LE(json.length, 12)
    header.write('JSON', 16)
    const binaryHeader = Buffer.alloc(8)
    binaryHeader.writeUInt32LE(binary.length, 0)
    binaryHeader.write('BIN\0', 4)
    return Buffer.concat([header, json, binaryHeader, binary])
  }
}
