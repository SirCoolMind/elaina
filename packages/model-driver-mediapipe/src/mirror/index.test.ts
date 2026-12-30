import type { HandState, Landmark3D, PerceptionPartial } from '../types'

import { describe, expect, it } from 'vitest'

import { createMirrorTracker } from '.'

type Point = [x: number, y: number, z: number]

/** A person who faces the camera with both arms down. The picture is not mirrored, so the left arm is on the right. */
const STANDING: Record<number, Point> = {
  11: [0.18, -0.5, 0],
  12: [-0.18, -0.5, 0],
  13: [0.22, -0.22, 0],
  14: [-0.22, -0.22, 0],
  15: [0.24, 0.04, -0.05],
  16: [-0.24, 0.04, -0.05],
  17: [0.25, 0.12, -0.05],
  18: [-0.25, 0.12, -0.05],
  19: [0.23, 0.12, -0.07],
  20: [-0.23, 0.12, -0.07],
}

function person(changes: Record<number, Point> = {}, hidden: number[] = []): NonNullable<PerceptionPartial['pose']> {
  const points = Array.from({ length: 33 }, (_, index): Point => changes[index] ?? STANDING[index] ?? [0, 0, 0])
  return {
    worldLandmarks: points.map(([x, y, z], index) => ({ x, y, z, visibility: hidden.includes(index) ? 0.1 : 0.99 })),
    landmarks2d: points.map(([x, y, z], index) => ({ x: 0.5 + x / 2, y: 0.7 + y / 2, z, visibility: hidden.includes(index) ? 0.1 : 0.99 })),
  }
}

/** A face with a turn to its own left, a nod down, and a tilt to its own left shoulder. All angles are radians. */
function face(turn = 0, nod = 0, blendshapes: Record<string, number> = {}): NonNullable<PerceptionPartial['face']> {
  const forward = [Math.sin(turn) * Math.cos(nod), -Math.sin(nod), Math.cos(turn) * Math.cos(nod)]
  return {
    hasFace: true,
    landmarks2d: Array.from({ length: 2 }, () => ({ x: 0.5, y: 0.45, z: 0, visibility: 1 })),
    blendshapes,
    transform: [1, 0, 0, 0, 0, 1, 0, 0, ...forward, 0, 0, 0, -50, 1],
  }
}

/** The right hand, open, with the palm to the camera and the fingers up. */
function openRightHand(wrist: Point): HandState {
  const worldLandmarks: Landmark3D[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }))
  ;[5, 9, 13, 17].forEach((root, finger) => {
    for (let joint = 0; joint < 4; joint++)
      worldLandmarks[root + joint] = { x: 0.03 - finger * 0.02, y: -0.08 - joint * 0.025, z: 0, visibility: 1 }
  })
  return {
    handedness: 'Left',
    worldLandmarks,
    landmarks2d: worldLandmarks.map(point => ({ ...point, x: 0.5 + (wrist[0] + point.x) / 2, y: 0.7 + (wrist[1] + point.y) / 2 })),
  }
}

describe('mirror of a person', () => {
  it('raises her left arm for the right arm of the person', () => {
    const { track } = createMirrorTracker()
    const pose = track({ pose: person({ 14: [-0.3, -0.75, 0], 16: [-0.32, -1, 0] }) }, 0)

    expect(pose?.arms?.left?.hand[1]).toBeGreaterThan(0.8)
    expect(pose?.arms?.left?.hand[0]).toBeGreaterThan(0)
    expect(pose?.arms?.right?.hand[1]).toBeLessThan(-0.8)
  })

  it('stops a hand at her other shoulder when the person touches the own other shoulder', () => {
    const { track } = createMirrorTracker()
    const shoulderWidth = 0.47
    const hand = track({ pose: person({ 14: [-0.2, -0.25, -0.1], 16: [0.18, -0.45, -0.2] }) }, 0)?.arms?.left?.hand

    expect(hand?.[0]).toBeCloseTo(-shoulderWidth)
  })

  it('opens her hand with the palm to the person', () => {
    const { track } = createMirrorTracker()
    const wrist: Point = [-0.32, -1, 0]
    const input = { pose: person({ 14: [-0.3, -0.75, 0], 16: wrist }), hands: [openRightHand(wrist)] }
    track(input, 0)
    track(input, 40)
    const arm = track(input, 80)?.arms?.left

    expect(arm?.shape).toBe('open')
    expect(arm?.palm[2]).toBeGreaterThan(0.9)
    expect(arm?.fingers[1]).toBeGreaterThan(0.9)
  })

  it('moves only the arms that the camera sees', () => {
    const { track } = createMirrorTracker()
    const pose = track({ pose: person({}, [15]) }, 0)

    expect(pose?.arms?.right).toBeUndefined()
    expect(pose?.arms?.left).toBeDefined()
  })

  it('turns and tilts her body to the same side of the screen', () => {
    const { track } = createMirrorTracker()
    // The left shoulder of the person goes down and back.
    const body = track({ pose: person({ 11: [0.17, -0.44, 0.08] }) }, 0)?.body

    // The person leans to the own left. In a mirror that is the right side of the character.
    expect(body?.tilt).toBeGreaterThan(0.1)
    expect(body?.turn).toBeLessThan(-0.1)
  })

  it('does not lean when the person stands sideways', () => {
    const { track } = createMirrorTracker()
    const body = track({ pose: person({ 11: [0.01, -0.47, 0.18], 12: [-0.01, -0.5, -0.18] }) }, 0)?.body

    expect(Math.abs(body!.tilt)).toBeLessThan(0.12)
  })

  it('turns her head from the first direction, because a camera is seldom straight ahead', () => {
    const { track } = createMirrorTracker()
    for (let index = 0; index < 20; index++)
      track({ face: face(0, 0.2) }, index * 40)

    expect(track({ face: face(0, 0.2) }, 1000)?.head?.nod).toBeCloseTo(0)
    const turned = track({ face: face(0.5, 0.4) }, 1040)?.head
    expect(turned?.turn).toBeCloseTo(-0.5)
    expect(turned?.nod).toBeCloseTo(0.2)
  })

  it('closes the eye on the same side of the screen, and keeps open eyes open', () => {
    const { track } = createMirrorTracker()
    const shown = track({ face: face(0, 0, { eyeBlinkLeft: 0.7, eyeBlinkRight: 0.12, jawOpen: 0.6, browInnerUp: 0.02 }) }, 0)?.face

    expect(shown).toMatchObject({ blinkLeft: 0, blinkRight: 1, surprise: 0 })
    expect(shown?.mouthOpen).toBeGreaterThan(0.8)
  })

  it('gives nothing when nobody is there', () => {
    const { track } = createMirrorTracker()
    expect(track({ pose: { landmarks2d: [], worldLandmarks: [] }, hands: [], face: { hasFace: false } }, 0)).toBeUndefined()
  })
})
