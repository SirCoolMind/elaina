import type { Vec3 } from '../stores/model-store'

import { MathUtils, Vector3 } from 'three'

/**
 * The distance from the camera target to the top of the view that keeps the hair visible, as a part of the model height.
 * The model origin is at 70% of the height, so the hair ends 30% above it. The rest is a margin for motion.
 */
const HEADROOM = 0.34
/** Half of the smallest view height, as a part of the model height. The view then shows the head and the neck. */
const CLOSEST_HALF_VIEW = 0.11

function halfViewSlope(fov: number) {
  return Math.tan(MathUtils.degToRad(fov / 2))
}

/** Half of the view height that shows the whole body, as a part of the model height. */
const FULL_HALF_VIEW = 0.54
/** Half of the view height of each view, as a part of the model height. */
const VIEW_HALF_HEIGHTS = { full: FULL_HALF_VIEW, bust: 0.21, hair: 0.13 } as const
/** The direction from the model origin to the camera. The camera is in front of the character and a little above. */
const FRONT = new Vector3(0, 0.125, -0.92).normalize()

/** The part of the character that the camera shows. `hair` is a close view of the head. */
export type CharacterView = keyof typeof VIEW_HALF_HEIGHTS

/**
 * Tells how far the camera and its target move up from the model origin at one zoom distance.
 *
 * The top of the view stays just above the hair, so the view closes in on the face and not on the chest. A far view
 * opens down to the feet. Farther than that, the body stays in the center of the view.
 */
export function resolveZoomLift(modelSize: Vec3, distance: number, fov: number): number {
  return Math.max(modelSize.y * (HEADROOM - FULL_HALF_VIEW), modelSize.y * HEADROOM - distance * halfViewSlope(fov))
}

/** The shortest camera distance that still shows the whole face. */
export function resolveClosestDistance(modelSize: Vec3, fov: number): number {
  return Math.max(modelSize.z, modelSize.y * CLOSEST_HALF_VIEW / halfViewSlope(fov))
}

/** The camera for a view: its distance and its place, relative to the model origin and without the lift of the zoom. */
export function resolveCharacterView(view: CharacterView, modelSize: Vec3, fov: number): { distance: number, offset: Vec3 } {
  const distance = Math.max(resolveClosestDistance(modelSize, fov), modelSize.y * VIEW_HALF_HEIGHTS[view] / halfViewSlope(fov))
  const { x, y, z } = FRONT.clone().multiplyScalar(distance)
  return { distance, offset: { x, y, z } }
}
