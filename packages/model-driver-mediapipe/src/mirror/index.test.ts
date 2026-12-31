import type { MirrorPose } from '.'
import type { HandState, Landmark3D, PerceptionPartial } from '../types'

import { describe, expect, it } from 'vitest'

import { createMirrorTracker } from '.'
import { createSmoother } from './smoother'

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

/** The place in a picture of 640 by 480 for a person who is far enough that the depth changes little. */
const inPicture = (x: number, y: number) => ({ x: 0.5 + x / 2, y: 0.9 + y / 2 * 4 / 3 })

function person(changes: Record<number, Point> = {}, hidden: number[] = []): NonNullable<PerceptionPartial['pose']> {
  const points = Array.from({ length: 33 }, (_, index): Point => changes[index] ?? STANDING[index] ?? [0, 0, 0])
  return {
    worldLandmarks: points.map(([x, y, z], index) => ({ x, y, z, visibility: hidden.includes(index) ? 0.1 : 0.99 })),
    landmarks2d: points.map(([x, y, z], index) => ({ ...inPicture(x, y), z, visibility: hidden.includes(index) ? 0.1 : 0.99 })),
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
    handedness: 'Right',
    worldLandmarks,
    landmarks2d: worldLandmarks.map(point => ({ ...point, ...inPicture(wrist[0] + point.x, wrist[1] + point.y) })),
  }
}

describe('mirror of a person', () => {
  it('raises her left arm for the right arm of the person', () => {
    const { track } = createMirrorTracker()
    const pose = track({ pose: person({ 14: [-0.3, -0.75, 0], 16: [-0.32, -1, 0] }) }, 0)

    expect(pose?.arms?.left?.hand[1]).toBeGreaterThan(0.7)
    expect(pose?.arms?.left?.hand[0]).toBeGreaterThan(0)
    expect(pose?.arms?.right?.hand[1]).toBeLessThan(-0.8)
  })

  it('stops a hand at her other shoulder when the person touches the own other shoulder', () => {
    const { track } = createMirrorTracker()
    const shoulderWidth = 0.47
    const hand = track({ pose: person({ 14: [-0.2, -0.25, -0.1], 16: [0.18, -0.45, -0.2] }) }, 0)?.arms?.left?.hand

    expect(hand?.[0]).toBeCloseTo(-shoulderWidth, 1)
  })

  it('opens her hand with the palm to the person', () => {
    const { track } = createMirrorTracker()
    const wrist: Point = [-0.32, -1, 0]
    const input = { pose: person({ 14: [-0.3, -0.75, 0], 16: wrist }), hands: [openRightHand(wrist)] }
    const arm = track(input, 0)?.arms?.left

    expect(Math.max(...arm!.curls!.slice(1))).toBeLessThan(0.1)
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
    for (let time = 0; time < 2000; time += 40)
      track({ pose: person() }, time)
    // The left shoulder of the person goes down and back.
    let body: MirrorPose['body']
    for (let time = 2000; time < 2600; time += 40)
      body = track({ pose: person({ 11: [0.17, -0.44, 0.08] }) }, time)?.body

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
    let head: MirrorPose['head']
    for (let time = 0; time < 2000; time += 40)
      head = track({ face: face(0, 0.2) }, time)?.head
    expect(head?.nod).toBeCloseTo(0)

    for (let time = 2000; time < 2600; time += 40)
      head = track({ face: face(0.5, 0.4) }, time)?.head
    expect(head?.turn).toBeCloseTo(-0.5, 1)
    expect(head?.nod).toBeCloseTo(0.2, 1)
  })

  it('closes the eye on the same side of the screen, and keeps open eyes open', () => {
    const { track } = createMirrorTracker()
    const shown = track({ face: face(0, 0, { eyeBlinkLeft: 0.7, eyeBlinkRight: 0.12, jawOpen: 0.6, browInnerUp: 0.02 }) }, 0)?.face

    expect(shown).toMatchObject({ blinkLeft: 0, blinkRight: 1, surprise: 0 })
    expect(shown?.mouthOpen).toBeGreaterThan(0.8)
  })

  // ROOT CAUSE:
  //
  // At a desk, the elbows are below the picture. The body model then guessed a wrist that jumped, and its low elbow
  // visibility hid the arm.
  //
  // We fixed this with the wrist of the hand model, and without the need for a visible elbow.
  it('keeps a still hand still when the body model guesses a jumping wrist and sees no elbow', () => {
    const { track } = createMirrorTracker()
    const hand = openRightHand([-0.3, -0.8, 0])
    const heights = Array.from({ length: 50 }, (_, index) => {
      const pose = person({ 16: [-0.3, index % 2 ? 0.2 : -0.6, 0] }, [14])
      return track({ pose, hands: [hand] }, index * 40)?.arms?.left?.hand[1] ?? Number.NaN
    })
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.01)
  })

  it('keeps each hand on its side when the model gives both the same name', () => {
    const { track } = createMirrorTracker()
    const right = openRightHand([-0.35, -0.8, 0])
    const left = openRightHand([0.35, -0.3, 0])
    const arms = track({ pose: person({ 15: [0.35, -0.3, 0], 16: [-0.35, -0.8, 0] }), hands: [left, right] }, 0)?.arms

    expect(arms?.left?.hand[1]).toBeGreaterThan(0.3)
    expect(arms?.right?.hand[1]).toBeLessThan(0)
  })

  // ROOT CAUSE:
  //
  // The hand model sometimes loses a hand. The arm then used the wrist of the body model at once, which is at a
  // different place, so the arm jumped there and back.
  //
  // We fixed this by moving from one place to the other in a short time.
  it('does not jump when the hand model loses a hand that the body model still sees', () => {
    const { track } = createMirrorTracker()
    const pose = person({ 16: [-0.3, -0.5, 0] })
    const hand = openRightHand([-0.3, -0.8, 0])
    let before = 0
    for (let time = 0; time < 1000; time += 40)
      before = track({ pose, hands: [hand] }, time)?.arms?.left?.hand[1] ?? Number.NaN
    const after = track({ pose, hands: [] }, 1000)?.arms?.left?.hand[1]
    // The two places are more than half of an arm apart, and this is one step of the way.
    expect(Math.abs(after! - before)).toBeLessThan(0.12)
  })

  it('does not take a new body with the same hand for a hand that stops', () => {
    const { track } = createMirrorTracker()
    const hands = [openRightHand([-0.3, -0.8, 0])]
    const first = track({ pose: person({}), hands }, 0)?.arms
    expect(track({ pose: person({}), hands }, 20)?.arms).toBe(first)
  })

  it('gives nothing when nobody is there', () => {
    const { track } = createMirrorTracker()
    expect(track({ pose: { landmarks2d: [], worldLandmarks: [] }, hands: [], face: { hasFace: false } }, 0)).toBeUndefined()
  })
})

describe('the smoother', () => {
  it('removes a small shake and follows a fast movement', () => {
    const smooth = createSmoother({ minCutoff: 1, beta: 5 })
    let shown = 0
    for (let index = 0; index < 50; index++)
      [shown] = smooth([index % 2 ? 0.01 : -0.01], index * 40)
    expect(Math.abs(shown)).toBeLessThan(0.004)

    for (let index = 0; index < 10; index++)
      [shown] = smooth([index / 10], 2000 + index * 40)
    expect(shown).toBeGreaterThan(0.75)
  })

  it('goes ahead of a clear movement, but not of a small shake or far away', () => {
    const plain = createSmoother({ minCutoff: 1, beta: 12 })
    const leading = createSmoother({ minCutoff: 1, beta: 12, leadSeconds: 0.08 })
    const ahead = (value: number, time: number) => leading([value], time)[0] - plain([value], time)[0]
    for (let index = 0; index < 20; index++)
      expect(ahead(index % 2 ? 0.002 : -0.002, index * 40)).toBeCloseTo(0)
    let lead = 0
    for (let index = 0; index < 10; index++)
      lead = ahead(index * 0.04, 800 + index * 40)
    expect(lead).toBeGreaterThan(0.05)
    expect(ahead(9, 1240)).toBeLessThan(0.121)
  })
})
