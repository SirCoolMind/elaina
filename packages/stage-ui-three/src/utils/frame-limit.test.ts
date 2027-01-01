import { describe, expect, it } from 'vitest'

import { AUTO_MAX_FPS, frameLimit } from './frame-limit'

/** The loop draws the first display frame that comes after `1000 / limit` ms. */
function drawnFps(displayHz: number, limit: number) {
  return displayHz / Math.ceil(displayHz / limit)
}

describe('frameLimit', () => {
  it('draws more frames on a fast display only while the character is lively', () => {
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, false))).toBe(55)
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, true))).toBe(82.5)
    expect(drawnFps(60, frameLimit(AUTO_MAX_FPS, true))).toBe(60)
  })

  it('lowers the auto limit only when calm and unfocused', () => {
    expect(drawnFps(60, frameLimit(AUTO_MAX_FPS, false, false))).toBe(30)
    expect(drawnFps(60, frameLimit(AUTO_MAX_FPS, false, true))).toBe(60)
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, false, false))).toBe(33)
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, false, true))).toBe(55)
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, true, false))).toBe(82.5)
    expect(drawnFps(165, frameLimit(AUTO_MAX_FPS, true, true))).toBe(82.5)
  })

  it('keeps a limit that the user chose', () => {
    expect(frameLimit(60, true)).toBe(frameLimit(60, false))
    expect(frameLimit(60, false, false)).toBe(frameLimit(60, false, true))
    expect(drawnFps(60, frameLimit(60, true))).toBe(60)
    expect(drawnFps(60, frameLimit(30, true))).toBe(30)
    expect(frameLimit(0, false)).toBe(Infinity)
    expect(frameLimit(0, false, false)).toBe(Infinity)
  })
})
