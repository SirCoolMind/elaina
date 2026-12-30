import type { ArmPose, BodySide, HandShape, MirrorPose } from '@proj-airi/stage-ui-three/mirror'

import type { HandState, Landmark3D, PerceptionPartial, PoseState } from '../types'

import { MathUtils, Vector3 } from 'three'

export type { MirrorPose } from '@proj-airi/stage-ui-three/mirror'

const { clamp } = MathUtils

const POSE = {
  left: { shoulder: 11, elbow: 13, wrist: 15, pinky: 17, index: 19 },
  right: { shoulder: 12, elbow: 14, wrist: 16, pinky: 18, index: 20 },
} as const
/** The first joint of each finger in the hand landmarks, without the thumb. */
const FINGER_ROOTS = [5, 9, 13, 17] as const

const MIN_VISIBILITY = 0.6
/** The farthest that a detected hand can be from the wrist of its arm, in picture widths. */
const MAX_WRIST_GAP = 0.15
/** The detections that must agree before the fingers change. One wrong detection then changes nothing. */
const SHAPE_VOTES = 3
/** The camera is seldom at the height of the screen, so the first poses define what straight ahead is. */
const NEUTRAL_SAMPLES = 15
const NEUTRAL_LIMIT = 0.35
/** After this time without a face, the next face defines straight ahead again. */
const NEUTRAL_RESET_MS = 5000

/** The shoulder width of a usual anime model, in arm lengths. Real shoulders are wider, at about 0.65. */
const MODEL_SHOULDER_WIDTH = 0.47

/** Converts a landmark to the axes of a VRM model that faces the camera: +X is its left, +Y is up, and +Z is to the camera. */
const toModel = ({ x, y, z }: { x: number, y: number, z: number }) => new Vector3(x, -y, -z)

const otherSide = (side: BodySide): BodySide => side === 'left' ? 'right' : 'left'

function fingerShape(points: Landmark3D[]): HandShape {
  const [index, middle, ring, pinky] = FINGER_ROOTS.map((root) => {
    const [base, joint, , tip] = points.slice(root, root + 4).map(toModel)
    return joint.clone().sub(base).normalize().dot(tip.clone().sub(joint).normalize()) > 0.5
  })
  if (index && middle && ring && pinky)
    return 'open'
  if (index && middle && !ring && !pinky)
    return 'peace'
  if (index && !middle && !ring && !pinky)
    return 'point'
  if (!index && !middle && !ring && !pinky)
    return 'fist'
  return 'relaxed'
}

function handOf(pose: PoseState, hands: HandState[] | undefined, side: BodySide) {
  const wrist = pose.landmarks2d?.[POSE[side].wrist]
  if (!wrist)
    return undefined
  // The names of the detected hands swap in a picture that is not mirrored, so the place of the wrist decides.
  return hands
    ?.filter(hand => hand.worldLandmarks?.length === 21)
    .map(hand => ({ hand, gap: Math.hypot(hand.landmarks2d[0].x - wrist.x, hand.landmarks2d[0].y - wrist.y) }))
    .filter(({ gap }) => gap < MAX_WRIST_GAP)
    .sort((a, b) => a.gap - b.gap)[0]
    ?.hand
}

/** Turns the detections of one person into the pose that a character copies like a mirror. Use one tracker for one camera session. */
export function createMirrorTracker() {
  const shapes: Record<BodySide, { shown: HandShape, next: HandShape, votes: number }> = {
    left: { shown: 'relaxed', next: 'relaxed', votes: 0 },
    right: { shown: 'relaxed', next: 'relaxed', votes: 0 },
  }
  let neutral = { turn: 0, nod: 0, samples: 0 }
  let lastFaceMs = Number.NEGATIVE_INFINITY

  function stableShape(side: BodySide, shape: HandShape) {
    const state = shapes[side]
    state.votes = shape === state.next ? state.votes + 1 : 1
    state.next = shape
    if (state.votes >= SHAPE_VOTES)
      state.shown = shape
    return state.shown
  }

  function headOf(transform: number[] | undefined, nowMs: number): MirrorPose['head'] {
    if (transform?.length !== 16)
      return undefined
    const up = { x: transform[4], y: transform[5] }
    const forward = { x: transform[8], y: transform[9], z: transform[10] }
    const turn = -Math.atan2(forward.x, forward.z)
    const nod = -Math.asin(clamp(forward.y, -1, 1))

    if (nowMs - lastFaceMs > NEUTRAL_RESET_MS)
      neutral = { turn: 0, nod: 0, samples: 0 }
    lastFaceMs = nowMs
    if (neutral.samples < NEUTRAL_SAMPLES) {
      neutral.samples += 1
      neutral.turn += (clamp(turn, -NEUTRAL_LIMIT, NEUTRAL_LIMIT) - neutral.turn) / neutral.samples
      neutral.nod += (clamp(nod, -NEUTRAL_LIMIT, NEUTRAL_LIMIT) - neutral.nod) / neutral.samples
    }
    return {
      turn: clamp(turn - neutral.turn, -1.2, 1.2),
      nod: clamp(nod - neutral.nod, -0.7, 0.7),
      tilt: clamp(-Math.atan2(-up.x, up.y), -0.6, 0.6),
    }
  }

  function armOf(pose: PoseState, hands: HandState[] | undefined, side: BodySide, axes: { left: Vector3, up: Vector3, forward: Vector3 }): ArmPose | undefined {
    const joints = POSE[side]
    const isSeen = (index: number) => (pose.landmarks2d?.[index]?.visibility ?? 0) >= MIN_VISIBILITY
    if (![joints.shoulder, joints.elbow, joints.wrist].every(isSeen))
      return undefined

    const at = (index: number) => toModel(pose.worldLandmarks![index])
    const shoulder = at(joints.shoulder)
    const upper = at(joints.elbow).sub(shoulder)
    const lower = at(joints.wrist).sub(shoulder).sub(upper)
    const length = upper.length() + lower.length()
    if (length < 0.1)
      return undefined

    const out = side === 'left' ? 1 : -1
    const local = (value: Vector3): [number, number, number] => [value.dot(axes.left) * out, value.dot(axes.up), value.dot(axes.forward)]

    const hand = local(upper.clone().add(lower).divideScalar(length))
    // The model has narrower shoulders, so a hand that crosses the body gets a shorter way. It then stops at the same
    // part of the body as the hand of the person.
    if (hand[0] < 0) {
      const shoulderWidth = at(POSE.left.shoulder).distanceTo(at(POSE.right.shoulder)) / length
      hand[0] *= clamp(MODEL_SHOULDER_WIDTH / shoulderWidth, 0.5, 1)
    }
    // The depth of one camera is not exact. A hand in front of the body must not go into the body.
    if (hand[0] < 0.15 && hand[1] < 0.3)
      hand[2] = Math.max(hand[2], 0.35)
    // The elbow of a straight arm has no clear direction, so gravity decides.
    const elbow = local(upper.clone().normalize())
    elbow[1] -= 0.2

    const detected = handOf(pose, hands, side)
    const palmPoint = (index: number) => toModel(detected!.worldLandmarks![index]).sub(toModel(detected!.worldLandmarks![0]))
    const wrist = at(joints.wrist)
    const toIndex = detected ? palmPoint(5) : at(joints.index).sub(wrist)
    const toPinky = detected ? palmPoint(17) : at(joints.pinky).sub(wrist)
    const palm = toIndex.clone().cross(toPinky).multiplyScalar(-out)
    const fingers = toIndex.add(toPinky)
    // Without a detected hand, the small hand points of the body shake too much, so the hand follows the forearm more.
    if (!detected)
      fingers.normalize().add(lower.clone().normalize())

    return {
      hand,
      elbow,
      fingers: local(fingers.normalize()),
      palm: local(palm.lengthSq() > 1e-10 ? palm.normalize() : axes.forward),
      shape: detected ? stableShape(side, fingerShape(detected.worldLandmarks!)) : 'relaxed',
    }
  }

  /** `nowMs` is the time of the detection. The result is `undefined` when nobody is in front of the camera. */
  function track({ pose, hands, face }: PerceptionPartial, nowMs: number): MirrorPose | undefined {
    const head = face?.hasFace ? headOf(face.transform, nowMs) : undefined
    const result: MirrorPose = { head }

    const place = face?.hasFace ? face.landmarks2d?.[1] : undefined
    if (place)
      result.gaze = { turn: clamp(0.5 - place.x, -0.5, 0.5), nod: clamp(place.y - 0.45, -0.4, 0.4) }

    const score = (name: string) => face?.blendshapes?.[name] ?? 0
    if (head && face?.blendshapes) {
      // Open eyes give a value of about 0.1, and closed eyes seldom reach 1.
      const blink = (name: string) => clamp((score(name) - 0.25) / 0.35, 0, 1)
      result.face = {
        blinkLeft: blink('eyeBlinkRight'),
        blinkRight: blink('eyeBlinkLeft'),
        mouthOpen: clamp(score('jawOpen') * 1.6 - 0.05, 0, 1),
        smile: clamp((score('mouthSmileLeft') + score('mouthSmileRight')) / 2 * 1.8 - 0.03, 0, 1),
        surprise: clamp((score('browInnerUp') - 0.15) * 2.5, 0, 1),
      }
    }

    const shoulders = [POSE.left.shoulder, POSE.right.shoulder]
    if (pose?.worldLandmarks?.length && shoulders.every(index => (pose.landmarks2d?.[index]?.visibility ?? 0) >= MIN_VISIBILITY)) {
      const left = toModel(pose.worldLandmarks[POSE.left.shoulder]).sub(toModel(pose.worldLandmarks[POSE.right.shoulder])).normalize()
      const up = new Vector3(0, 1, 0).addScaledVector(left, -left.y).normalize()
      const forward = left.clone().cross(up)
      const middle = (pose.landmarks2d![shoulders[0]].x + pose.landmarks2d![shoulders[1]].x) / 2
      result.body = {
        turn: clamp(Math.atan2(left.z, left.x), -0.6, 0.6),
        // `left` has the length 1. This angle stays correct for a person who stands sideways.
        tilt: clamp(-Math.asin(clamp(left.y, -1, 1)), -0.35, 0.35),
        sway: clamp((middle - 0.5) * 0.4, -0.15, 0.15),
      }
      result.arms = {}
      for (const side of ['left', 'right'] as const) {
        const arm = armOf(pose, hands, side, { left, up, forward })
        if (arm)
          result.arms[otherSide(side)] = arm
      }
    }
    return result.head || result.body ? result : undefined
  }

  return { track }
}
