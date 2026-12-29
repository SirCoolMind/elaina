import type { VRM } from '@pixiv/three-vrm'
import type { PerspectiveCamera, Vector2 } from 'three'

import type { BodyAim } from './motions'

import { MathUtils, Quaternion, Vector3 } from 'three'

/** What she does about the cursor, besides the look. */
export type CursorReaction = 'point' | 'starstruck'

export interface CursorWatchInput {
  /** The cursor in the client coordinates of the scene. */
  cursor?: { x: number, y: number }
  /** The height of the scene in the same coordinates. */
  viewHeight: number
  /** Whether she has nothing else to do. Speech, thought, and other motions come first. */
  idle: boolean
}

const WATCH_SECONDS = 15
/** The pause between two watches, so she does not stare at a user who works. */
const REST_SECONDS = { min: 20, max: 40 } as const
/** The pause after speech, thought, or another motion. */
const BUSY_REST_SECONDS = 4
const BLEND_SECONDS = 0.5
/** The time over which the travel of the cursor counts as one movement. */
const TRAVEL_SECONDS = 0.3
/** Travel in scene heights. A smaller travel is a hand that rests on the mouse. */
const MOVE_TRAVEL = 0.06
/** A travel like a shooting star. */
const DASH_TRAVEL = 1.2
const FIRST_REACTION_SECONDS = 1.2
const REACTION_GAP_SECONDS = 6
/** The place of the cursor between the camera and her head. It is near her, so her head turns enough. */
const CURSOR_DEPTH = 0.8

/**
 * Decides when she watches the cursor. A cursor that moves while she is idle holds her attention for 15 seconds.
 *
 * All times are seconds of the render loop. Call `update` once for each frame.
 */
export class CursorWatch {
  private remaining = 0
  private rest = 2
  private travel = 0
  private untilReaction = 0
  private dashed = false
  private blend = 0
  private last?: { x: number, y: number }

  /** How much of her attention the cursor has, from 0 to 1. */
  get weight() {
    return this.blend * this.blend * (3 - 2 * this.blend)
  }

  update(deltaSeconds: number, { cursor, viewHeight, idle }: CursorWatchInput): CursorReaction | undefined {
    const step = cursor && this.last && viewHeight > 0
      ? Math.hypot(cursor.x - this.last.x, cursor.y - this.last.y) / viewHeight
      : 0
    this.last = cursor && { ...cursor }
    this.travel = this.travel * Math.exp(-deltaSeconds / TRAVEL_SECONDS) + step

    if (!idle) {
      this.remaining = 0
      this.rest = Math.max(this.rest - deltaSeconds, BUSY_REST_SECONDS)
    }
    else if (this.remaining > 0) {
      this.remaining -= deltaSeconds
      if (this.remaining <= 0)
        this.rest = REST_SECONDS.min + Math.random() * (REST_SECONDS.max - REST_SECONDS.min)
    }
    else {
      this.rest -= deltaSeconds
      if (this.rest <= 0 && this.travel > MOVE_TRAVEL) {
        this.remaining = WATCH_SECONDS
        this.untilReaction = FIRST_REACTION_SECONDS
        this.dashed = false
      }
    }

    const watching = this.remaining > 0
    this.blend = Math.min(1, Math.max(0, this.blend + (watching ? 1 : -1) * deltaSeconds / BLEND_SECONDS))
    if (!watching)
      return undefined

    this.untilReaction -= deltaSeconds
    this.dashed ||= this.travel > DASH_TRAVEL
    if (this.untilReaction > 0 || this.travel < MOVE_TRAVEL)
      return undefined
    const reaction = this.dashed ? 'starstruck' : 'point'
    this.dashed = false
    this.untilReaction = REACTION_GAP_SECONDS
    return reaction
  }
}

const rayDirection = new Vector3()
const forward = new Vector3()
const toHead = new Vector3()
const sceneRotation = new Quaternion()

/** Finds the point in the scene that the cursor covers, between the camera and her head. */
export function cursorPointInScene(camera: PerspectiveCamera, cursor: Vector2, head: Vector3, target: Vector3): Vector3 {
  target.setFromMatrixPosition(camera.matrixWorld)
  camera.getWorldDirection(forward)
  rayDirection.set(cursor.x, cursor.y, 0.5).unproject(camera).sub(target).normalize()
  const depth = Math.max(0.1, toHead.copy(head).sub(target).dot(forward)) * CURSOR_DEPTH
  return target.addScaledVector(rayDirection, depth / Math.max(0.05, rayDirection.dot(forward)))
}

/** How far she stretches her arm, so that the hand stays in a view that shows this height around her. */
export function reachInView(camera: PerspectiveCamera, head: Vector3, modelHeight: number) {
  const distance = toHead.setFromMatrixPosition(camera.matrixWorld).distanceTo(head)
  const halfView = distance * Math.tan(MathUtils.degToRad(camera.fov / 2)) / modelHeight
  return MathUtils.clamp(0.1 + halfView * 1.5, 0.3, 0.82)
}

/** The direction from her head to a point, relative to the front of the model. */
export function aimToward(vrm: VRM, head: Vector3, point: Vector3): BodyAim {
  const facing = vrm.meta?.metaVersion === '0' ? -1 : 1
  toHead.copy(point).sub(head).applyQuaternion(vrm.scene.getWorldQuaternion(sceneRotation).invert()).normalize()
  return {
    turn: Math.atan2(toHead.x * facing, toHead.z * facing),
    nod: -Math.asin(Math.min(1, Math.max(-1, toHead.y))),
  }
}
