import type { VRM } from '@pixiv/three-vrm'
import type { VRMHumanBoneName } from '@pixiv/three-vrm-core'
import type { Object3D, Vector3 } from 'three'

import type { ArmPose, BodySide } from './arm-pose'
import type { MirrorPose } from './mirror'
import type { BodyAim, BodyOffsets, MotionDefinition, MotionFrame, VrmBodyMotionName } from './motions'

import { Euler, Quaternion } from 'three'

import { FINGER_CURLS, FINGER_SPREADS, FINGERS, solveArmPose } from './arm-pose'
import { MirrorFollow } from './mirror'
import { IDLE_FIDGETS, REST_POSES, TALK_GESTURES, THINK_POSES, VRM_BODY_MOTIONS } from './motions'

export { aimToward, cursorPointInScene, CursorWatch, reachInView } from './cursor-watch'
export type { MirrorPose } from './mirror'
export { findVrmBodyMotion, VRM_BODY_MOTIONS } from './motions'
export type { VrmBodyMotionName } from './motions'
export { SilentMouth } from './silent-mouth'

export interface BodyMotionState {
  /** She says something now, with or without a voice. */
  talking: boolean
  /** She waits for the answer of the model. */
  thinking: boolean
  /** The thing that she watches. `weight` is the part of her attention that it has, from 0 to 1. */
  watch?: { aim: BodyAim, weight: number }
  /** The pose of the person in front of the camera, while she mirrors the person. */
  mirror?: MirrorPose
}

export interface PlayMotionOptions {
  /**
   * How many times the motion plays, back to back.
   * @default 1
   */
  repeat?: number
  /** Keeps the motion until another motion or `stop` ends it. It overrides `repeat`. */
  hold?: boolean
}

interface ArmChannel {
  bones: { name: VRMHumanBoneName, node: Object3D, from: Quaternion, shown: Quaternion }[]
  upperLength: number
  lowerLength: number
  /** Seconds since the last pose change. */
  blendSeconds: number
}

/** Seconds for an arm to move from one pose to the next. */
const ARM_BLEND_SECONDS = 0.42
/** Seconds of the small dip that separates two plays of a repeated pose. */
const REPEAT_DIP_SECONDS = 0.45
const REPEAT_DIP_CROUCH = 0.22
/** The speed in radians each second where a turn to the cursor needs a higher frame rate. */
const LIVELY_SPEED = 0.25
const LIVELY_KEYS = ['spineX', 'spineY', 'spineZ', 'headX', 'headY', 'headZ'] as const
/** A longer frame is a stall. She continues instead of jumping. */
const MAX_FRAME_SECONDS = 0.1
const SPRING_STEP_SECONDS = 1 / 120
const AIM_FOLLOW_PER_SECOND = 9
const FINGER_BEND_RADIANS = 1.45
/** Degrees of the eye offset for one radian. Most models turn the eyes by a small part of the offset. */
const MIRROR_EYE_DEGREES = 90
const MIRROR_STIFFNESS = 900
const OFFSET_KEYS = ['spineX', 'spineY', 'spineZ', 'headX', 'headY', 'headZ', 'shoulders', 'weight', 'crouch', 'lift', 'eyeX', 'eyeY', 'eyelids'] as const satisfies readonly (keyof BodyOffsets)[]

const euler = new Euler()
const rotation = new Quaternion()

const randomBetween = (min: number, max: number) => min + Math.random() * (max - min)

function pickOther(length: number, current: number) {
  const next = Math.floor(Math.random() * (length - 1))
  return next >= current ? next + 1 : next
}

function easeInOut(progress: number) {
  return progress * progress * (3 - 2 * progress)
}

/** Adds a small dip to the start of a pose, so that the user can count the repeats of a still pose. */
function withRepeatDip(sample: MotionDefinition['sample']): MotionDefinition['sample'] {
  return (seconds, aim) => {
    const pose = sample(seconds, aim)
    // A motion without arms, for example a nod, already shows each repeat.
    if (seconds >= REPEAT_DIP_SECONDS || (!pose.left && !pose.right))
      return pose
    const dip = Math.sin(seconds / REPEAT_DIP_SECONDS * Math.PI) * REPEAT_DIP_CROUCH
    return { ...pose, body: { ...pose.body, crouch: (pose.body?.crouch ?? 0) + dip } }
  }
}

function sideBone(side: BodySide, bone: string) {
  return `${side}${bone}` as VRMHumanBoneName
}

/**
 * Moves the body of a VRM model like a streamer: she breathes, sways, tilts her head, talks with her hands,
 * thinks with a hand at her chin, and plays a motion for each emotion.
 *
 * The layer writes normalized bones after the idle animation of each frame. All times are seconds of the
 * render loop. Use one instance for one model.
 */
export class VrmBodyMotion {
  private seconds = 0
  private motion: { name?: VrmBodyMotionName, key: string, startedAt: number, sample: MotionDefinition['sample'] }
  /** The last pose of a rest or of speech. A motion without arms, for example a nod, keeps it. */
  private quietSample: MotionDefinition['sample'] = REST_POSES[0]
  private oneShot?: { name: VrmBodyMotionName, startedAt: number, duration: number, repeatsLeft: number, persists: boolean }
  private nextChangeAt = 0
  private nextFidgetAt = randomBetween(14, 26)
  private restIndex = 0
  private talkIndex = 0
  private thinkIndex = 0
  private mode: 'rest' | 'talk' | 'think' = 'rest'

  /** The head pose that she holds until the next tilt. */
  private readonly attention = { tilt: 0, turn: 0, nod: 0, until: 0 }
  private readonly offsets = Object.fromEntries(OFFSET_KEYS.map(key => [key, 0])) as unknown as BodyOffsets
  private readonly velocities = Object.fromEntries(OFFSET_KEYS.map(key => [key, 0])) as unknown as BodyOffsets
  private energy = 0
  private isWatching = false
  /** The direction of the watched thing. It follows a fast cursor softly, so a pointing arm does not shake. */
  private readonly aim: BodyAim = { turn: 0, nod: 0 }
  private readonly mirror = new MirrorFollow()

  /** The pose of the idle animation. The mixer writes only changed values, so each frame starts from this pose. */
  private readonly basePose: { node: Object3D, quaternion: Quaternion }[] = []
  private readonly baseHips?: { node: Object3D, position: Vector3 }
  private readonly arms: Partial<Record<BodySide, ArmChannel>> = {}
  private readonly legLength: number
  /** VRM 0.x models face -Z, so their X and Z axes point the other way. */
  private readonly flip: 1 | -1

  constructor(private readonly vrm: VRM) {
    this.flip = vrm.meta?.metaVersion === '0' ? -1 : 1
    this.motion = { key: 'rest:0', startedAt: 0, sample: REST_POSES[0] }

    const names: VRMHumanBoneName[] = ['spine', 'chest', 'upperChest', 'neck', 'head']
    for (const side of ['left', 'right'] as const) {
      names.push(sideBone(side, 'Shoulder'), sideBone(side, 'UpperLeg'), sideBone(side, 'LowerLeg'), sideBone(side, 'Foot'))
      const armNames = [sideBone(side, 'UpperArm'), sideBone(side, 'LowerArm'), sideBone(side, 'Hand')]
      for (const finger of FINGERS) {
        for (const joint of finger === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'])
          armNames.push(sideBone(side, `${finger}${joint}`))
      }
      names.push(...armNames)

      const lower = this.bone(sideBone(side, 'LowerArm'))
      const hand = this.bone(sideBone(side, 'Hand'))
      if (!this.bone(sideBone(side, 'UpperArm')) || !lower || !hand)
        continue
      this.arms[side] = {
        bones: armNames.flatMap((name) => {
          const node = this.bone(name)
          return node ? [{ name, node, from: node.quaternion.clone(), shown: node.quaternion.clone() }] : []
        }),
        upperLength: lower.position.length(),
        lowerLength: hand.position.length(),
        blendSeconds: ARM_BLEND_SECONDS,
      }
    }

    for (const name of names) {
      const node = this.bone(name)
      if (node)
        this.basePose.push({ node, quaternion: node.quaternion.clone() })
    }
    const hips = this.bone('hips')
    if (hips)
      this.baseHips = { node: hips, position: hips.position.clone() }
    this.legLength = (this.bone('leftLowerLeg')?.position.length() ?? 0) + (this.bone('leftFoot')?.position.length() ?? 0)
  }

  /** The motion that plays now. It is `undefined` while she rests, talks, or thinks. */
  get playing() {
    return this.oneShot?.name
  }

  /** Whether a held or repeated motion plays now. An emotion must not end it. */
  get isPersisting() {
    return this.oneShot?.persists ?? false
  }

  /** Whether she moves so much that a higher frame rate shows. The small tilts and sways of a rest do not count. */
  get isLively() {
    return Boolean(this.oneShot) || this.mode === 'talk' || this.mirror.weight > 0
      || (this.isWatching && LIVELY_KEYS.some(key => Math.abs(this.velocities[key]) > LIVELY_SPEED))
  }

  /** The state of the pose, for diagnostics: a motion name, or the kind and number of a quiet pose. */
  get poseKey() {
    return this.motion.key
  }

  /** The eye turn in degrees, on top of the gaze target. */
  get eyeOffset() {
    return { yaw: this.offsets.eyeY, pitch: this.offsets.eyeX }
  }

  /** How far a glare closes the eyes, from 0 to 1. */
  get eyelids() {
    return Math.min(1, Math.max(0, this.offsets.eyelids))
  }

  /** The face of the mirrored person, and how much she copies it from 0 to 1. */
  get mirroredFace() {
    return { ...this.mirror.pose.face, weight: this.mirror.weight }
  }

  /** Plays a motion at the time of the last rendered frame. A motion that plays already continues. */
  play(name: VrmBodyMotionName, { repeat = 1, hold = false }: PlayMotionOptions = {}) {
    const isHeld = this.oneShot?.duration === Infinity
    const continues = hold ? isHeld : repeat <= 1
    if (continues && this.oneShot?.name === name && this.seconds - this.oneShot.startedAt < this.oneShot.duration * 0.6)
      return
    const { duration = 3, holdAt = Infinity, sample }: MotionDefinition = VRM_BODY_MOTIONS[name]
    this.oneShot = { name, startedAt: this.seconds, duration: hold ? Infinity : duration, repeatsLeft: hold ? 0 : repeat - 1, persists: hold || repeat > 1 }
    this.nextFidgetAt = this.seconds + randomBetween(14, 26)
    this.setMotion(`${name}@${this.seconds}`, hold ? (seconds, aim) => sample(Math.min(seconds, holdAt), aim) : sample, name)
  }

  /** Ends the motion that plays now, also a held one. She goes back to her quiet pose. */
  stop() {
    if (!this.oneShot)
      return
    this.oneShot = undefined
    this.nextChangeAt = 0
    this.nextFidgetAt = this.seconds + randomBetween(14, 26)
  }

  /** Removes the pose of the last frame. Call it before the idle animation updates. */
  beforeAnimation() {
    for (const { node, quaternion } of this.basePose)
      node.quaternion.copy(quaternion)
    if (this.baseHips)
      this.baseHips.node.position.copy(this.baseHips.position)
  }

  /**
   * Adds the pose of this frame. Call it after the idle animation and before the humanoid updates.
   * Returns the motion that she started by herself in this frame, so the caller can show the face for it.
   */
  afterAnimation(deltaSeconds: number, state: BodyMotionState): VrmBodyMotionName | undefined {
    for (const entry of this.basePose)
      entry.quaternion.copy(entry.node.quaternion)
    if (this.baseHips)
      this.baseHips.position.copy(this.baseHips.node.position)

    const delta = Math.min(MAX_FRAME_SECONDS, Math.max(0, deltaSeconds))
    this.seconds += delta
    this.mirror.update(delta, state.mirror)
    const started = this.selectMotion(state)

    this.isWatching = Boolean(state.watch?.weight)
    if (state.watch) {
      const follow = 1 - Math.exp(-delta * AIM_FOLLOW_PER_SECOND)
      this.aim.turn += (state.watch.aim.turn - this.aim.turn) * follow
      this.aim.nod += (state.watch.aim.nod - this.aim.nod) * follow
      this.aim.reach = state.watch.aim.reach
    }
    const pose = this.motion.sample(this.seconds - this.motion.startedAt, this.aim)
    this.updateOffsets(pose, state, delta)
    this.applyBody()
    const quiet = this.quietSample(this.seconds)
    this.applyArm('left', pose.left ?? quiet.left, delta)
    this.applyArm('right', pose.right ?? quiet.right, delta)
    return started
  }

  private bone(name: VRMHumanBoneName) {
    return this.vrm.humanoid.getNormalizedBoneNode(name) ?? undefined
  }

  private setMotion(key: string, sample: MotionDefinition['sample'], name?: VrmBodyMotionName) {
    if (this.motion.key === key)
      return
    this.motion = { key, name, sample, startedAt: this.seconds }
    if (!name)
      this.quietSample = sample
    for (const arm of Object.values(this.arms)) {
      arm.blendSeconds = 0
      for (const bone of arm.bones)
        bone.from.copy(bone.shown)
    }
  }

  /** Chooses the pose. Returns a motion that she starts by herself. */
  private selectMotion({ talking, thinking, watch, mirror }: BodyMotionState): VrmBodyMotionName | undefined {
    const mode = talking ? 'talk' : thinking ? 'think' : 'rest'
    if (mode !== this.mode) {
      this.mode = mode
      this.nextChangeAt = 0
      this.thinkIndex = -1
      this.attention.until = 0
      this.nextFidgetAt = this.seconds + randomBetween(14, 26)
    }
    if (this.oneShot) {
      if (this.seconds - this.oneShot.startedAt < this.oneShot.duration)
        return
      if (this.oneShot.repeatsLeft > 0) {
        const { name } = this.oneShot
        this.oneShot.repeatsLeft -= 1
        this.oneShot.startedAt = this.seconds
        this.setMotion(`${name}@${this.seconds}`, withRepeatDip(VRM_BODY_MOTIONS[name].sample), name)
        return
      }
      this.oneShot = undefined
      this.nextChangeAt = 0
    }

    if (mode === 'rest' && !watch && !mirror && this.seconds >= this.nextFidgetAt) {
      const fidget = IDLE_FIDGETS[Math.floor(Math.random() * IDLE_FIDGETS.length)]
      this.play(fidget)
      return fidget
    }
    if (this.seconds < this.nextChangeAt)
      return
    if (mode === 'think') {
      this.thinkIndex = (this.thinkIndex + 1) % THINK_POSES.length
      this.setMotion(`think:${this.thinkIndex}`, THINK_POSES[this.thinkIndex], 'think')
      this.nextChangeAt = this.seconds + randomBetween(5, 8)
    }
    else if (mode === 'talk') {
      this.talkIndex = pickOther(TALK_GESTURES.length, this.talkIndex)
      this.setMotion(`talk:${this.talkIndex}`, TALK_GESTURES[this.talkIndex])
      this.nextChangeAt = this.seconds + randomBetween(1.5, 3)
    }
    else {
      this.restIndex = pickOther(REST_POSES.length, this.restIndex)
      this.setMotion(`rest:${this.restIndex}`, REST_POSES[this.restIndex])
      this.nextChangeAt = this.seconds + randomBetween(7, 13)
    }
  }

  private updateOffsets(pose: MotionFrame, { talking, watch }: BodyMotionState, delta: number) {
    const t = this.seconds
    this.energy += ((talking ? 1 : 0) - this.energy) * Math.min(1, delta * 4)

    // A streamer holds a head tilt for a moment, and then moves to the next one. She does it faster while she talks.
    const attention = this.attention
    if (t >= attention.until) {
      const side = attention.tilt > 0 ? -1 : 1
      attention.tilt = side * randomBetween(0.03, 0.2)
      attention.turn = randomBetween(-0.14, 0.14)
      attention.nod = randomBetween(-0.05, 0.07)
      attention.until = t + (talking ? randomBetween(0.7, 1.7) : randomBetween(2, 4.5))
    }
    // A named motion and the thinking pose bring their own head pose, so only a part of the tilt stays.
    const watched = watch?.weight ?? 0
    const mirrored = this.mirror.weight
    const { head, body, gaze } = this.mirror.pose
    const free = (this.motion.name ? 0.25 : 1) * (1 - watched * 0.7) * (1 - mirrored)
    const breath = Math.sin(t * 1.75)
    const speech = this.energy
    const look = this.vrm.lookAt
    const gazeTurn = look ? Math.max(-0.35, Math.min(0.35, look.yaw * Math.PI / 180 * 0.35)) : 0
    const gazeNod = look ? Math.max(-0.2, Math.min(0.2, look.pitch * Math.PI / 180 * 0.35)) : 0

    // Her head takes most of the turn to the watched thing and her chest a little. Her eyes do the rest.
    const watchTurn = Math.max(-1.3, Math.min(1.3, this.aim.turn)) * watched
    const watchNod = Math.max(-0.8, Math.min(0.8, this.aim.nod)) * watched

    const target: BodyOffsets = {
      spineX: breath * 0.012 + Math.sin(t * 2.9) * 0.02 * speech,
      spineY: attention.turn * 0.45 * free + watchTurn * 0.25 + Math.sin(t * 0.61) * 0.03,
      spineZ: attention.tilt * 0.4 * free + Math.sin(t * 0.83) * 0.025,
      headX: attention.nod * free + gazeNod * free + watchNod * 0.6 + (Math.sin(t * 5.3) * 0.028 + Math.sin(t * 8.1 + 1) * 0.018) * speech,
      headY: attention.turn * free + gazeTurn * free + watchTurn * 0.65 + Math.sin(t * 0.47 + 2) * 0.03,
      headZ: attention.tilt * free + Math.sin(t * 0.71 + 1) * 0.025,
      shoulders: breath * 0.012,
      weight: Math.sin(t * 0.83) * 0.03 + attention.tilt * 0.12 * free,
      crouch: 0.03 + breath * 0.008,
      lift: 0,
      eyeX: Math.sin(Math.floor(t * 0.9) * 12.9898) * 8 * (1 - watched) * (1 - mirrored),
      eyeY: Math.sin(Math.floor(t * 0.9) * 78.233) * 14 * (1 - watched) * (1 - mirrored),
      eyelids: 0,
    }
    for (const key of OFFSET_KEYS)
      target[key] += (pose.body?.[key] ?? 0) * (1 - mirrored)

    // The neck sits on the turned chest, so the head adds only the rest of its turn.
    target.spineY += body.turn * mirrored
    target.spineZ += body.tilt * mirrored
    target.weight += body.sway * mirrored
    target.headX += head.nod * mirrored
    target.headY += (head.turn - body.turn) * mirrored
    target.headZ += (head.tilt - body.tilt) * mirrored
    target.eyeX += gaze.nod * MIRROR_EYE_DEGREES * mirrored
    target.eyeY += gaze.turn * MIRROR_EYE_DEGREES * mirrored

    for (const key of OFFSET_KEYS) {
      // Jumps and eyes must follow at once. The rest moves like a soft body with a small overshoot.
      const soft = key.startsWith('head') ? 120 : 70
      // The person moves like a soft body already, so she follows the camera almost at once.
      const stiffness = key === 'lift' || key === 'crouch' ? 900 : key === 'eyeX' || key === 'eyeY' ? 700 : soft + (MIRROR_STIFFNESS - soft) * mirrored
      const damping = 2 * Math.sqrt(stiffness) * 0.78
      for (let left = delta; left > 0; left -= SPRING_STEP_SECONDS) {
        const step = Math.min(left, SPRING_STEP_SECONDS)
        this.velocities[key] += ((target[key] - this.offsets[key]) * stiffness - this.velocities[key] * damping) * step
        this.offsets[key] += this.velocities[key] * step
      }
    }
  }

  private rotate(name: VRMHumanBoneName, x: number, y: number, z: number) {
    const node = this.bone(name)
    if (node)
      node.quaternion.premultiply(rotation.setFromEuler(euler.set(x * this.flip, y, z * this.flip)))
  }

  private applyBody() {
    const { spineX, spineY, spineZ, headX, headY, headZ, shoulders, weight, crouch, lift } = this.offsets
    this.rotate('spine', spineX * 0.4, spineY * 0.35, spineZ * 0.4 + weight * 0.5)
    this.rotate('chest', spineX * 0.35, spineY * 0.35, spineZ * 0.35)
    this.rotate('upperChest', spineX * 0.25, spineY * 0.3, spineZ * 0.25)
    this.rotate('neck', headX * 0.4, headY * 0.4, headZ * 0.4)
    this.rotate('head', headX * 0.6, headY * 0.6, headZ * 0.6)
    this.rotate('leftShoulder', 0, 0, shoulders)
    this.rotate('rightShoulder', 0, 0, -shoulders)

    const bend = Math.acos(1 - Math.min(0.6, Math.max(0, crouch * 0.5)))
    for (const side of ['left', 'right'] as const) {
      this.rotate(sideBone(side, 'UpperLeg'), -bend, 0, weight)
      this.rotate(sideBone(side, 'LowerLeg'), bend * 2, 0, 0)
      this.rotate(sideBone(side, 'Foot'), -bend, 0, -weight)
    }
    if (this.baseHips) {
      const position = this.baseHips.node.position
      position.x -= Math.sin(weight) * this.legLength * this.flip
      position.y += lift * this.legLength - (1 - Math.cos(bend)) * this.legLength
    }
  }

  private applyArm(side: BodySide, pose: ArmPose | undefined, delta: number) {
    const arm = this.arms[side]
    if (!arm)
      return

    if (pose)
      this.writeArmPose(side, arm, pose)

    arm.blendSeconds += delta
    const progress = easeInOut(Math.min(1, arm.blendSeconds / ARM_BLEND_SECONDS))
    for (const bone of arm.bones) {
      if (progress < 1)
        bone.node.quaternion.copy(rotation.copy(bone.from).slerp(bone.node.quaternion, progress))
      bone.shown.copy(bone.node.quaternion)
    }

    // `shown` keeps her own pose. She goes back to it when the camera loses the arm.
    const mirrored = this.mirror.arm(side)
    if (!mirrored)
      return
    this.writeArmPose(side, arm, mirrored.pose)
    for (const bone of arm.bones)
      bone.node.quaternion.copy(rotation.copy(bone.shown).slerp(bone.node.quaternion, mirrored.weight))
  }

  private writeArmPose(side: BodySide, arm: ArmChannel, pose: ArmPose) {
    const solved = solveArmPose(pose, side, arm.upperLength, arm.lowerLength)
    this.writeBone(sideBone(side, 'UpperArm'), solved.upperArm)
    this.writeBone(sideBone(side, 'LowerArm'), solved.lowerArm)
    this.writeBone(sideBone(side, 'Hand'), solved.hand)

    const mirror = side === 'left' ? 1 : -1
    const curls = pose.curls ?? FINGER_CURLS[pose.shape]
    const spreads = pose.spreads ?? FINGER_SPREADS[pose.shape]
    FINGERS.forEach((finger, index) => {
      const bend = curls[index] * FINGER_BEND_RADIANS
      if (finger === 'Thumb') {
        this.writeEuler(sideBone(side, 'ThumbMetacarpal'), 0, bend * 0.35 * mirror, 0)
        this.writeEuler(sideBone(side, 'ThumbProximal'), 0, bend * 0.5 * mirror, 0)
        this.writeEuler(sideBone(side, 'ThumbDistal'), 0, bend * 0.6 * mirror, 0)
        return
      }
      this.writeEuler(sideBone(side, `${finger}Proximal`), 0, -(spreads?.[index - 1] ?? 0) * mirror, -bend * mirror)
      this.writeEuler(sideBone(side, `${finger}Intermediate`), 0, 0, -bend * 1.1 * mirror)
      this.writeEuler(sideBone(side, `${finger}Distal`), 0, 0, -bend * 0.7 * mirror)
    })
  }

  private writeEuler(name: VRMHumanBoneName, x: number, y: number, z: number) {
    this.writeBone(name, rotation.setFromEuler(euler.set(x, y, z)))
  }

  private writeBone(name: VRMHumanBoneName, value: Quaternion) {
    this.bone(name)?.quaternion.set(value.x * this.flip, value.y, value.z * this.flip, value.w)
  }
}
