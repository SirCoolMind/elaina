import type { MirrorPose } from './mirror'

import { describe, expect, it } from 'vitest'

import { MirrorFollow } from './mirror'

const FRAME = 1 / 60
const raised: MirrorPose = {
  head: { turn: 0.5, nod: 0, tilt: 0 },
  arms: { left: { hand: [0.2, 0.9, 0.1], elbow: [1, 0, 0], fingers: [0, 1, 0], palm: [0, 0, 1], shape: 'open' } },
}

function run(follow: MirrorFollow, seconds: number, pose?: MirrorPose) {
  for (let time = 0; time < seconds; time += FRAME)
    follow.update(FRAME, pose)
}

describe('the follow of a mirrored person', () => {
  it('goes to the pose without a jump', () => {
    const follow = new MirrorFollow()
    follow.update(FRAME, raised)
    expect(follow.weight).toBeLessThan(0.05)

    run(follow, 1, raised)
    expect(follow.weight).toBe(1)
    expect(follow.arm('left')?.weight).toBe(1)
    // The camera does not see this arm.
    expect(follow.arm('right')?.pose.hand[1]).toBeLessThan(-0.8)
  })

  it('smooths a pose that shakes', () => {
    const follow = new MirrorFollow()
    run(follow, 1, raised)
    follow.update(FRAME, { ...raised, head: { turn: 0.9, nod: 0, tilt: 0 } })
    expect(follow.pose.head.turn).toBeGreaterThan(0.5)
    expect(follow.pose.head.turn).toBeLessThan(0.65)
  })

  it('holds an arm that the camera loses for a moment, and then lowers it', () => {
    const follow = new MirrorFollow()
    run(follow, 1, raised)
    follow.update(FRAME, { head: raised.head })
    expect(follow.arm('left')?.pose.hand[1]).toBeCloseTo(0.9)

    run(follow, 2, { head: raised.head })
    expect(follow.arm('left')?.pose.hand[1]).toBeLessThan(-0.8)
    expect(follow.arm('left')?.weight).toBe(1)
  })

  it('gives her body back when nobody is there', () => {
    const follow = new MirrorFollow()
    run(follow, 1, raised)
    run(follow, 1)
    expect(follow.weight).toBe(0)
    expect(follow.arm('left')).toBeUndefined()
  })
})
