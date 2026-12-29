import type { VRM } from '@pixiv/three-vrm'

import { Object3D, PerspectiveCamera, Vector2, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

import { aimToward, cursorPointInScene, CursorWatch } from './cursor-watch'

const FRAME = 1 / 60
const viewHeight = 600

/** Moves the cursor sideways and back at a speed in scene heights each second. */
function run(watch: CursorWatch, seconds: number, speed: number, idle = true) {
  const reactions: string[] = []
  let watched = 0
  for (let frame = 0; frame < seconds / FRAME; frame += 1) {
    const x = (frame % 2) * speed * FRAME * viewHeight
    const reaction = watch.update(FRAME, { cursor: { x, y: 0 }, viewHeight, idle })
    if (reaction)
      reactions.push(reaction)
    if (watch.weight === 1)
      watched += FRAME
  }
  return { reactions, watched }
}

describe('cursorWatch', () => {
  it('ignores a cursor that rests or trembles', () => {
    const watch = new CursorWatch()
    run(watch, 30, 0.05)
    expect(watch.weight).toBe(0)
  })

  it('watches a moving cursor for 15 seconds, and then rests although it still moves', () => {
    const watch = new CursorWatch()
    const { reactions, watched } = run(watch, 2 + 15 + 4, 1)
    expect(watched).toBeGreaterThan(14)
    expect(watched).toBeLessThan(15.1)
    expect(reactions).toEqual(['point', 'point', 'point'])
    expect(watch.weight).toBe(0)
    expect(run(watch, 40, 1).watched).toBeGreaterThan(0)
  })

  it('hops when the cursor dashes like a shooting star', () => {
    const watch = new CursorWatch()
    expect(run(watch, 4, 8).reactions).toEqual(['starstruck'])
  })

  it('looks away when she gets something to do', () => {
    const watch = new CursorWatch()
    run(watch, 4, 1)
    expect(watch.weight).toBe(1)
    const { reactions } = run(watch, 10, 1, false)
    expect(watch.weight).toBe(0)
    expect(reactions).toEqual([])
  })
})

describe.each(['0', '1'] as const)('the aim of a VRM %s model', (metaVersion) => {
  it('points to the side and the height of the cursor on the screen', () => {
    const scene = new Object3D()
    // The app turns each model so that it faces the camera at -Z.
    scene.rotation.y = metaVersion === '0' ? 0 : Math.PI
    scene.updateMatrixWorld(true)
    const vrm = { scene, meta: { metaVersion } } as unknown as VRM
    const head = new Vector3(0, 1.5, 0)
    const camera = new PerspectiveCamera(40, 1)
    camera.position.set(0, 1.5, -2)
    camera.lookAt(head)
    camera.updateMatrixWorld(true)
    const aimAt = (x: number, y: number) => aimToward(vrm, head, cursorPointInScene(camera, new Vector2(x, y), head, new Vector3()))

    expect(aimAt(0, 0).turn).toBeCloseTo(0)
    expect(aimAt(0, 0).nod).toBeCloseTo(0)
    // She faces the user, so the right side of the screen is her left side.
    expect(aimAt(0.8, 0).turn).toBeGreaterThan(0.3)
    expect(aimAt(-0.8, 0).turn).toBeLessThan(-0.3)
    expect(aimAt(0, 0.8).nod).toBeLessThan(-0.3)
    expect(Math.abs(aimAt(20, 0).turn)).toBeLessThan(Math.PI / 2)
  })
})
