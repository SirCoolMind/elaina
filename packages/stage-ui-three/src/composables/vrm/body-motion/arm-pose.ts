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

const basisY = new Vector3()
const basisZ = new Vector3()
const matrix = new Matrix4()

/** Converts `[out, up, forward]` to the VRM 1.0 model space: +Z is forward and +X is the left of the character. */
function toModelSpace(value: Vector3Tuple, side: BodySide) {
  return new Vector3(side === 'left' ? value[0] : -value[0], value[1], value[2])
}

/** The rotation of the orthonormal frame that has `x` and, as near as possible, `yHint` as its axes. */
function frame(x: Vector3, yHint: Vector3) {
  basisZ.crossVectors(x, yHint)
  if (basisZ.lengthSq() < 1e-8)
    basisZ.crossVectors(x, Math.abs(x.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1))
  basisZ.normalize()
  basisY.crossVectors(basisZ, x).normalize()
  matrix.makeBasis(x, basisY, basisZ)
  return new Quaternion().setFromRotationMatrix(matrix)
}

/**
 * Solves the normalized VRM 1.0 bone rotations of one arm with two-bone inverse kinematics.
 *
 * The rest pose is the T-pose of VRM: the arm points outward and the palm faces down.
 */
export function solveArmPose(pose: ArmPose, side: BodySide, upperLength: number, lowerLength: number): ArmRotations {
  const restOut = new Vector3(side === 'left' ? 1 : -1, 0, 0)
  const restHinge = new Vector3().crossVectors(restOut, new Vector3(0, 0, 1))
  const armLength = upperLength + lowerLength

  const target = toModelSpace(pose.hand, side).multiplyScalar(armLength)
  const reach = Math.min(armLength * MAX_REACH, Math.max(armLength * MIN_REACH, target.length()))
  const direction = target.normalize()

  const elbowSide = toModelSpace(pose.elbow, side)
  elbowSide.addScaledVector(direction, -elbowSide.dot(direction))
  if (elbowSide.lengthSq() < 1e-8)
    elbowSide.set(0, -1, 0).addScaledVector(direction, direction.y)
  elbowSide.normalize()

  const cosShoulder = (upperLength ** 2 + reach ** 2 - lowerLength ** 2) / (2 * upperLength * reach)
  const shoulderAngle = Math.acos(Math.min(1, Math.max(-1, cosShoulder)))
  const upperDirection = direction.clone().multiplyScalar(Math.cos(shoulderAngle)).addScaledVector(elbowSide, Math.sin(shoulderAngle))
  const lowerDirection = direction.clone().multiplyScalar(reach).addScaledVector(upperDirection, -upperLength).normalize()
  const hinge = new Vector3().crossVectors(upperDirection, lowerDirection).normalize()

  const restArm = frame(restOut, restHinge).invert()
  const upperWorld = frame(upperDirection, hinge).multiply(restArm)
  const lowerWorld = frame(lowerDirection, hinge).multiply(restArm)

  const restHand = frame(restOut, new Vector3(0, -1, 0)).invert()
  const handWorld = frame(toModelSpace(pose.fingers, side).normalize(), toModelSpace(pose.palm, side).normalize()).multiply(restHand)

  const lowerArm = upperWorld.clone().invert().multiply(lowerWorld)
  const hand = lowerWorld.clone().invert().multiply(handWorld)

  // The twist is the part of the wrist rotation about the forearm axis.
  const twist = new Quaternion(hand.x, 0, 0, hand.w)
  if (twist.lengthSq() > 1e-8) {
    twist.normalize()
    if (twist.w < 0)
      twist.set(-twist.x, 0, 0, -twist.w)
    const forearmTwist = new Quaternion().slerp(twist, FOREARM_TWIST_SHARE)
    lowerArm.multiply(forearmTwist)
    hand.premultiply(forearmTwist.invert())
  }

  return { upperArm: upperWorld, lowerArm, hand }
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
