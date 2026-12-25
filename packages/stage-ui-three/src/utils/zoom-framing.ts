import type { Vec3 } from '../stores/model-store'

import { MathUtils } from 'three'

/**
 * The distance from the camera target to the top of the view that keeps the hair visible, as a part of the model height.
 * The model origin is at 70% of the height, so the hair ends 30% above it. The rest is a margin for motion.
 */
const HEADROOM = 0.325
/** Half of the smallest view height, as a part of the model height. The view then shows the head and the neck. */
const CLOSEST_HALF_VIEW = 0.11

function halfViewSlope(fov: number) {
  return Math.tan(MathUtils.degToRad(fov / 2))
}

/**
 * Tells how far the camera and its target move up from the model origin at one zoom distance.
 *
 * The lift is 0 while the view shows the hair. Closer than that, the top of the view stays just above the hair, so the
 * view closes in on the face and not on the chest.
 */
export function resolveZoomLift(modelSize: Vec3, distance: number, fov: number): number {
  return Math.max(0, modelSize.y * HEADROOM - distance * halfViewSlope(fov))
}

/** The shortest camera distance that still shows the whole face. */
export function resolveClosestDistance(modelSize: Vec3, fov: number): number {
  return Math.max(modelSize.z, modelSize.y * CLOSEST_HALF_VIEW / halfViewSlope(fov))
}
