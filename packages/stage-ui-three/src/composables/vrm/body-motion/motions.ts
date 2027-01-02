import type { ArmPose } from './arm-pose'

/** Rotations in radians in the VRM 1.0 model space. X leans forward, Y turns to the left of the character, and Z tilts to the right of the character. */
export interface BodyOffsets {
  spineX: number
  spineY: number
  spineZ: number
  headX: number
  headY: number
  headZ: number
  /** Lifts both shoulders. */
  shoulders: number
  /** Moves the weight sideways while the feet stay in place. */
  weight: number
  /** Bends the knees while the feet stay in place. */
  crouch: number
  /** Lifts the whole body. The value is a share of the leg length. */
  lift: number
  /** Turns the gaze in degrees, on top of the gaze target. Positive X looks down. Most models turn the eyes by about a tenth of it. */
  eyeX: number
  eyeY: number
  /** Narrows the eyes. 0 is open and 1 is closed. */
  eyelids: number
}

export interface MotionFrame {
  /** An arm without a pose keeps the last quiet pose. */
  left?: ArmPose
  right?: ArmPose
  body?: Partial<BodyOffsets>
}

/** A direction in radians, relative to the front of the character. */
export interface BodyAim {
  /** Positive is to the left of the character. */
  turn: number
  /** Positive is down. */
  nod: number
  /** How far a pointing hand goes, in arm lengths. A close camera needs a bent arm. */
  reach?: number
}

export interface MotionDefinition {
  /** Seconds. A motion without a duration continues until another motion replaces it. */
  duration?: number
  /** The second where a held motion freezes. Without it, a held motion keeps moving until something ends it. */
  holdAt?: number
  /** The VRM expression that plays with the motion. */
  expression?: 'happy' | 'sad' | 'angry' | 'surprised' | 'relaxed'
  /** Returns the pose after `seconds` of the motion. `aim` is the direction of the thing that she watches. */
  sample: (seconds: number, aim?: BodyAim) => MotionFrame
}

const TAU = Math.PI * 2
const wave = (seconds: number, hertz: number, phase = 0) => Math.sin(seconds * hertz * TAU + phase)
/** Repeated hops: 0 on the floor and 1 in the air. */
const hop = (seconds: number, hertz: number) => Math.max(0, Math.sin(seconds * hertz * TAU))
/** The knee bend before and after each hop. */
const landing = (seconds: number, hertz: number) => Math.max(0, -Math.sin(seconds * hertz * TAU))
/** Rises from 0 to 1 between `from` and `to` seconds. */
function ramp(seconds: number, from: number, to: number) {
  const progress = Math.min(1, Math.max(0, (seconds - from) / (to - from)))
  return progress * progress * (3 - 2 * progress)
}

const handAtChest: ArmPose = { hand: [-0.06, -0.38, 0.46], elbow: [1, -0.7, -0.3], fingers: [-0.9, 0.42, 0.05], palm: [-0.25, -0.3, -1], shape: 'relaxed' }
const handLowFront: ArmPose = { hand: [-0.04, -0.64, 0.54], elbow: [1, 0, -0.5], fingers: [-0.85, -0.5, 0.1], palm: [-0.2, 0, -1], shape: 'relaxed' }
// Folded hands need space for wide sleeves, so the right hand stays in front of the left hand.
const foldedAtChest = { left: { ...handAtChest, hand: [-0.04, -0.44, 0.44] }, right: { ...handAtChest, hand: [-0.02, -0.36, 0.64] } } satisfies MotionFrame
const foldedLow = { left: { ...handLowFront, hand: [-0.04, -0.64, 0.5] }, right: { ...handLowFront, hand: [-0.02, -0.58, 0.68] } } satisfies MotionFrame
const handOnHip: ArmPose = { hand: [0.12, -0.72, 0.06], elbow: [1, 0, -0.7], fingers: [-0.75, -0.5, 0.45], palm: [-0.5, -0.6, -0.4], shape: 'fist' }
export const handAtSide: ArmPose = { hand: [0.44, -0.84, 0.12], elbow: [0.5, 0, -1], fingers: [0.45, -0.85, 0.25], palm: [-1, 0, 0], shape: 'relaxed' }

const FULL_REACH = 0.82

/** She points at the thing that she watches, and bounces a little. */
function pointWith(side: 'left' | 'right') {
  return (t: number, aim: BodyAim = { turn: 0, nod: 0 }): MotionFrame => {
    const outward = side === 'left' ? 1 : -1
    // The arm does not cross the chest, and it does not go behind the back.
    const turn = Math.min(1.35, Math.max(0.1, aim.turn * outward * 1.2))
    const nod = Math.min(0.6, Math.max(-1.1, aim.nod))
    const direction: ArmPose['fingers'] = [Math.sin(turn) * Math.cos(nod), -Math.sin(nod), Math.cos(turn) * Math.cos(nod)]
    const straight = aim.reach ?? FULL_REACH
    const reach = straight + wave(t, 1.5) * 0.05
    // A close camera sees only the space in front of her, so the hand stays there and the finger points out of the view.
    const bent = Math.min(1, (FULL_REACH - straight) / 0.35)
    const near: ArmPose['hand'] = [-0.12 + direction[0] * 0.12, 0.02 + direction[1] * 0.2 + wave(t, 1.5) * 0.02, 0.45]
    const hand: ArmPose['hand'] = [0, 1, 2].map(axis => direction[axis] * reach * (1 - bent) + near[axis] * bent) as ArmPose['hand']
    const arm: ArmPose = { hand, elbow: [0.5, -1, 0], fingers: direction, palm: [-0.6, -0.8, 0], shape: 'point' }
    const body: MotionFrame['body'] = { headZ: outward * -0.12 + wave(t, 0.75) * 0.05, spineZ: outward * -0.04, crouch: landing(t, 1.5) * 0.06, lift: hop(t, 1.5) * 0.014 }
    return side === 'left' ? { left: arm, right: handAtChest, body } : { right: arm, left: handAtChest, body }
  }
}

export const VRM_BODY_MOTIONS = {
  greet: {
    duration: 3,
    expression: 'happy',
    sample: t => ({
      right: { hand: [0.3 + wave(t, 1.7) * 0.07, 0.36, 0.4], elbow: [0.8, -1, -0.1], fingers: [wave(t, 1.7) * 0.4 + 0.1, 1, 0.05], palm: [0, 0, 1], shape: 'open' },
      left: handAtChest,
      body: { headZ: 0.2 + wave(t, 0.85) * 0.05, spineZ: 0.06, weight: wave(t, 0.85) * 0.04, lift: hop(t, 1.7) * 0.012 },
    }),
  },
  happy: {
    duration: 3,
    expression: 'happy',
    sample: (t) => {
      const clasp: ArmPose = { hand: [-0.24, -0.22 + wave(t, 1.6) * 0.02, 0.5], elbow: [1, -0.7, 0], fingers: [-0.45, 0.85, 0.1], palm: [-1, -0.3, -0.2], shape: 'cup' }
      return { left: clasp, right: clasp, body: { headZ: wave(t, 0.8) * 0.2, spineZ: wave(t, 0.8) * 0.07, weight: wave(t, 0.8) * 0.05, headX: -0.05, crouch: landing(t, 1.6) * 0.1, lift: hop(t, 1.6) * 0.02 } }
    },
  },
  excited: {
    duration: 2.8,
    expression: 'happy',
    sample: (t) => {
      const raised: ArmPose = { hand: [0.36, 0.5 + hop(t, 2) * 0.08, 0.3], elbow: [1, -0.6, 0], fingers: [0.15, 1, 0.1], palm: [-0.3, 0, 1], shape: 'open' }
      return { left: raised, right: raised, body: { headX: -0.12, headZ: wave(t, 1) * 0.12, spineX: -0.04, spineZ: wave(t, 1) * 0.05, crouch: landing(t, 2) * 0.28, lift: hop(t, 2) * 0.07 } }
    },
  },
  starstruck: {
    duration: 3,
    expression: 'happy',
    sample: (t) => {
      // She gasps with her hands at her chin first, and then she hops.
      const joy = ramp(t, 0.35, 0.7)
      const hands: ArmPose = { hand: [-0.12, -0.08 + hop(t, 2) * 0.05 * joy, 0.42], elbow: [1, -0.8, -0.1], fingers: [-0.3, 1, 0], palm: [-0.9, 0, -0.3], shape: 'fist' }
      return { left: hands, right: hands, body: { spineX: -0.04, headZ: wave(t, 1) * 0.1 * joy, spineZ: wave(t, 1) * 0.05 * joy, shoulders: 0.08, crouch: landing(t, 2) * 0.25 * joy, lift: hop(t, 2) * 0.07 * joy } }
    },
  },
  pointLeft: { duration: 3, expression: 'happy', sample: pointWith('left') },
  pointRight: { duration: 3, expression: 'happy', sample: pointWith('right') },
  sad: {
    duration: 4,
    expression: 'sad',
    sample: t => ({ ...foldedLow, body: { spineX: 0.13, headX: 0.26, headZ: 0.1 + wave(t, 0.25) * 0.05, shoulders: -0.08, spineY: wave(t, 0.25) * 0.05, crouch: 0.05, eyeX: 35 } }),
  },
  angry: {
    duration: 3.4,
    expression: 'angry',
    sample: (t) => {
      // She stamps and leans in first, and then she turns her face away and pouts.
      const pout = ramp(t, 2, 2.5)
      const huff = wave(t, 3.2) * (1 - pout)
      return { left: handOnHip, right: handOnHip, body: { spineX: 0.15 * (1 - pout) - 0.03 * pout, headX: 0.06 * (1 - pout) - 0.1 * pout, headY: huff * 0.1 + pout * 0.5, headZ: huff * 0.03, shoulders: 0.1 + Math.abs(huff) * 0.05, crouch: Math.max(0, huff) * 0.08, eyelids: 0.38, eyeY: pout * 40 } }
    },
  },
  furious: {
    duration: 2.6,
    expression: 'angry',
    sample: (t) => {
      const shake = wave(t, 4.5)
      const fist = (phase: number): ArmPose => ({ hand: [0.08, -0.1 + shake * phase * 0.12, 0.5], elbow: [1, -0.7, -0.2], fingers: [-0.2, 0.8, 0.5], palm: [-1, 0, -0.3], shape: 'fist' })
      return { left: fist(1), right: fist(-1), body: { spineX: 0.1, headX: 0.08, headY: shake * 0.07, headZ: shake * 0.05, shoulders: 0.14, crouch: Math.abs(shake) * 0.08, eyelids: 0.42 } }
    },
  },
  think: {
    sample: t => ({
      right: { hand: [-0.2, -0.02 + wave(t, 0.4) * 0.012, 0.4], elbow: [0.5, -1, 0.1], fingers: [-0.55, 0.85, -0.15], palm: [-0.35, 0.1, -1], shape: 'cup' },
      left: { hand: [-0.42, -0.5, 0.42], elbow: [0.8, -0.8, -0.2], fingers: [-1, 0.12, 0], palm: [0, 0.1, -1], shape: 'relaxed' },
      body: { headZ: -0.16 + wave(t, 0.17) * 0.06, headY: -0.16 + wave(t, 0.11) * 0.12, headX: -0.1 + wave(t, 0.4) * 0.02, spineY: -0.08, spineZ: -0.05, weight: 0.03, eyeX: -60, eyeY: -55 + wave(t, 0.13) * 25 },
    }),
  },
  surprised: {
    duration: 2.2,
    expression: 'surprised',
    sample: (t) => {
      const jolt = 1 - ramp(t, 0.1, 0.6)
      const hands: ArmPose = { hand: [0.1, -0.06, 0.4], elbow: [1, -0.8, 0], fingers: [-0.1, 1, 0.1], palm: [-0.5, 0, 1], shape: 'open' }
      return { left: hands, right: hands, body: { spineX: -0.12 - jolt * 0.05, headX: -0.06, shoulders: 0.12, lift: jolt * 0.03, headZ: ramp(t, 1, 1.6) * 0.1 } }
    },
  },
  awkward: {
    duration: 3,
    expression: 'relaxed',
    sample: t => ({
      right: { hand: [0.02 + wave(t, 2.2) * 0.02, 0.4, 0.02], elbow: [1, 0.3, 0.1], fingers: [-0.9, 0.4, -0.4], palm: [-0.4, -0.5, -0.3], shape: 'cup' },
      left: handLowFront,
      body: { headZ: 0.2, headX: 0.12, headY: 0.14, spineZ: 0.07, spineX: 0.03, eyeY: 60, eyeX: 20, weight: wave(t, 0.5) * 0.03 },
    }),
  },
  question: {
    duration: 2.8,
    sample: (t) => {
      const palmUp: ArmPose = { hand: [0.34, -0.3 + ramp(t, 0, 0.5) * 0.06, 0.42], elbow: [0.3, -1, -0.4], fingers: [0.75, 0.1, 0.65], palm: [0.1, 1, 0.1], shape: 'open' }
      return { left: palmUp, right: palmUp, body: { shoulders: 0.2, headZ: -0.26, spineZ: -0.05, headX: -0.02 } }
    },
  },
  curious: {
    duration: 3,
    sample: (t) => {
      const behind: ArmPose = { hand: [-0.1, -0.78, -0.3], elbow: [1, 0, -0.3], fingers: [-0.8, -0.6, 0], palm: [0, 0, -1], shape: 'relaxed' }
      return { left: behind, right: behind, body: { spineX: 0.22, headX: -0.14, headZ: wave(t, 0.5) * 0.22, spineZ: wave(t, 0.5) * 0.06, weight: wave(t, 0.5) * 0.04 } }
    },
  },
  peace: {
    duration: 2.8,
    expression: 'happy',
    sample: t => ({
      right: { hand: [0.02, 0.2, 0.48], elbow: [1, -0.8, 0], fingers: [0.25, 1, 0.05], palm: [0.1, 0, 1], shape: 'peace' },
      left: { ...handOnHip, shape: 'relaxed' },
      body: { headZ: -0.22 + wave(t, 1) * 0.03, spineZ: -0.07, weight: 0.05, lift: hop(t, 1) * 0.012 },
    }),
  },
  heart: {
    duration: 3,
    expression: 'happy',
    sample: (t) => {
      const half: ArmPose = { hand: [0.02, -0.2 + wave(t, 1) * 0.02, 0.58], elbow: [1, -0.5, -0.1], fingers: [-0.3, 1, 0.1], palm: [-1, -0.35, 0.3], shape: 'heart' }
      return { left: half, right: half, body: { headZ: wave(t, 0.5) * 0.18, spineZ: wave(t, 0.5) * 0.05, weight: wave(t, 0.5) * 0.04 } }
    },
  },
  giggle: {
    duration: 2.4,
    expression: 'happy',
    sample: t => ({
      right: { hand: [-0.2, 0.05, 0.38], elbow: [0.9, -0.9, 0], fingers: [-0.9, 0.5, 0], palm: [-0.2, -0.1, -1], shape: 'cup' },
      left: handAtChest,
      body: { headX: 0.1, headZ: 0.14, spineX: 0.05 + Math.abs(wave(t, 2.4)) * 0.03, shoulders: 0.06 + wave(t, 4.8) * 0.05 },
    }),
  },
  nod: {
    duration: 1.5,
    sample: t => ({ body: { headX: 0.12 + wave(t, 1.6, -Math.PI / 2) * 0.2, spineX: 0.04 } }),
  },
  shakeHead: {
    duration: 1.7,
    sample: t => ({ body: { headY: wave(t, 1.5) * 0.3, headX: 0.05 } }),
  },
  stretch: {
    duration: 4.7,
    holdAt: 1.3,
    expression: 'relaxed',
    sample: (t) => {
      // She folds her hands in front of her, pushes them up over her head, leans to both sides, and lets go with a sigh.
      const up = ramp(t, 0.35, 1.3)
      const sigh = ramp(t, 3.5, 4)
      const hold = up * (1 - sigh)
      const lean = hold * Math.sin(ramp(t, 1.3, 3.5) * TAU)
      // The hands pass in front of the face on an arc, and the elbows become almost straight.
      const angle = -0.45 + up * 1.97
      const reach = 0.62 + up * 0.33
      const clasped: ArmPose = {
        hand: [-0.2 + up * 0.24, Math.sin(angle) * reach, Math.cos(angle) * reach],
        elbow: [1, -0.3 * (1 - up), 0.25 * up],
        fingers: [-1, 0.35, 0],
        palm: [0, 0.2 + up * 0.8, 1 - up],
        shape: 'cup',
      }
      // Each arm then opens to its side and sinks in a wide arc.
      const open = 1.53 - ramp(t, 3.4, 4.5) * 2.61
      const loose = ramp(t, 3.4, 3.65)
      const sinking: ArmPose = {
        hand: [Math.cos(open) * 0.95, Math.sin(open) * 0.95, 0.05 + loose * 0.1],
        elbow: [1 - loose * 0.5, 0, 0.25 - loose * 1.25],
        fingers: [-1 + loose * (1 + Math.cos(open)), 0.35 + loose * (Math.sin(open) - 0.35), loose * 0.15],
        palm: [-loose, 1 - loose, 0.3 * loose],
        shape: loose < 1 ? 'cup' : 'relaxed',
      }
      const arm = t < 3.4 ? clasped : sinking
      const arms = { left: arm, right: arm }
      return { ...arms, body: { spineX: hold * -0.1 + sigh * 0.05, headX: hold * -0.14 + sigh * 0.1, spineZ: lean * 0.2, headZ: lean * 0.1, weight: lean * -0.05, shoulders: hold * 0.25 - sigh * 0.05, lift: hold * 0.012, eyelids: Math.min(1, up * 1.2) * (1 - ramp(t, 4, 4.4)) } }
    },
  },
} satisfies Record<string, MotionDefinition>

export type VrmBodyMotionName = keyof typeof VRM_BODY_MOTIONS

/** Poses for a long wait. She changes the pose while the model still works on the answer. */
export const THINK_POSES: readonly ((seconds: number) => MotionFrame)[] = [
  VRM_BODY_MOTIONS.think.sample,
  // She taps her cheek with one finger and looks to the other side.
  t => ({
    left: { hand: [-0.02, 0.04 + Math.abs(wave(t, 1.1)) * 0.02, 0.4], elbow: [0.6, -1, 0.1], fingers: [-0.35, 1, -0.25], palm: [-0.6, 0, -0.8], shape: 'point' },
    right: { hand: [-0.42, -0.5, 0.42], elbow: [0.8, -0.8, -0.2], fingers: [-1, 0.12, 0], palm: [0, 0.1, -1], shape: 'relaxed' },
    body: { headZ: 0.18 + wave(t, 0.19) * 0.05, headY: 0.18 + wave(t, 0.12) * 0.1, headX: -0.08, spineY: 0.08, spineZ: 0.05, weight: -0.03, eyeX: -50, eyeY: 60 },
  }),
  // She puts both hands behind her back and rocks from side to side.
  t => ({
    ...VRM_BODY_MOTIONS.curious.sample(t),
    body: { spineX: 0.04, headX: -0.12, headZ: wave(t, 0.3) * 0.16, spineZ: wave(t, 0.3) * 0.07, weight: wave(t, 0.3) * 0.06, eyeX: -65, eyeY: wave(t, 0.15) * 50 },
  }),
]

/** Small gestures for speech. The motion layer plays another one for each phrase. */
export const TALK_GESTURES: readonly ((seconds: number) => MotionFrame)[] = [
  t => ({ left: { ...handAtChest, hand: [-0.04, -0.44 + wave(t, 1.1) * 0.03, 0.44] }, right: { ...handAtChest, hand: [-0.02, -0.36 + wave(t, 1.1) * 0.03, 0.64] } }),
  t => ({ right: { hand: [0.24, -0.24 + wave(t, 1.3) * 0.05, 0.48], elbow: [0.4, -1, -0.3], fingers: [0.45, 0.45, 0.8], palm: [-0.2, 0.9, 0.2], shape: 'open' }, left: handAtChest }),
  t => ({ left: { hand: [0.24, -0.24 + wave(t, 1.3) * 0.05, 0.48], elbow: [0.4, -1, -0.3], fingers: [0.45, 0.45, 0.8], palm: [-0.2, 0.9, 0.2], shape: 'open' }, right: handAtChest }),
  t => ({ right: { hand: [0.12, 0.02 + wave(t, 1.5) * 0.04, 0.46], elbow: [0.6, -1, -0.1], fingers: [-0.1, 1, 0.2], palm: [-0.4, 0, 1], shape: 'point' }, left: { ...handOnHip, shape: 'relaxed' } }),
  (t) => {
    const both: ArmPose = { hand: [0.16, -0.32 + wave(t, 1.2) * 0.05, 0.5], elbow: [0.6, -1, -0.3], fingers: [0.15, 0.4, 0.9], palm: [-0.8, 0.5, 0], shape: 'open' }
    return { left: both, right: both }
  },
  t => ({ right: { hand: [-0.3, -0.24 + wave(t, 1) * 0.015, 0.32], elbow: [1, -0.7, 0], fingers: [-1, 0.35, 0], palm: [0, 0, -1], shape: 'relaxed' }, left: handAtSide }),
]

/** Quiet poses for the time between turns. */
export const REST_POSES: readonly ((seconds: number) => MotionFrame)[] = [
  () => foldedLow,
  () => foldedAtChest,
  () => ({ left: handAtSide, right: handAtSide }),
]

/** The motions that she plays by herself when nothing happens. */
export const IDLE_FIDGETS: readonly VrmBodyMotionName[] = ['curious', 'stretch', 'peace', 'awkward']

const CUE_PATTERNS: readonly [RegExp, VrmBodyMotionName][] = [
  [/shak\w* (?:\w+ )?head|disagree/, 'shakeHead'],
  [/fist|stomp|stamp|furious|rage/, 'furious'],
  [/wav(?:e|es|ing)\b|greet|hello|goodbye/, 'greet'],
  [/heart/, 'heart'],
  [/peace|victory|v[- ]sign/, 'peace'],
  [/shrug/, 'question'],
  [/giggl|laugh|chuckl/, 'giggle'],
  [/jump|cheer|celebrat|danc|bounc|clap|arms? up/, 'excited'],
  [/stretch|yawn/, 'stretch'],
  [/pout|huff|hips|cross\w* arms|glare/, 'angry'],
  [/chin|ponder|think/, 'think'],
  [/nod/, 'nod'],
  [/lean|peek/, 'curious'],
  [/scratch|blush|shy|bashful|embarrass/, 'awkward'],
  [/gasp|startl/, 'surprised'],
  [/sigh|slump|sob|cry/, 'sad'],
]

/**
 * Finds the motion for the name of a motion or for the free text of an ACT motion cue.
 *
 * @example
 * findVrmBodyMotion('waves her hand') // 'greet'
 */
export function findVrmBodyMotion(cue: string): VrmBodyMotionName | undefined {
  if (Object.hasOwn(VRM_BODY_MOTIONS, cue))
    return cue as VrmBodyMotionName
  const text = cue.toLowerCase()
  return CUE_PATTERNS.find(([pattern]) => pattern.test(text))?.[1]
}
