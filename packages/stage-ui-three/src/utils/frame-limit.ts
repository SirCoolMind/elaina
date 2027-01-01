/** The frame limit setting that draws more frames while the character moves a lot, and fewer while she is calm or unfocused. */
export const AUTO_MAX_FPS = -1

const UNFOCUSED_CALM_FPS = 30
const CALM_FPS = 60
const LIVELY_FPS = 90
/** The frames of a 60 Hz display are not exactly 16.7 ms apart, so an exact limit of 60 skips every second one there. */
const MARGIN = 1.1

/**
 * Gives the limit in frames each second for the render loop. A `maxFps` of 0 has no limit.
 *
 * The loop draws at a whole part of the display rate. A 165 Hz display gets 55 frames for 60 and 82 frames for 90.
 */
export function frameLimit(maxFps: number, isLively: boolean, isFocused = true): number {
  if (maxFps === 0)
    return Infinity
  if (maxFps !== AUTO_MAX_FPS)
    return maxFps * MARGIN
  if (isLively)
    return LIVELY_FPS * MARGIN
  return (isFocused ? CALM_FPS : UNFOCUSED_CALM_FPS) * MARGIN
}
