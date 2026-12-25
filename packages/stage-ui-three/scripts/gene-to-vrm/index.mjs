/**
 * Converts the MMD model "Gene" to a VRM 1.0 file.
 *
 * Usage: `pnpm -F @proj-airi/stage-ui-three build:gene <folder of the unpacked Gene repository> [output file]`
 */

import process from 'node:process'

import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Matrix4, Quaternion, Vector3 } from 'three'

// NOTICE:
// The relative imports of this file keep their extension.
// Node.js runs this script without a bundler, and its ESM loader does not add extensions.
// Source/context: https://nodejs.org/api/esm.html#mandatory-file-extensions
// Removal condition: a bundler or a TypeScript runner starts this script.
/* eslint-disable no-restricted-syntax */
import { GlbBuilder } from './glb.mjs'
import { readPmx } from './pmx.mjs'
import { BLENDS_WITH_BLINK, CAPE_FRONT, CAPE_SHOULDER, CAPE_TARGET, COLLIDERS, CUSTOM_EXPRESSIONS, FINGERS, HIPS_POSITION, HUMANOID, MATERIALS, META, PERMANENT_MORPHS, PRESET_EXPRESSIONS, SCALE, SIDES, SPRINGS, SWINGING } from './profile.mjs'
/* eslint-enable no-restricted-syntax */

const [source, output] = process.argv.slice(2)
if (!source)
  throw new Error('Give the folder that contains Gene.pmx.')
// pnpm runs a script in the package folder. INIT_CWD is the folder of the user.
const fromUser = path => resolve(process.env.INIT_CWD ?? process.cwd(), path)
const sourceDirectory = fromUser(source)
const outputFile = output ? fromUser(output) : fileURLToPath(new URL('../../../stage-ui/src/assets/vrm/models/Gene/Gene.vrm', import.meta.url))

// The light model has the same shape as the normal model, with textures of 1024 pixels instead of 4096 pixels.
const pmxFile = join(sourceDirectory, 'Gene_light.pmx')
const model = readPmx(pmxFile)
const ONE = new Vector3(1, 1, 1)

/** PMX looks along -Z in a left-handed space. VRM 1.0 looks along +Z in a right-handed space. */
const toMeters = ([x, y, z]) => new Vector3(x, y, -z).multiplyScalar(SCALE)

const boneIndex = new Map(model.bones.map((bone, index) => [bone.name, index]))
function boneOf(name) {
  const index = boneIndex.get(name)
  if (index === undefined)
    throw new Error(`The model has no bone "${name}".`)
  return index
}
function morphOf(name) {
  const offsets = model.morphs.get(name)
  if (!offsets)
    throw new Error(`The model has no vertex morph "${name}".`)
  return offsets
}

const HIPS = boneOf('下半身')
const restPositions = model.bones.map(bone => toMeters(bone.position))
restPositions[HIPS] = toMeters(HIPS_POSITION)

const isSwinging = index => SWINGING.test(model.bones[index].name)

function sourceParent(index) {
  const { name, parent } = model.bones[index]
  if (index === HIPS)
    return -1
  if (name === '上半身' || name === '左足' || name === '右足')
    return HIPS
  return name === CAPE_SHOULDER ? boneOf('右肩') : parent
}

function isKept(index) {
  const { name, parent } = model.bones[index]
  if (HUMANOID[name] || name === CAPE_SHOULDER || name === CAPE_FRONT)
    return true
  if (!isSwinging(index))
    return false
  // Some chains start with two joints at one place. The second joint has no length, so its parent takes its weights.
  const isDoubled = isSwinging(parent) && restPositions[index].distanceTo(restPositions[parent]) < 1e-4
  return !isDoubled
}

/** The nearest bone of the VRM skeleton, from the bone itself to the root. */
function keptBone(index) {
  for (let current = index; current >= 0; current = sourceParent(current)) {
    if (isKept(current))
      return current
  }
  return HIPS
}

/** The front of the cape points to the elbow, so it and its children come after the bones of the arm. */
const AFTER_ARMS = 100

function order(index) {
  let steps = 0
  for (let current = index; current >= 0; current = sourceParent(current))
    steps += model.bones[current].name === CAPE_FRONT ? AFTER_ARMS : 1
  return steps
}

// Parents come before their children.
const bones = model.bones.map((_, index) => index).filter(isKept).sort((a, b) => order(a) - order(b) || a - b)
const parents = new Map(bones.map(index => [index, index === HIPS ? undefined : keptBone(sourceParent(index))]))
const nodeOf = new Map(bones.map((bone, node) => [bone, node]))

/** The direction in the T-pose from a bone to its target. The model comes in an A-pose. */
function createTPoseDirections() {
  const directions = new Map()
  const point = (from, target, direction) => directions.set(boneOf(from), { target: boneOf(target), direction })
  for (const [prefix, , sign] of SIDES) {
    const outward = new Vector3(sign, 0, 0)
    const thumb = new Vector3(sign, 0, 1).normalize()
    point(`${prefix}腕`, `${prefix}ひじ`, outward)
    point(`${prefix}ひじ`, `${prefix}手首`, outward)
    point(`${prefix}手首`, `${prefix}中指１`, outward)
    point(`${prefix}親指０`, `${prefix}親指１`, thumb)
    point(`${prefix}親指１`, `${prefix}親指２`, thumb)
    point(`${prefix}親指２`, `${prefix}親指先`, thumb)
    for (const [finger] of FINGERS) {
      point(`${prefix}${finger}１`, `${prefix}${finger}２`, outward)
      point(`${prefix}${finger}２`, `${prefix}${finger}３`, outward)
      point(`${prefix}${finger}３`, `${prefix}${finger}先`, outward)
    }
  }
  point(CAPE_SHOULDER, CAPE_TARGET, new Vector3(-1, 0, 0))
  return directions
}

/** Calculates where each bone is in the T-pose, and the matrix that moves the vertices of the bone there. */
function poseBones() {
  const directions = createTPoseDirections()
  const posed = new Map()
  for (const bone of bones) {
    const parent = posed.get(parents.get(bone))
    const position = restPositions[bone].clone()
    const rotation = new Quaternion()
    if (parent) {
      position.applyMatrix4(parent.matrix)
      rotation.copy(parent.rotation)
    }

    const turn = directions.get(bone)
    if (turn) {
      const current = restPositions[turn.target].clone().sub(restPositions[bone]).applyQuaternion(rotation).normalize()
      rotation.premultiply(new Quaternion().setFromUnitVectors(current, turn.direction))
    }
    else if (bone === boneOf(CAPE_FRONT)) {
      const target = boneOf(CAPE_TARGET)
      const before = restPositions[target].clone().sub(restPositions[bone]).normalize()
      const after = posed.get(target).position.clone().sub(position).normalize()
      rotation.setFromUnitVectors(before, after)
    }

    const matrix = new Matrix4().compose(position, rotation, ONE).multiply(new Matrix4().makeTranslation(restPositions[bone].clone().negate()))
    posed.set(bone, { position, rotation, matrix })
  }
  return posed
}

const posedBones = poseBones()
const positionOf = name => posedBones.get(boneOf(name)).position

/** Moves the vertices into the T-pose, and gives their weights to the bones of the VRM skeleton. */
function poseVertices() {
  for (const name of PERMANENT_MORPHS) {
    for (const { vertex, offset } of morphOf(name))
      offset.forEach((value, axis) => model.vertices[vertex].position[axis] += value)
  }

  return model.vertices.map((vertex) => {
    const weights = new Map()
    vertex.bones.forEach((bone, i) => {
      // The weight of an unused slot is 0, and its bone index can be -1.
      if (vertex.weights[i] > 0) {
        const kept = keptBone(bone)
        weights.set(kept, (weights.get(kept) ?? 0) + vertex.weights[i])
      }
    })
    const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
    const joints = [...weights].map(([bone, weight]) => ({ bone, weight: weight / total }))

    const elements = Array.from({ length: 16 }).fill(0)
    for (const { bone, weight } of joints)
      posedBones.get(bone).matrix.elements.forEach((value, i) => elements[i] += value * weight)
    const matrix = new Matrix4().fromArray(elements)
    const [x, y, z] = vertex.normal
    return {
      position: toMeters(vertex.position).applyMatrix4(matrix),
      normal: new Vector3(x, y, -z).transformDirection(matrix),
      uv: vertex.uv,
      joints,
      matrix,
    }
  })
}

const vertices = poseVertices()
const glb = new GlbBuilder('AIRI gene-to-vrm')

function writeSkeleton() {
  // The aim constraint of the front cape needs a bone whose -X axis points to the elbow. The other bones have no rotation.
  const capeFront = boneOf(CAPE_FRONT)
  const toElbow = positionOf(CAPE_TARGET).clone().sub(positionOf(CAPE_FRONT)).normalize()
  const capeRotation = new Quaternion().setFromUnitVectors(new Vector3(-1, 0, 0), toElbow)
  const worldMatrix = bone => new Matrix4().compose(posedBones.get(bone).position, bone === capeFront ? capeRotation : new Quaternion(), ONE)

  const inverseBindMatrices = new Float32Array(bones.length * 16)
  bones.forEach((bone, node) => {
    const { name } = model.bones[bone]
    const parent = parents.get(bone)
    const world = worldMatrix(bone)
    const local = parent === undefined ? world : worldMatrix(parent).invert().multiply(world)
    const translation = new Vector3()
    const rotation = new Quaternion()
    local.decompose(translation, rotation, new Vector3())
    const children = bones.filter(child => parents.get(child) === bone).map(child => nodeOf.get(child))
    const aims = name === CAPE_SHOULDER || name === CAPE_FRONT

    glb.add('nodes', {
      name: HUMANOID[name] ?? name,
      translation: translation.toArray(),
      rotation: rotation.toArray(),
      ...(children.length > 0 && { children }),
      ...(aims && { extensions: { VRMC_node_constraint: { specVersion: '1.0', constraint: { aim: { source: nodeOf.get(boneOf(CAPE_TARGET)), aimAxis: 'NegativeX', weight: 1 } } } } }),
    })
    inverseBindMatrices.set(world.clone().invert().elements, node * 16)
  })
  glb.json.scenes[0].nodes.push(glb.add('nodes', { name: 'Root', children: [nodeOf.get(HIPS)] }))
  glb.add('skins', { inverseBindMatrices: glb.accessor(inverseBindMatrices, 'MAT4'), joints: bones.map(bone => nodeOf.get(bone)), skeleton: nodeOf.get(HIPS) })
}

const textures = new Map()
function textureOf(index) {
  if (!textures.has(index)) {
    const name = model.textures[index].replaceAll('\\', '/')
    const png = readFileSync(join(dirname(pmxFile), name))
    // Byte 25 of a PNG file is the color type. The types 4 and 6 have an alpha channel.
    textures.set(index, { index: glb.texture(name, png), hasAlpha: png[25] === 4 || png[25] === 6 })
  }
  return textures.get(index)
}

function writeMaterial(material, look) {
  const texture = textureOf(material.texture)
  const outline = material.outline
    ? { outlineWidthMode: 'worldCoordinates', outlineWidthFactor: 0.0008, outlineColorFactor: look.outline, outlineLightingMixFactor: 0 }
    : { outlineWidthMode: 'none' }
  const alpha = look.overlay
    ? { alphaMode: 'BLEND' }
    : texture.hasAlpha ? { alphaMode: 'MASK', alphaCutoff: 0.5 } : { alphaMode: 'OPAQUE' }
  return glb.add('materials', {
    name: look.name,
    ...alpha,
    doubleSided: look.doubleSided ?? material.doubleSided,
    pbrMetallicRoughness: { baseColorFactor: material.color, baseColorTexture: { index: texture.index }, metallicFactor: 0, roughnessFactor: 0.9 },
    extensions: {
      KHR_materials_unlit: {},
      VRMC_materials_mtoon: {
        specVersion: '1.0',
        transparentWithZWrite: false,
        renderQueueOffsetNumber: look.overlay ? 1 : 0,
        shadeColorFactor: look.shade,
        shadeMultiplyTexture: { index: texture.index },
        shadingShiftFactor: look.shift,
        shadingToonyFactor: 0.9,
        giEqualizationFactor: 0.9,
        ...outline,
      },
    },
  })
}

/** Writes one mesh for each material. Returns the places of each morph, by its name. */
function writeMeshes() {
  const names = new Set([...Object.values(PRESET_EXPRESSIONS), ...Object.values(CUSTOM_EXPRESSIONS)].flatMap(Object.keys))
  const morphs = [...names].map(name => ({ name, offsets: new Map(morphOf(name).map(({ vertex, offset }) => [vertex, toMeters(offset)])) }))
  const places = new Map(morphs.map(({ name }) => [name, []]))

  let start = 0
  for (const material of model.materials) {
    const triangles = model.indices.slice(start, start + material.indexCount)
    start += material.indexCount
    const look = MATERIALS[material.name]
    if (!look)
      continue

    const used = [...new Set(triangles)]
    const local = new Map(used.map((vertex, i) => [vertex, i]))
    const positions = new Float32Array(used.length * 3)
    const normals = new Float32Array(used.length * 3)
    const uvs = new Float32Array(used.length * 2)
    const joints = new Uint16Array(used.length * 4)
    const weights = new Float32Array(used.length * 4)
    used.forEach((index, i) => {
      const vertex = vertices[index]
      vertex.position.toArray(positions, i * 3)
      vertex.normal.toArray(normals, i * 3)
      uvs.set(vertex.uv, i * 2)
      vertex.joints.forEach(({ bone, weight }, slot) => {
        joints[i * 4 + slot] = nodeOf.get(bone)
        weights[i * 4 + slot] = weight
      })
    })

    // The change from a left-handed space also turns the triangles around.
    const indices = new Uint32Array(triangles.length)
    for (let i = 0; i < triangles.length; i += 3)
      indices.set([triangles[i], triangles[i + 2], triangles[i + 1]].map(vertex => local.get(vertex)), i)

    const node = glb.json.nodes.length
    const targets = []
    const targetNames = []
    for (const { name, offsets } of morphs) {
      if (!used.some(vertex => offsets.has(vertex)))
        continue
      const deltas = new Float32Array(used.length * 3)
      used.forEach((index, i) => {
        const offset = offsets.get(index)
        if (offset) {
          const { matrix } = vertices[index]
          const origin = new Vector3().applyMatrix4(matrix)
          offset.clone().applyMatrix4(matrix).sub(origin).toArray(deltas, i * 3)
        }
      })
      places.get(name).push({ node, index: targets.length })
      targets.push({ POSITION: glb.accessor(deltas, 'VEC3') })
      targetNames.push(name)
    }

    const primitive = {
      attributes: {
        POSITION: glb.accessor(positions, 'VEC3'),
        NORMAL: glb.accessor(normals, 'VEC3'),
        TEXCOORD_0: glb.accessor(uvs, 'VEC2'),
        JOINTS_0: glb.accessor(joints, 'VEC4'),
        WEIGHTS_0: glb.accessor(weights, 'VEC4'),
      },
      indices: glb.accessor(indices, 'SCALAR'),
      material: writeMaterial(material, look),
      ...(targets.length > 0 && { targets }),
    }
    const mesh = glb.add('meshes', { name: look.name, extras: { targetNames }, primitives: [primitive] })
    glb.json.scenes[0].nodes.push(glb.add('nodes', { name: look.name, mesh, skin: 0 }))
  }
  return places
}

function createExpressions(expressions, places) {
  return Object.fromEntries(Object.entries(expressions).map(([name, morphs]) => [name, {
    isBinary: false,
    morphTargetBinds: Object.entries(morphs).flatMap(([morph, weight]) => places.get(morph).map(place => ({ ...place, weight }))),
    overrideBlink: BLENDS_WITH_BLINK.includes(name) ? 'blend' : 'none',
    overrideLookAt: 'none',
    overrideMouth: 'none',
  }]))
}

function createVrm(places) {
  const range = outputScale => ({ inputMaxValue: 60, outputScale })
  const eyes = toMeters([0, 17.9, -1]).sub(positionOf('頭'))
  return {
    specVersion: '1.0',
    meta: META,
    humanoid: { humanBones: Object.fromEntries(Object.entries(HUMANOID).map(([name, humanBone]) => [humanBone, { node: nodeOf.get(boneOf(name)) }])) },
    lookAt: {
      type: 'bone',
      offsetFromHeadBone: eyes.toArray(),
      rangeMapHorizontalInner: range(9),
      rangeMapHorizontalOuter: range(9),
      rangeMapVerticalDown: range(7),
      rangeMapVerticalUp: range(7),
    },
    expressions: { preset: createExpressions(PRESET_EXPRESSIONS, places), custom: createExpressions(CUSTOM_EXPRESSIONS, places) },
  }
}

function createSpringBones() {
  const colliders = COLLIDERS.map(({ bone, from, to, radius }) => {
    const local = point => (typeof point === 'string' ? positionOf(point).clone() : toMeters(point)).sub(positionOf(bone)).toArray()
    const shape = { offset: local(from), radius: radius * SCALE }
    return { node: nodeOf.get(boneOf(bone)), shape: to ? { capsule: { ...shape, tail: local(to) } } : { sphere: shape } }
  })
  const groups = [...new Set(COLLIDERS.map(({ group }) => group))]
  const colliderGroups = groups.map(name => ({ name, colliders: COLLIDERS.flatMap(({ group }, i) => group === name ? [i] : []) }))

  const roots = bones.filter(bone => isSwinging(bone) && !isSwinging(parents.get(bone)))
  const springs = roots.map((root) => {
    const chain = []
    for (let bone = root; bone !== undefined; bone = bones.find(child => parents.get(child) === chain.at(-1) && isSwinging(child)))
      chain.push(bone)
    const { name } = model.bones[root]
    const { stiffness, dragForce, gravityPower, hitRadius, touches } = SPRINGS.find(({ bones: pattern }) => pattern.test(name))
    return {
      name,
      joints: chain.map(bone => ({ node: nodeOf.get(bone), stiffness, dragForce, gravityPower, gravityDir: [0, -1, 0], hitRadius })),
      colliderGroups: touches.map(group => groups.indexOf(group)),
    }
  })
  return { specVersion: '1.0', colliders, colliderGroups, springs }
}

writeSkeleton()
const places = writeMeshes()
glb.json.extensionsUsed = ['KHR_materials_unlit', 'VRMC_vrm', 'VRMC_springBone', 'VRMC_node_constraint', 'VRMC_materials_mtoon']
glb.json.extensions = { VRMC_vrm: createVrm(places), VRMC_springBone: createSpringBones() }

const file = glb.build()
writeFileSync(outputFile, file)
console.info(`Wrote ${outputFile} (${(file.length / 1e6).toFixed(1)} MB).`)
