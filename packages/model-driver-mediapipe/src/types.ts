import type { FilesetResolver, Landmark, NormalizedLandmark } from '@mediapipe/tasks-vision'

export type VisionTaskModule = typeof import('@mediapipe/tasks-vision')

// Indirect export from @mediapipe/tasks-vision
export type VisionTaskWasmFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>

export type Landmark2D = NormalizedLandmark
export type Landmark3D = Landmark

export interface PoseState {
  landmarks2d?: Landmark2D[]
  worldLandmarks?: Landmark3D[]
}

export interface HandState {
  handedness: 'Left' | 'Right'
  landmarks2d: Landmark2D[]
  /** The hand in meters, from its own center. */
  worldLandmarks?: Landmark3D[]
  score?: number
}

export interface FaceState {
  hasFace?: boolean
  landmarks2d?: Landmark2D[]
  /** The strength of each face movement from 0 to 1, by its name, for example `jawOpen`. */
  blendshapes?: Record<string, number>
  /** The 4x4 transform of the head in the camera space, column by column. +X is right in the image, +Y is up, and +Z is to the camera. */
  transform?: number[]
}

export interface PerceptionQuality {
  fps: number
  latencyMs?: number
  droppedFrames?: number
  backend: 'mediapipe'
  mode: 'split-tasks'
}

export interface PerceptionPartial {
  pose?: PoseState
  hands?: HandState[]
  face?: FaceState
}

export interface PerceptionState extends PerceptionPartial {
  t: number
  quality: PerceptionQuality
}

export type MocapJob = 'pose' | 'hands' | 'face'

export interface MocapConfig {
  enabled: Record<MocapJob, boolean>
  hz: Record<MocapJob, number>
  maxPeople: 1
}

export interface FrameSource {
  getFrame: () => TexImageSource
}

export interface MocapBackend {
  init: (config: MocapConfig) => Promise<void>
  isBusy: () => boolean
  run: (frame: TexImageSource, jobs: MocapJob[], nowMs: number) => Promise<PerceptionPartial>
}

export interface MocapEngine {
  init: () => Promise<void>
  start: (
    source: FrameSource,
    onState: (state: PerceptionState) => void,
    options?: { onError?: (error: unknown) => void },
  ) => void
  stop: () => void
  updateConfig: (config: MocapConfig) => void
  resetState: () => void
}
