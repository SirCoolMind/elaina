export interface SmootherOptions {
  /** The cutoff in hertz while nothing moves. A lower value shakes less. */
  minCutoff: number
  /** The added cutoff in hertz for a speed of one unit each second. A higher value follows a fast movement sooner. */
  beta: number
  /** How far ahead a clear movement goes, in seconds. It hides the time that the detection needs. */
  leadSeconds?: number
}

/** A longer pause is a new start, not a movement. */
const RESTART_MS = 700
/** The cutoff in hertz for the speed. A lower value notices the start of a movement later. */
const SPEED_CUTOFF = 4
/** The speed in units each second where the lead starts. The lead is complete at twice this speed. */
const LEAD_SPEED = 0.3
/** The largest lead in units, so a wrong detection does not throw the value far away. */
const MAX_LEAD = 0.12

const alpha = (cutoff: number, seconds: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * seconds))

/**
 * Smooths values that belong together, for example the parts of one direction, with a One Euro filter.
 *
 * The filter is strong while the values are almost still, so they do not shake. It is weak while they move, so they do
 * not come late. See https://gery.casiez.net/1euro/.
 */
export function createSmoother({ minCutoff, beta, leadSeconds = 0 }: SmootherOptions) {
  let last: { values: number[], raw: number[], speeds: number[], atMs: number } | undefined

  return (values: number[], nowMs: number): number[] => {
    if (!last || nowMs - last.atMs > RESTART_MS) {
      last = { values, raw: values, speeds: values.map(() => 0), atMs: nowMs }
      return values
    }
    const seconds = Math.max(nowMs - last.atMs, 1) / 1000
    const { values: shown, raw, speeds: oldSpeeds } = last
    const speedShare = alpha(SPEED_CUTOFF, seconds)
    const speeds = values.map((value, index) => oldSpeeds[index] + ((value - raw[index]) / seconds - oldSpeeds[index]) * speedShare)
    const speed = Math.hypot(...speeds)
    const share = alpha(minCutoff + beta * speed, seconds)
    const next = values.map((value, index) => shown[index] + (value - shown[index]) * share)
    last = { values: next, raw: values, speeds, atMs: nowMs }
    const lead = Math.min(leadSeconds * Math.min(Math.max(speed / LEAD_SPEED - 1, 0), 1), MAX_LEAD / Math.max(speed, 0.01))
    return next.map((value, index) => value + speeds[index] * lead)
  }
}
