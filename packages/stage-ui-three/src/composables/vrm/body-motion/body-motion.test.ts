import type { VRM } from '@pixiv/three-vrm'
import type { Vector3Tuple } from 'three'

import type { BodyMotionState } from '.'
import type { ArmPose, BodySide } from './arm-pose'
import type { MotionDefinition } from './motions'

import { Object3D, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { findVrmBodyMotion, SilentMouth, VRM_BODY_MOTIONS, VrmBodyMotion } from '.'
import { solveArmPose } from './arm-pose'

const FRAME = 1 / 60
const UPPER = 0.22
const LOWER = 0.2

/** Builds the bones that the motion layer moves, in the T-pose of a VRM model that faces +Z or -Z. */
function createVrm(metaVersion: '0' | '1') {
  const facing = metaVersion === '0' ? -1 : 1
  const bones = new Map<string, Object3D>()
  const add = (name: string, parent: string | undefined, position: Vector3Tuple) => {
    const bone = new Object3D()
    bone.position.set(position[0] * facing, position[1], position[2] * facing)
    bones.set(name, bone)
    if (parent)
      bones.get(parent)!.add(bone)
  }
  add('hips', undefined, [0, 0.9, 0])
  add('spine', 'hips', [0, 0.1, 0])
  add('chest', 'spine', [0, 0.1, 0])
  add('neck', 'chest', [0, 0.2, 0])
  add('head', 'neck', [0, 0.1, 0])
  for (const [side, x] of [['left', 1], ['right', -1]] as const) {
    add(`${side}Shoulder`, 'chest', [0.03 * x, 0.15, 0])
    add(`${side}UpperArm`, `${side}Shoulder`, [0.08 * x, 0, 0])
    add(`${side}LowerArm`, `${side}UpperArm`, [UPPER * x, 0, 0])
    add(`${side}Hand`, `${side}LowerArm`, [LOWER * x, 0, 0])
    add(`${side}IndexProximal`, `${side}Hand`, [0.08 * x, 0, 0])
    add(`${side}UpperLeg`, 'hips', [0.08 * x, 0, 0])
    add(`${side}LowerLeg`, `${side}UpperLeg`, [0, -0.4, 0])
    add(`${side}Foot`, `${side}LowerLeg`, [0, -0.4, 0])
  }
  const vrm = { meta: { metaVersion }, humanoid: { getNormalizedBoneNode: (name: string) => bones.get(name) ?? null } } as unknown as VRM
  const root = bones.get('hips')!
  const world = (name: string) => {
    root.updateMatrixWorld(true)
    return bones.get(name)!.getWorldPosition(new Vector3())
  }
  return { bones, facing, vrm, world }
}

function run(motion: VrmBodyMotion, seconds: number, state: BodyMotionState = { talking: false, thinking: false }) {
  for (let frame = 0; frame < seconds / FRAME; frame += 1) {
    motion.beforeAnimation()
    motion.afterAnimation(FRAME, state)
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('solveArmPose', () => {
  const motions: [string, MotionDefinition][] = Object.entries(VRM_BODY_MOTIONS)
  const poses = motions.flatMap(([name, { sample }]) => {
    const { left, right } = sample(1)
    return ([['left', left], ['right', right]] as [BodySide, ArmPose | undefined][])
      .flatMap(([side, pose]) => pose ? [{ name, side, pose }] : [])
  })

  it.each(poses)('puts the $side wrist and fingers of $name where the pose says', ({ side, pose }) => {
    const x = side === 'left' ? 1 : -1
    const upperArm = new Object3D()
    const lowerArm = new Object3D()
    const hand = new Object3D()
    const fingertip = new Object3D()
    upperArm.add(lowerArm)
    lowerArm.add(hand)
    hand.add(fingertip)
    lowerArm.position.x = UPPER * x
    hand.position.x = LOWER * x
    fingertip.position.x = 0.1 * x

    const solved = solveArmPose(pose, side, UPPER, LOWER)
    upperArm.quaternion.copy(solved.upperArm)
    lowerArm.quaternion.copy(solved.lowerArm)
    hand.quaternion.copy(solved.hand)
    upperArm.updateMatrixWorld(true)

    const wrist = hand.getWorldPosition(new Vector3())
    const target = new Vector3(pose.hand[0] * x, pose.hand[1], pose.hand[2]).multiplyScalar(UPPER + LOWER)
    expect(wrist.distanceTo(target)).toBeLessThan(0.02)

    const fingers = fingertip.getWorldPosition(new Vector3()).sub(wrist).normalize()
    const wanted = new Vector3(pose.fingers[0] * x, pose.fingers[1], pose.fingers[2]).normalize()
    expect(fingers.dot(wanted)).toBeGreaterThan(0.99)
  })
})

describe.each(['0', '1'] as const)('vrm body motion on a VRM %s model', (metaVersion) => {
  it('raises the right hand in front of the shoulder to greet, and then lowers it', () => {
    const { facing, vrm, world } = createVrm(metaVersion)
    const motion = new VrmBodyMotion(vrm)

    motion.play('greet')
    run(motion, 1)
    const raised = world('rightHand')
    const shoulder = world('rightUpperArm')

    expect(motion.playing).toBe('greet')
    expect(raised.y).toBeGreaterThan(shoulder.y)
    expect((raised.z - shoulder.z) * facing).toBeGreaterThan(0.05)
    expect((raised.x - shoulder.x) * facing).toBeLessThan(0)

    run(motion, 3)
    expect(motion.playing).toBeUndefined()
    expect(world('rightHand').y).toBeLessThan(shoulder.y)
  })

  it('turns her head to the watched cursor and points at it', () => {
    const { facing, vrm, world } = createVrm(metaVersion)
    const motion = new VrmBodyMotion(vrm)
    const aim = { turn: 0.8, nod: -0.5 }

    motion.play('pointLeft')
    run(motion, 1.5, { talking: false, thinking: false, watch: { aim, weight: 1 } })

    const arm = world('leftIndexProximal').sub(world('leftUpperArm')).normalize()
    expect(arm.x * facing).toBeGreaterThan(0.4)
    expect(arm.y).toBeGreaterThan(0.3)
    expect(arm.z * facing).toBeGreaterThan(0.3)
  })

  it('stretches with both hands high above her head, without crossed wrists', () => {
    const { facing, vrm, world } = createVrm(metaVersion)
    const motion = new VrmBodyMotion(vrm)

    motion.play('stretch')
    run(motion, 2.4)
    const left = world('leftHand')
    const right = world('rightHand')

    expect(Math.min(left.y, right.y)).toBeGreaterThan(world('head').y + 0.1)
    expect((left.x - right.x) * facing).toBeGreaterThan(0.05)
    expect(motion.eyelids).toBeGreaterThan(0.9)

    run(motion, 2.6)
    expect(motion.eyelids).toBeLessThan(0.05)
    expect(world('leftHand').y).toBeLessThan(world('leftUpperArm').y)
  })

  it('leans forward for a positive X offset', () => {
    const { facing, vrm, world } = createVrm(metaVersion)
    const motion = new VrmBodyMotion(vrm)

    motion.play('curious')
    run(motion, 1.5)

    expect((world('neck').z - world('hips').z) * facing).toBeGreaterThan(0.02)
  })
})

describe('vrmBodyMotion states', () => {
  it('holds the thinking pose until the answer arrives, and then talks with changing gestures', () => {
    const { vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)

    run(motion, 2, { talking: false, thinking: true })
    expect(motion.poseKey).toBe('think:0')
    expect(motion.eyeOffset.pitch).toBeLessThan(-20)
    run(motion, 7, { talking: false, thinking: true })
    expect(motion.poseKey).toBe('think:1')

    const gestures = new Set<string>()
    for (let second = 0; second < 12; second += 1) {
      run(motion, 1, { talking: true, thinking: true })
      gestures.add(motion.poseKey)
    }
    expect(gestures.size).toBeGreaterThan(2)
    expect([...gestures].every(key => key.startsWith('talk:'))).toBe(true)
  })

  it('returns to talking after an emotion', () => {
    const { vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)

    run(motion, 1, { talking: true, thinking: false })
    motion.play('angry')
    run(motion, 1, { talking: true, thinking: false })
    expect(motion.playing).toBe('angry')
    expect(motion.eyelids).toBeGreaterThan(0.3)

    run(motion, 4, { talking: true, thinking: false })
    expect(motion.poseKey).toMatch(/^talk:/)
    expect(motion.eyelids).toBeLessThan(0.01)
  })

  it('repeats a motion back to back, without a quiet pose in between', () => {
    const motion = new VrmBodyMotion(createVrm('1').vrm)
    const keys = new Set<string>()

    run(motion, 0.1)
    motion.play('peace', { repeat: 4 })
    for (let frame = 0; frame < 4 * 2.8 / FRAME - 10; frame += 1) {
      run(motion, FRAME)
      keys.add(motion.poseKey)
    }
    expect(motion.playing).toBe('peace')
    expect(keys.size).toBe(4)
    expect([...keys].every(key => key.startsWith('peace@'))).toBe(true)
    expect(motion.isPersisting).toBe(true)

    run(motion, 1)
    expect(motion.playing).toBeUndefined()
    expect(motion.poseKey).toMatch(/^rest:/)
  })

  it('shows each repeat of a still pose with a dip', () => {
    const { bones, vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)
    const hips = bones.get('hips')!

    motion.play('peace', { repeat: 2 })
    run(motion, 2)
    const before = hips.position.y
    let lowest = before
    for (let frame = 0; frame < 1.5 / FRAME; frame += 1) {
      run(motion, FRAME)
      lowest = Math.min(lowest, hips.position.y)
    }

    expect(before - lowest).toBeGreaterThan(0.04)
  })

  it('holds a pose through speech and thought until another motion or a stop', () => {
    const { vrm, world } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)

    motion.play('stretch', { hold: true })
    run(motion, 20, { talking: true, thinking: false })
    run(motion, 20, { talking: false, thinking: true })
    run(motion, 20)
    expect(motion.playing).toBe('stretch')
    expect(motion.isPersisting).toBe(true)
    expect(world('rightHand').y).toBeGreaterThan(world('head').y)

    motion.play('greet')
    expect(motion.playing).toBe('greet')
    expect(motion.isPersisting).toBe(false)

    motion.play('peace', { hold: true })
    run(motion, 5)
    motion.stop()
    run(motion, 1)
    expect(motion.playing).toBeUndefined()
    expect(motion.poseKey).toMatch(/^rest:/)
  })

  it('plays a small motion by itself while nothing happens', () => {
    const { vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)
    const started: string[] = []

    for (let frame = 0; frame < 30 / FRAME; frame += 1) {
      motion.beforeAnimation()
      const name = motion.afterAnimation(FRAME, { talking: false, thinking: false })
      if (name) {
        started.push(name)
        expect(motion.playing).toBe(name)
      }
    }

    // The caller shows the face of a motion one time, when the motion starts.
    expect(started.length).toBeGreaterThan(0)
    expect(started.length).toBeLessThan(3)
  })

  // The animation mixer writes a bone only when its value changes. Without the restored base pose,
  // each frame adds its offset to the last one, and the model spins.
  it('does not add up over time when the idle animation holds still', () => {
    const { bones, vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)

    run(motion, 120)

    const head = bones.get('head')!.quaternion
    expect(2 * Math.acos(Math.min(1, Math.abs(head.w)))).toBeLessThan(0.6)
    expect(bones.get('hips')!.position.distanceTo(new Vector3(0, 0.9, 0))).toBeLessThan(0.1)
  })

  it('moves smoothly when one motion interrupts another one', () => {
    const { vrm, world } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)
    let last = world('rightHand')
    let fastest = 0

    for (const name of ['excited', 'angry', 'think', 'greet', 'sad', 'furious'] as const) {
      motion.play(name)
      for (let frame = 0; frame < 30; frame += 1) {
        run(motion, FRAME)
        const next = world('rightHand')
        fastest = Math.max(fastest, next.distanceTo(last))
        last = next
      }
    }

    expect(fastest).toBeLessThan(0.08)
  })

  it('is lively while she talks, gestures, or turns to the cursor, and calm while she rests', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    const motion = new VrmBodyMotion(createVrm('1').vrm)
    const quiet = { talking: false, thinking: false }
    for (let second = 0; second < 12; second++) {
      run(motion, 1, quiet)
      expect(motion.isLively).toBe(false)
    }

    run(motion, 0.1, { ...quiet, talking: true })
    expect(motion.isLively).toBe(true)
    run(motion, 1, quiet)
    expect(motion.isLively).toBe(false)

    motion.play('greet')
    run(motion, 0.5, quiet)
    expect(motion.isLively).toBe(true)
    run(motion, 5, quiet)

    const watch = { aim: { turn: 1, nod: 0 }, weight: 1 }
    run(motion, 0.3, { ...quiet, watch })
    expect(motion.isLively).toBe(true)
    run(motion, 4, { ...quiet, watch })
    expect(motion.isLively).toBe(false)
  })

  it('stays finite after a long stall', () => {
    const { bones, vrm } = createVrm('1')
    const motion = new VrmBodyMotion(vrm)

    motion.beforeAnimation()
    motion.afterAnimation(30, { talking: true, thinking: false })
    run(motion, 1)

    expect([...bones.values()].every(bone => bone.quaternion.toArray().every(Number.isFinite))).toBe(true)
  })
})

describe('findVrmBodyMotion', () => {
  it.each([
    ['peace', 'peace'],
    ['waves her hand', 'greet'],
    ['shrug', 'question'],
    ['shakes her head', 'shakeHead'],
    ['shakes her fists', 'furious'],
    ['makes a heart', 'heart'],
    ['puts her hands on her hips', 'angry'],
  ])('maps the cue %j to %s', (cue, name) => {
    expect(findVrmBodyMotion(cue)).toBe(name)
  })

  it('ignores a cue that it does not know', () => {
    expect(findVrmBodyMotion('toString')).toBeUndefined()
    expect(findVrmBodyMotion('motions/unknown.motion3.json')).toBeUndefined()
  })
})

describe('silentMouth', () => {
  it('opens the mouth while she talks, and closes it after that', () => {
    const values = new Map<string, number>()
    const expressions = { setValue: (name: string, value: number) => values.set(name, value) } as unknown as Parameters<SilentMouth['update']>[0]
    const mouth = new SilentMouth()
    let widest = 0

    for (let frame = 0; frame < 120; frame += 1) {
      expect(mouth.update(expressions, true, FRAME)).toBe(true)
      widest = Math.max(widest, ...values.values())
    }
    expect(widest).toBeGreaterThan(0.4)

    for (let frame = 0; frame < 60; frame += 1)
      mouth.update(expressions, false, FRAME)
    expect([...values.values()].every(value => value === 0)).toBe(true)
    expect(mouth.update(expressions, false, FRAME)).toBe(false)
  })
})
