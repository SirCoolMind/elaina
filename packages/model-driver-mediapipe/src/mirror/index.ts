import type { ArmPose, BodySide, FingerCurls, MirrorPose } from '@proj-airi/stage-ui-three/mirror'

import type { FaceState, HandState, Landmark2D, PerceptionPartial, PoseState } from '../types'

import { MathUtils, Vector3 } from 'three'

import { createSmoother } from './smoother'

export type { MirrorPose } from '@proj-airi/stage-ui-three/mirror'

const { clamp, lerp } = MathUtils

const POSE = {
  left: { shoulder: 11, elbow: 13, wrist: 15 },
  right: { shoulder: 12, elbow: 14, wrist: 16 },
} as const
const SIDES = ['left', 'right'] as const
/** The first joint of each finger in the hand landmarks. The thumb is first. */
const FINGER_ROOTS = [1, 5, 9, 13, 17] as const

const MIN_VISIBILITY = 0.6
/** The visibility that a wrist without a detected hand needs, and the lower value that keeps an arm. */
const WRIST_VISIBILITY = { start: 0.7, keep: 0.45 }

/** The body model puts a wrist at a different place than the hand model, so a change between them takes this time. */
const SOURCE_CHANGE_MS = 400

/** The usual size of a grown person, in meters. */
const SHOULDER_WIDTH = 0.36
const ARM_LENGTH = 0.55
/** The focal length of a usual webcam, in picture widths. */
const FOCAL_LENGTH = 0.9
/** The detections that must agree before the palm shows the other side. */
const FLIP_VOTES = 4
/** A hand that points to the camera looks nearer than it is, so only a part of the measured depth counts. */
const DEPTH_TRUST = 0.6
/** The part of the depth that also moves a hand in the picture. The full depth pulls a hand to the middle, because the camera angle is unknown. */
const PERSPECTIVE_TRUST = 0.4
/** The head of an anime model is wide, so a hand beside the head needs more room. */
const OUTWARD_GAIN = 1.25
/** The shoulder width of a usual anime model, in arm lengths. */
const MODEL_SHOULDER_WIDTH = 0.47
/** Without a visible elbow, the elbow of a raised arm hangs down and a little out. */
const HANGING_ELBOW = new Vector3(0.45, -1, -0.1).normalize()

/** The camera is seldom at the height of the screen, so the first moment defines what straight ahead is. */
const NEUTRAL_START_MS = 1200
/** Later, straight ahead follows a position that the person keeps, for example after the camera moved. */
const NEUTRAL_FOLLOW_MS = 25_000
const NEUTRAL_LIMIT = 0.4
/** After this time without the person, the next pose defines straight ahead again. */
const NEUTRAL_RESET_MS = 5000
/** The shoulders look narrower when the person turns, so the largest width of the last seconds counts. */
const WIDTH_HOLD_MS = 8000

/** Converts a landmark to the axes of a VRM model that faces the camera: +X is its left, +Y is up, and +Z is to the camera. */
const toModel = ({ x, y, z }: { x: number, y: number, z: number }) => new Vector3(x, -y, -z)
const toTuple = ([x, y, z]: number[]): [number, number, number] => [x, y, z]
const toDirection = (values: number[]) => toTuple(new Vector3(...toTuple(values)).normalize().toArray())
const isInPicture = ({ x, y }: Landmark2D) => x > -0.02 && x < 1.02 && y > -0.02 && y < 1.02
const gap = (a: Landmark2D, b: Landmark2D) => Math.hypot(a.x - b.x, a.y - b.y)

const otherSide = (side: BodySide): BodySide => side === 'left' ? 'right' : 'left'

/** How far each finger is closed, from 0 to 1, from the angles of its joints. */
function fingerCurls({ worldLandmarks }: HandState): FingerCurls {
  const points = worldLandmarks!.map(toModel)
  return FINGER_ROOTS.map((root) => {
    const chain = [points[0], ...points.slice(root, root + 4)]
    const bones = chain.slice(1).map((point, index) => point.clone().sub(chain[index]))
    const bend = bones.slice(1).reduce((sum, bone, index) => sum + bone.angleTo(bones[index]), 0)
    // The bones of the palm and of a straight finger are not on one line. The thumb bends less, and its first bone goes far to the side.
    return root === 1 ? clamp((bend - 1.3) / 0.7, 0, 1) : clamp((bend - 0.35) / 3.7, 0, 1)
  })
}

/** How far the index, middle, ring, and little finger go to the side of the thumb, in radians. */
function fingerSpreads({ worldLandmarks }: HandState, palm: Vector3, out: number) {
  const points = worldLandmarks!.map(toModel)
  const middle = points[9].clone().sub(points[0]).projectOnPlane(palm).normalize()
  const toThumb = middle.clone().cross(palm).multiplyScalar(out)
  return FINGER_ROOTS.slice(1).map((root) => {
    const bone = points[root + 1].clone().sub(points[root]).normalize()
    // A finger that bends to the palm has no clear side.
    const straight = bone.dot(middle)
    return straight < 0.4 ? 0 : clamp(Math.atan2(bone.dot(toThumb), straight), -0.35, 0.35) * clamp((straight - 0.4) / 0.4, 0, 1)
  })
}

/** The size of the hand in the picture, in picture widths for each meter. A hand near the camera looks larger. */
function handScale({ landmarks2d, worldLandmarks }: HandState, aspect: number) {
  const spread = (points: { x: number, y: number }[], yScale: number) => {
    const middle = { x: 0, y: 0 }
    for (const { x, y } of points) {
      middle.x += x / points.length
      middle.y += y / points.length
    }
    return Math.sqrt(points.reduce((sum, { x, y }) => sum + (x - middle.x) ** 2 + ((y - middle.y) * yScale) ** 2, 0))
  }
  return spread(landmarks2d, 1 / aspect) / Math.max(spread(worldLandmarks!, 1), 0.01)
}

/** Follows a value that the person keeps most of the time, and gives the difference to it. */
function createNeutral(size: number) {
  let middle = Array.from<number>({ length: size }).fill(0)
  let startedMs = Number.NEGATIVE_INFINITY
  let lastMs = Number.NEGATIVE_INFINITY

  return (values: number[], nowMs: number): number[] => {
    if (nowMs - lastMs > NEUTRAL_RESET_MS) {
      startedMs = nowMs
      middle = values.map(value => clamp(value, -NEUTRAL_LIMIT, NEUTRAL_LIMIT))
    }
    const deltaMs = Math.min(nowMs - lastMs, 200)
    lastMs = nowMs
    const share = 1 - Math.exp(-deltaMs / (nowMs - startedMs < NEUTRAL_START_MS ? 300 : NEUTRAL_FOLLOW_MS))
    middle = values.map((value, index) => {
      const next = clamp(value, -NEUTRAL_LIMIT, NEUTRAL_LIMIT)
      return middle[index] + (next - middle[index]) * share
    })
    return values.map((value, index) => value - middle[index])
  }
}

function createArmState() {
  return {
    smoothHand: createSmoother({ minCutoff: 0.8, beta: 12, leadSeconds: 0.08 }),
    smoothDepth: createSmoother({ minCutoff: 0.5, beta: 1.5 }),
    smoothTurn: createSmoother({ minCutoff: 1, beta: 2.5 }),
    smoothElbow: createSmoother({ minCutoff: 0.4, beta: 0.7 }),
    smoothFingers: createSmoother({ minCutoff: 1.2, beta: 1.5 }),
    seen: false,
    /** The last place of the hand in the picture. */
    place: undefined as { point: Landmark2D, atMs: number } | undefined,
    /** The last place that the hand model gave, and how far the wrist of the body was from it. */
    exact: undefined as { point: Landmark2D, atMs: number, offset?: { x: number, y: number } } | undefined,
    /** How far the hand is in front of the shoulder, in meters. */
    forward: 0.15,
    /** The last hand, because the detection sometimes misses one. */
    hand: undefined as HandState | undefined,
    /** The last direction of the palm, and how often the detection gave the opposite since then. */
    palm: undefined as Vector3 | undefined,
    flips: 0,
  }
}

/** The wrist of the body model. It starts at the last place that the hand model gave, so the arm does not jump. */
function bodyWrist({ exact }: ReturnType<typeof createArmState>, wrist: Landmark2D, nowMs: number): Landmark2D {
  if (!exact || nowMs - exact.atMs > SOURCE_CHANGE_MS)
    return wrist
  exact.offset ??= { x: exact.point.x - wrist.x, y: exact.point.y - wrist.y }
  const share = 1 - (nowMs - exact.atMs) / SOURCE_CHANGE_MS
  return { ...wrist, x: wrist.x + exact.offset.x * share, y: wrist.y + exact.offset.y * share }
}

/** Turns the detections of one person into the pose that a character copies like a mirror. Use one tracker for one camera session. */
export function createMirrorTracker() {
  const neutralHead = createNeutral(3)
  const neutralBody = createNeutral(3)
  const smoothHead = createSmoother({ minCutoff: 1.2, beta: 3 })
  const smoothBody = createSmoother({ minCutoff: 0.7, beta: 1.5 })
  const smoothFace = createSmoother({ minCutoff: 3, beta: 3 })
  const smoothShoulders = createSmoother({ minCutoff: 0.8, beta: 4 })
  const arms = { left: createArmState(), right: createArmState() }
  let shoulderWidth = 0
  let bodyAtMs = 0
  let body: Body | undefined
  let last: { input: PerceptionPartial, result: MirrorPose } = { input: {}, result: {} }

  function headOf({ transform }: FaceState, nowMs: number): MirrorPose['head'] {
    if (transform?.length !== 16)
      return undefined
    const up = { x: transform[4], y: transform[5] }
    const forward = { x: transform[8], y: transform[9], z: transform[10] }
    const [turn, nod, tilt] = smoothHead(neutralHead([
      -Math.atan2(forward.x, forward.z),
      -Math.asin(clamp(forward.y, -1, 1)),
      -Math.atan2(-up.x, up.y),
    ], nowMs), nowMs)
    return { turn: clamp(turn, -1.2, 1.2), nod: clamp(nod, -0.7, 0.7), tilt: clamp(tilt, -0.6, 0.6) }
  }

  function faceOf({ blendshapes }: FaceState, nowMs: number): MirrorPose['face'] {
    if (!blendshapes)
      return undefined
    const score = (name: string) => blendshapes[name] ?? 0
    // Open eyes give a value of about 0.1, and closed eyes seldom reach 1.
    const blink = (name: string) => clamp((score(name) - 0.25) / 0.35, 0, 1)
    const [blinkLeft, blinkRight, mouthOpen, smile, surprise] = smoothFace([
      blink('eyeBlinkRight'),
      blink('eyeBlinkLeft'),
      clamp(score('jawOpen') * 1.6 - 0.05, 0, 1),
      clamp((score('mouthSmileLeft') + score('mouthSmileRight')) / 2 * 1.8 - 0.03, 0, 1),
      clamp((score('browInnerUp') - 0.15) * 2.5, 0, 1),
    ], nowMs)
    return { blinkLeft, blinkRight, mouthOpen, smile, surprise }
  }

  /** Decides which hand is which. The name, the last place, and the wrist of the body can each be wrong alone. */
  function assignHands(hands: HandState[] | undefined, points: Landmark2D[], nowMs: number): Partial<Record<BodySide, HandState>> {
    const usable = hands?.filter(hand => hand.worldLandmarks?.length === 21 && hand.landmarks2d.length === 21).slice(0, 2) ?? []
    const cost = (hand: HandState, side: BodySide) => {
      const point = hand.landmarks2d[0]
      const { place } = arms[side]
      const wrist = points[POSE[side].wrist]
      return (hand.handedness.toLowerCase() === side ? 0 : 0.3 * (hand.score ?? 1))
        + (place && nowMs - place.atMs < 500 ? Math.min(gap(point, place.point), 0.4) : 0.2)
        + (wrist.visibility >= MIN_VISIBILITY && isInPicture(wrist) ? Math.min(gap(point, wrist), 0.4) * 0.5 : 0.1)
    }
    const [first, second] = usable
    if (!first)
      return {}
    if (!second)
      return cost(first, 'left') < cost(first, 'right') ? { left: first } : { right: first }
    return cost(first, 'left') + cost(second, 'right') < cost(first, 'right') + cost(second, 'left')
      ? { left: first, right: second }
      : { left: second, right: first }
  }

  interface Body {
    points: Landmark2D[]
    world: Vector3[]
    /** The smooth places of the shoulders in the picture. */
    shoulders: Record<BodySide, { x: number, y: number }>
    axes: { left: Vector3, up: Vector3, forward: Vector3 }
    aspect: number
    shown: NonNullable<MirrorPose['body']>
  }

  function armOf({ points, world, shoulders, axes, aspect }: Body, hand: HandState | undefined, side: BodySide, nowMs: number): ArmPose | undefined {
    const state = arms[side]
    const joints = POSE[side]
    const wrist = points[joints.wrist]
    const elbow = points[joints.elbow]
    // The body model guesses a wrist outside the picture, and the guess jumps. The hand model is exact, so it goes first.
    const point = hand?.landmarks2d[0]
      ?? (isInPicture(wrist) && wrist.visibility >= (state.seen ? WRIST_VISIBILITY.keep : WRIST_VISIBILITY.start) ? bodyWrist(state, wrist, nowMs) : undefined)
    if (hand)
      state.exact = { point: hand.landmarks2d[0], atMs: nowMs }
    state.seen = Boolean(point)
    if (!point)
      return undefined
    state.place = { point, atMs: nowMs }
    if (hand)
      state.hand = hand

    const bodyDistance = FOCAL_LENGTH * SHOULDER_WIDTH / shoulderWidth
    if (hand) {
      const distance = FOCAL_LENGTH / handScale(hand, aspect)
      state.forward = clamp((bodyDistance - distance) * DEPTH_TRUST, 0, ARM_LENGTH * 0.5)
    }
    const [forward] = state.smoothDepth([state.forward], nowMs)
    const handDistance = Math.max(bodyDistance - forward * PERSPECTIVE_TRUST, 0.15)

    // From the picture to meters. A hand near the camera looks farther from the middle than it is.
    const place = (at: { x: number, y: number }, distance: number) =>
      new Vector3((at.x - 0.5) * distance, -(at.y - 0.5) / aspect * distance, 0).divideScalar(FOCAL_LENGTH)
    const fromShoulder = place(point, handDistance).sub(place(shoulders[side], bodyDistance))
    fromShoulder.z = forward

    const out = side === 'left' ? 1 : -1
    const local = (value: Vector3): [number, number, number] => [value.dot(axes.left) * out, value.dot(axes.up), value.dot(axes.forward)]

    const reach = local(fromShoulder.divideScalar(ARM_LENGTH))
    // The model has narrower shoulders, so a hand that crosses the body gets a shorter way. It then stops at the same
    // part of the body as the hand of the person.
    reach[0] *= reach[0] < 0 ? MODEL_SHOULDER_WIDTH / (SHOULDER_WIDTH / ARM_LENGTH) : OUTWARD_GAIN
    // The depth of one camera is not exact. A hand in front of the body must not go into the body.
    const inFront = clamp((0.25 - reach[0]) / 0.2, 0, 1) * clamp((0.4 - reach[1]) / 0.2, 0, 1)
    reach[2] = Math.max(reach[2], 0.35 * inFront)

    const upper = local(world[joints.elbow].clone().sub(world[joints.shoulder]).normalize())
    const trust = clamp((elbow.visibility - 0.4) / 0.4, 0, 1)
    const elbowSide = HANGING_ELBOW.toArray().map((value, axis) => lerp(value, upper[axis], trust))
    // The elbow of a straight arm has no clear direction, so gravity decides.
    elbowSide[1] -= 0.2

    // Without a detected hand, the hand keeps its last turn. The hand points of the body shake too much.
    const points3d = state.hand?.worldLandmarks?.map(toModel)
    const toIndex = points3d ? points3d[5].clone().sub(points3d[0]) : new Vector3(-out, 1, 0)
    const toPinky = points3d ? points3d[17].clone().sub(points3d[0]) : new Vector3(out, 1, 0)
    const seenPalm = toIndex.clone().cross(toPinky).multiplyScalar(-out).normalize()
    // From the side, the palm and the back of a hand look the same. One opposite detection is not a turn of the hand.
    state.flips = state.palm && seenPalm.dot(state.palm) < 0 ? state.flips + 1 : 0
    const palm = state.palm && state.flips > 0 && state.flips < FLIP_VOTES ? state.palm : seenPalm
    state.palm = palm
    const fingers = toIndex.add(toPinky).normalize()
    const bends = state.hand && state.smoothFingers([...fingerCurls(state.hand), ...fingerSpreads(state.hand, seenPalm, out)], nowMs)
    const turn = state.smoothTurn([...local(fingers), ...local(palm)], nowMs)

    return {
      hand: toTuple(state.smoothHand(reach, nowMs)),
      elbow: toDirection(state.smoothElbow(elbowSide, nowMs)),
      fingers: toDirection(turn.slice(0, 3)),
      palm: toDirection(turn.slice(3)),
      shape: 'relaxed',
      curls: bends?.slice(0, 5),
      spreads: bends?.slice(5),
    }
  }

  function bodyOf(pose: PoseState | undefined, nowMs: number, aspect: number): Body | undefined {
    const points = pose?.landmarks2d
    if (!points?.length || !pose?.worldLandmarks?.length || SIDES.some(side => (points[POSE[side].shoulder].visibility ?? 0) < MIN_VISIBILITY))
      return undefined
    const world = pose.worldLandmarks.map(toModel)
    const left = world[POSE.left.shoulder].clone().sub(world[POSE.right.shoulder]).normalize()
    const leftPoint = points[POSE.left.shoulder]
    const rightPoint = points[POSE.right.shoulder]

    const [leftX, leftY, rightX, rightY] = smoothShoulders([leftPoint.x, leftPoint.y, rightPoint.x, rightPoint.y], nowMs)
    const width = Math.hypot(leftX - rightX, (leftY - rightY) / aspect)
    shoulderWidth = Math.max(width, shoulderWidth * Math.exp(-(nowMs - bodyAtMs) / WIDTH_HOLD_MS), 0.05)
    bodyAtMs = nowMs

    const [turn, tilt, sway] = smoothBody(neutralBody([
      Math.atan2(left.z, left.x),
      // `left` has the length 1. This angle stays correct for a person who stands sideways.
      -Math.asin(clamp(left.y, -1, 1)),
      ((leftX + rightX) / 2 - 0.5) * 0.8,
    ], nowMs), nowMs)

    // Her body has the same turn, so the arms use the axes of the smooth turn and not of the camera.
    const axes = {
      left: new Vector3(Math.cos(turn), 0, Math.sin(turn)),
      up: new Vector3(0, 1, 0),
      forward: new Vector3(-Math.sin(turn), 0, Math.cos(turn)),
    }
    return {
      points,
      world,
      axes,
      aspect,
      shoulders: { left: { x: leftX, y: leftY }, right: { x: rightX, y: rightY } },
      shown: { turn: clamp(turn, -0.6, 0.6), tilt: clamp(tilt, -0.35, 0.35), sway: clamp(sway, -0.25, 0.25) },
    }
  }

  function armsOf(body: Body, hands: HandState[] | undefined, nowMs: number) {
    const assigned = assignHands(hands, body.points, nowMs)
    const result: MirrorPose['arms'] = {}
    for (const side of SIDES) {
      const arm = armOf(body, assigned[side], side, nowMs)
      if (arm)
        result[otherSide(side)] = arm
    }
    return result
  }

  /**
   * `nowMs` is the time of the detection, and `aspect` is the width of the picture for a height of 1.
   * The result is `undefined` when nobody is in front of the camera.
   */
  function track(input: PerceptionPartial, nowMs: number, aspect = 4 / 3): MirrorPose | undefined {
    const { face, pose, hands } = input
    const result = { ...last.result }
    // The models do not all run for each picture. A repeated detection is not a person who stands still.
    if (face !== last.input.face) {
      const seen = face?.hasFace ? face : undefined
      const place = seen?.landmarks2d?.[1]
      result.head = seen && headOf(seen, nowMs)
      result.face = seen && faceOf(seen, nowMs)
      result.gaze = place && { turn: clamp(0.5 - place.x, -0.5, 0.5), nod: clamp(place.y - 0.45, -0.4, 0.4) }
    }
    if (pose !== last.input.pose) {
      body = bodyOf(pose, nowMs, aspect)
      result.body = body?.shown
    }
    // The hands and the body can come at different times. A repeated hand looks like a hand that stops.
    if (hands !== last.input.hands || (!hands && pose !== last.input.pose) || !body)
      result.arms = body && armsOf(body, hands, nowMs)
    last = { input: { face, pose, hands }, result }
    return result.head || result.body ? result : undefined
  }

  return { track }
}
