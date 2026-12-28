import type { VRM } from '@pixiv/three-vrm'

/** The hairstyles that a model can contain. Each one is a VRM expression that shows its meshes. */
const HAIR_SHAPE_EXPRESSIONS = {
  ponytail: 'hairPonytail',
  bun: 'hairBun',
  loose: 'hairLoose',
} as const

export type VrmHairShape = keyof typeof HAIR_SHAPE_EXPRESSIONS

export const VRM_HAIR_SHAPES = Object.keys(HAIR_SHAPE_EXPRESSIONS) as VrmHairShape[]

const HAIR_COLOR_EXPRESSIONS = {
  'brunette': 'hairBrunette',
  'dark-brown': 'hairDarkBrown',
  'black-brown': 'hairBlackBrown',
  'soft-black': 'hairSoftBlack',
  'caramel': 'hairCaramel',
  'honey-blonde': 'hairHoneyBlonde',
} as const

export type VrmHairColor = keyof typeof HAIR_COLOR_EXPRESSIONS

export const VRM_HAIR_COLORS = Object.keys(HAIR_COLOR_EXPRESSIONS) as VrmHairColor[]

export interface VrmHair {
  shape: VrmHairShape
  color: VrmHairColor
  /** From 0 (short) to 1 (long). The bun ignores it. */
  length: number
  /** From -1 (slim) to 1 (full). */
  volume: number
  /** How much the hair moves, from -1 (calm) to 1 (bouncy). */
  bounce: number
  /** From 0 to 1. */
  shortBangs: number
  /** From 0 to 1. */
  sweptBangs: number
  /** From 0 (short) to 1 (long). */
  faceLocks: number
  /** Loose strands at the ears and the neck. */
  looseStrands: boolean
  /** The ponytail lies over her right shoulder. The other shapes ignore it. */
  overShoulder: boolean
}

/** The name of the display model setting that holds a {@link VrmHair}, or `null` for the hair of the file. */
export const VRM_HAIR_SETTING = 'stage-ui-three.hair'

/** Bone names of the hair springs, for example `J_Pony_01`. */
const HAIR_BONE = /^(?:J_)?(?:Hair|PonyF?|Bun|Wisp|Wave|Lock)(?:_|$)/

/** Lists the hairstyles of a model from its expression names. A model without hair controls gives an empty list. */
export function vrmHairShapes(expressionNames: Iterable<string>): VrmHairShape[] {
  const names = new Set(expressionNames)
  return VRM_HAIR_SHAPES.filter(shape => names.has(HAIR_SHAPE_EXPRESSIONS[shape]))
}

/** The hair that a model shows when its file opens. A model with loose waves opens with them. */
export function defaultVrmHair(shapes: readonly VrmHairShape[]): VrmHair {
  const loose = shapes.includes('loose')
  return {
    shape: loose ? 'loose' : 'ponytail',
    color: loose ? 'black-brown' : 'brunette',
    length: 1,
    volume: 0,
    bounce: 0,
    shortBangs: 0,
    sweptBangs: 0,
    faceLocks: 1,
    looseStrands: true,
    overShoulder: false,
  }
}

/** Converts a hair setting to the weight of each hair expression. `null` gives zero weights, which show the hair of the file. */
export function vrmHairWeights(hair: VrmHair | null): Record<string, number> {
  const weights: Record<string, number> = {
    hairOverShoulder: hair?.shape === 'ponytail' && hair.overShoulder ? 1 : 0,
    hairNoLooseStrands: hair && !hair.looseStrands ? 1 : 0,
    hairShort: hair ? 1 - hair.length : 0,
    hairFuller: Math.max(hair?.volume ?? 0, 0),
    hairSlimmer: Math.max(-(hair?.volume ?? 0), 0),
    hairBangsShort: hair?.shortBangs ?? 0,
    hairBangsSwept: hair?.sweptBangs ?? 0,
    hairFaceLocksShort: hair ? 1 - hair.faceLocks : 0,
  }
  for (const shape of VRM_HAIR_SHAPES)
    weights[HAIR_SHAPE_EXPRESSIONS[shape]] = hair?.shape === shape ? 1 : 0
  for (const color of VRM_HAIR_COLORS)
    weights[HAIR_COLOR_EXPRESSIONS[color]] = hair?.color === color ? 1 : 0
  return weights
}

type SpringJoint = NonNullable<VRM['springBoneManager']>['joints'] extends Set<infer Joint> ? Joint : never

/** The stiffness in the file of each hair joint, because a new bounce starts from it. */
const fileStiffness = new WeakMap<SpringJoint, number>()

/** Shows a hair setting on a loaded model. A model without hair controls stays as it is. */
export function applyVrmHair(vrm: VRM, hair: VrmHair | null): void {
  const expressions = vrm.expressionManager
  if (!expressions || !vrmHairShapes(Object.keys(expressions.expressionMap)).length)
    return

  for (const [name, weight] of Object.entries(vrmHairWeights(hair)))
    expressions.setValue(name, weight)

  for (const joint of vrm.springBoneManager?.joints ?? []) {
    if (!HAIR_BONE.test(joint.bone.name))
      continue
    const stiffness = fileStiffness.get(joint) ?? joint.settings.stiffness
    fileStiffness.set(joint, stiffness)
    joint.settings.stiffness = stiffness / 2 ** (hair?.bounce ?? 0)
  }
}
