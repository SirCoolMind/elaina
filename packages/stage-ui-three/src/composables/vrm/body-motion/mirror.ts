import type { Vector3Tuple } from 'three'

import type { ArmPose, BodySide } from './arm-pose'

import { FINGER_CURLS, FINGER_SPREADS } from './arm-pose'
import { handAtSide } from './motions'

export type { ArmPose, BodySide, FingerCurls } from './arm-pose'

/**
 * The pose of a person in front of a camera, as the character copies it like a mirror.
 *
 * All directions are already mirrored: the left arm of the character has the pose of the right arm of the person.
 * All angles are radians. A missing part is a part that the camera does not see. A missing arm hangs at her side.
 */
export interface MirrorPose {
  /** Positive `turn` is to the left of the character, positive `nod` is down, and positive `tilt` is to her right shoulder. */
  head?: { turn: number, nod: number, tilt: number }
  /** `turn` and `tilt` are as for the head. `sway` moves her sideways, and positive is to her right. */
  body?: { turn: number, tilt: number, sway: number }
  /** Where the person is, as seen by the character. */
  gaze?: { turn: number, nod: number }
  arms?: Partial<Record<BodySide, ArmPose>>
  /** Each value is from 0 to 1. The sides are those of the character. */
  face?: { blinkLeft: number, blinkRight: number, mouthOpen: number, smile: number, surprise: number }
}

const BLEND_SECONDS = 0.45
/** The poses are smooth already. This only fills the frames between two of them. */
const FOLLOW_PER_SECOND = 32
/** An arm that the camera loses stays for a moment, because the detection often finds it again. Then it goes down slowly. */
const LOST_ARM_SECONDS = 1
const LOWER_PER_SECOND = 5
const VECTOR_KEYS = ['hand', 'elbow', 'fingers', 'palm'] as const

interface MirroredArm {
  pose?: ArmPose
  blend: number
  unseenSeconds: number
}

const curlsOf = ({ curls, shape }: ArmPose) => curls ?? FINGER_CURLS[shape]
const spreadsOf = ({ spreads, shape }: ArmPose) => spreads ?? FINGER_SPREADS[shape] ?? [0, 0, 0, 0]
const smooth = (value: number) => value * value * (3 - 2 * value)
const step = (value: number, on: boolean, delta: number) => Math.min(1, Math.max(0, value + (on ? 1 : -1) * delta / BLEND_SECONDS))

/** Makes the camera poses, which are slower than the frames and shake a little, smooth. All times are seconds of the render loop. */
export class MirrorFollow {
  /** The last pose. A part stays while its weight goes back to 0, so nothing jumps when the camera loses the person. */
  readonly pose: Required<Omit<MirrorPose, 'arms'>> = {
    head: { turn: 0, nod: 0, tilt: 0 },
    body: { turn: 0, tilt: 0, sway: 0 },
    gaze: { turn: 0, nod: 0 },
    face: { blinkLeft: 0, blinkRight: 0, mouthOpen: 0, smile: 0, surprise: 0 },
  }

  private readonly arms: Record<BodySide, MirroredArm> = {
    left: { blend: 0, unseenSeconds: 0 },
    right: { blend: 0, unseenSeconds: 0 },
  }

  private blend = 0

  /** How much she copies the person, from 0 to 1. */
  get weight() {
    return smooth(this.blend)
  }

  arm(side: BodySide): { pose: ArmPose, weight: number } | undefined {
    const { pose, blend } = this.arms[side]
    return pose && blend > 0 ? { pose, weight: smooth(blend) } : undefined
  }

  update(delta: number, next?: MirrorPose) {
    const present = Boolean(next?.head || next?.body)
    const follow = this.blend === 0 ? 1 : 1 - Math.exp(-delta * FOLLOW_PER_SECOND)
    this.blend = step(this.blend, present, delta)
    for (const part of ['head', 'body', 'gaze', 'face'] as const) {
      const values = next?.[part] as Record<string, number> | undefined
      const shown = this.pose[part] as Record<string, number>
      for (const key of values ? Object.keys(shown) : [])
        shown[key] += (values![key] - shown[key]) * follow
    }

    for (const side of ['left', 'right'] as const) {
      const arm = this.arms[side]
      const seen = next?.arms?.[side]
      arm.unseenSeconds = seen ? 0 : arm.unseenSeconds + delta
      const held = arm.unseenSeconds < LOST_ARM_SECONDS ? arm.pose : undefined
      const pose = present ? seen ?? held ?? handAtSide : undefined
      const armFollow = arm.blend === 0 ? 1 : 1 - Math.exp(-delta * (seen ? FOLLOW_PER_SECOND : LOWER_PER_SECOND))
      arm.blend = step(arm.blend, Boolean(pose), delta)
      if (!pose)
        continue
      const previous = arm.pose
      arm.pose = { ...pose }
      if (!previous)
        continue
      const move = (from: readonly number[], to: readonly number[]) => to.map((value, index) => from[index] + (value - from[index]) * armFollow)
      for (const key of VECTOR_KEYS)
        arm.pose[key] = move(previous[key], pose[key]) as Vector3Tuple
      arm.pose.curls = move(curlsOf(previous), curlsOf(pose))
      arm.pose.spreads = move(spreadsOf(previous), spreadsOf(pose))
    }
  }
}
