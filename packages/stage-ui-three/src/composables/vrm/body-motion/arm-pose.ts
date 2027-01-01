import type { Vector3Tuple } from 'three'

import { Matrix4, Quaternion, Vector3 } from 'three'

export type BodySide = 'left' | 'right'

/** The bend of each finger. 0 is straight and 1 is closed. The order is thumb, index, middle, ring, little. */
export type FingerCurls = readonly number[]

/** The finger shape of a hand. */
export type HandShape = 'relaxed' | 'open' | 'fist' | 'point' | 'peace' | 'cup' | 'heart'

/**
 * Where one hand is, relative to its own shoulder.
 *
 * Every vector is `[out, up, forward]`. `out` points away from the body on the side of the arm,
 * so one pose fits both arms.
 */
export interface ArmPose {
  /** The wrist position from the shoulder joint. One unit is the length of the arm. */
  hand: Vector3Tuple
  /** The direction in which the elbow points. */
  elbow: Vector3Tuple
  /** The direction in which the fingers point. */
  fingers: Vector3Tuple
  /** The direction that the palm faces. */
  palm: Vector3Tuple
  shape: HandShape
  /** The bend of each finger. It replaces the bend of `shape`. */
  curls?: FingerCurls
  /** The sideways spread in radians of the index, middle, ring, and little finger. It replaces the spread of `shape`. */
  spreads?: readonly number[]
}

export interface ArmRotations {
  upperArm: Quaternion
  lowerArm: Quaternion
  hand: Quaternion
}

/** The share of the wrist twist that the forearm takes, so the wrist mesh does not collapse. */
const FOREARM_TWIST_SHARE = 0.6
const MAX_REACH = 0.985
const MIN_REACH = 0.25

const AXIS_Y = new Vector3(0, 1, 0)
const AXIS_NEG_Y = new Vector3(0, -1, 0)
const AXIS_Z = new Vector3(0, 0, 1)

// Scratch objects reused inside solveArmPose so intermediate math avoids per-frame allocations.
const basisY = new Vector3()
const basisZ = new Vector3()
const matrix = new Matrix4()
const restOut = new Vector3()
const restHinge = new Vector3()
const target = new Vector3()
const elbowSide = new Vector3()
const upperDirection = new Vector3()
const lowerDirection = new Vector3()
const hinge = new Vector3()
const fingers = new Vector3()
const palm = new Vector3()
const restArm = new Quaternion()
const restHand = new Quaternion()
const lowerWorld = new Quaternion()
const handWorld = new Quaternion()
const twist = new Quaternion()
const forearmTwist = new Quaternion()

/** Converts `[out, up, forward]` to the VRM 1.0 model space: +Z is forward and +X is the left of the character. */
function toModelSpace(value: Vector3Tuple, side: BodySide, out: Vector3) {
  return out.set(side === 'left' ? value[0] : -value[0], value[1], value[2])
}

/** The rotation of the orthonormal frame that has `x` and, as near as possible, `yHint` as its axes. */
function frame(x: Vector3, yHint: Vector3, out: Quaternion) {
  basisZ.crossVectors(x, yHint)
  if (basisZ.lengthSq() < 1e-8)
    basisZ.crossVectors(x, Math.abs(x.y) < 0.9 ? AXIS_Y : AXIS_Z)
  basisZ.normalize()
  basisY.crossVectors(basisZ, x).normalize()
  matrix.makeBasis(x, basisY, basisZ)
  return out.setFromRotationMatrix(matrix)
}

/**
 * Solves the normalized VRM 1.0 bone rotations of one arm with two-bone inverse kinematics.
 *
 * The rest pose is the T-pose of VRM: the arm points outward and the palm faces down.
 */
export function solveArmPose(pose: ArmPose, side: BodySide, upperLength: number, lowerLength: number): ArmRotations {
  restOut.set(side === 'left' ? 1 : -1, 0, 0)
  restHinge.crossVectors(restOut, AXIS_Z)
  const armLength = upperLength + lowerLength

  toModelSpace(pose.hand, side, target).multiplyScalar(armLength)
  const reach = Math.min(armLength * MAX_REACH, Math.max(armLength * MIN_REACH, target.length()))
  const direction = target.normalize()

  toModelSpace(pose.elbow, side, elbowSide)
  elbowSide.addScaledVector(direction, -elbowSide.dot(direction))
  if (elbowSide.lengthSq() < 1e-8)
    elbowSide.set(0, -1, 0).addScaledVector(direction, direction.y)
  elbowSide.normalize()

  const cosShoulder = (upperLength ** 2 + reach ** 2 - lowerLength ** 2) / (2 * upperLength * reach)
  const shoulderAngle = Math.acos(Math.min(1, Math.max(-1, cosShoulder)))
  upperDirection.copy(direction).multiplyScalar(Math.cos(shoulderAngle)).addScaledVector(elbowSide, Math.sin(shoulderAngle))
  lowerDirection.copy(direction).multiplyScalar(reach).addScaledVector(upperDirection, -upperLength).normalize()
  hinge.crossVectors(upperDirection, lowerDirection).normalize()

  frame(restOut, restHinge, restArm).invert()
  // Returned quaternions are freshly allocated so callers cannot alias shared scratch state.
  const upperArm = frame(upperDirection, hinge, new Quaternion()).multiply(restArm)
  frame(lowerDirection, hinge, lowerWorld).multiply(restArm)

  frame(restOut, AXIS_NEG_Y, restHand).invert()
  frame(
    toModelSpace(pose.fingers, side, fingers).normalize(),
    toModelSpace(pose.palm, side, palm).normalize(),
    handWorld,
  ).multiply(restHand)

  const lowerArm = new Quaternion().copy(upperArm).invert().multiply(lowerWorld)
  const hand = new Quaternion().copy(lowerWorld).invert().multiply(handWorld)

  // The twist is the part of the wrist rotation about the forearm axis.
  twist.set(hand.x, 0, 0, hand.w)
  if (twist.lengthSq() > 1e-8) {
    twist.normalize()
    if (twist.w < 0)
      twist.set(-twist.x, 0, 0, -twist.w)
    forearmTwist.identity().slerp(twist, FOREARM_TWIST_SHARE)
    lowerArm.multiply(forearmTwist)
    hand.premultiply(forearmTwist.invert())
  }

  return { upperArm, lowerArm, hand }
}

export const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const
export type Finger = (typeof FINGERS)[number]

export const FINGER_CURLS: Record<HandShape, FingerCurls> = {
  relaxed: [0.2, 0.18, 0.24, 0.3, 0.36],
  open: [0, 0.03, 0.02, 0.05, 0.08],
  cup: [0.3, 0.32, 0.36, 0.4, 0.44],
  heart: [0.1, 0.5, 0.52, 0.55, 0.58],
  fist: [0.75, 0.95, 1, 1, 1],
  point: [0.7, 0, 0.95, 1, 1],
  peace: [0.8, 0, 0, 1, 1],
}

/** The sideways spread in radians of the index, middle, ring, and little finger. */
export const FINGER_SPREADS: Partial<Record<HandShape, readonly [number, number, number, number]>> = {
  open: [0.12, 0.03, -0.06, -0.16],
  peace: [0.2, -0.16, 0, 0],
}
