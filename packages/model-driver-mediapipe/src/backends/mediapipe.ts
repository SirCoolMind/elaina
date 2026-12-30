import type {
  Category,
  FaceLandmarker,
  FaceLandmarkerResult,
  HandLandmarker,
  HandLandmarkerResult,
  Landmark,
  NormalizedLandmark,
  PoseLandmarker,
  PoseLandmarkerResult,
} from '@mediapipe/tasks-vision'

import type { MocapBackend, MocapConfig, MocapJob, PerceptionPartial, VisionTaskModule, VisionTaskWasmFileset } from '../types'

import { errorMessageFrom } from '@moeru/std'
import { Semaphore } from 'es-toolkit'

import { visionTaskAssets, visionTaskWasmModule, visionTaskWasmRoot } from '../../tasks/tasks'

export interface MediaPipeBackendOptions {
  /** Uses the loader for module workers. The default loader adds a script to the page. */
  moduleWorker?: boolean
  /**
   * Runs the models on the graphics card. The processor does the work when the graphics card cannot.
   *
   * @default false
   */
  preferGpu?: boolean
}

export function createMediaPipeBackend(options: MediaPipeBackendOptions = {}): MocapBackend {
  const semaphore = new Semaphore(1)
  let busy = false
  let config: MocapConfig | undefined
  let tasksVision: VisionTaskModule | undefined
  let vision: VisionTaskWasmFileset | undefined

  let poseLandmarker: PoseLandmarker | undefined
  let handLandmarker: HandLandmarker | undefined
  let faceLandmarker: FaceLandmarker | undefined

  // NOTICE:
  // Each landmarker takes the global `ModuleFactory` of the WASM loader and removes it.
  // `@mediapipe/tasks-vision` imports the loader again for the next landmarker, but a module runs only once, so the
  // second landmarker fails with "ModuleFactory not set.".
  // Source: `Xh` and `Uh` in `vision_bundle.mjs` of @mediapipe/tasks-vision 1.5.0.
  // Remove when one module worker can create two landmarkers without this.
  async function restoreModuleFactory() {
    if (!options.moduleWorker)
      return
    const loader = await import(/* @vite-ignore */ visionTaskWasmModule.wasmLoaderPath)
    Object.assign(globalThis, { ModuleFactory: loader.default })
  }

  async function createLandmarker<T>(create: (delegate: 'CPU' | 'GPU') => Promise<T>) {
    await restoreModuleFactory()
    if (!options.preferGpu)
      return await create('CPU')
    try {
      return await create('GPU')
    }
    catch (error) {
      console.warn('Motion capture runs on the processor because the graphics card failed:', errorMessageFrom(error))
      await restoreModuleFactory()
      return await create('CPU')
    }
  }

  async function init(nextConfig: MocapConfig) {
    config = nextConfig

    if (!tasksVision)
      tasksVision = await import('@mediapipe/tasks-vision')

    if (!vision) {
      const { FilesetResolver } = tasksVision
      vision = options.moduleWorker ? visionTaskWasmModule : await FilesetResolver.forVisionTasks(visionTaskWasmRoot)
    }
  }

  function isBusy() {
    return busy
  }

  async function ensurePoseLandmarker() {
    if (poseLandmarker)
      return poseLandmarker

    const { PoseLandmarker } = tasksVision!
    poseLandmarker = await createLandmarker(delegate => PoseLandmarker.createFromOptions(vision!, {
      baseOptions: { modelAssetPath: visionTaskAssets.pose, delegate },
      runningMode: 'VIDEO',
      numPoses: 1,
    }))

    return poseLandmarker
  }

  async function ensureHandLandmarker() {
    if (handLandmarker)
      return handLandmarker

    const { HandLandmarker } = tasksVision!
    handLandmarker = await createLandmarker(delegate => HandLandmarker.createFromOptions(vision!, {
      baseOptions: { modelAssetPath: visionTaskAssets.hands, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
    }))

    return handLandmarker
  }

  async function ensureFaceLandmarker() {
    if (faceLandmarker)
      return faceLandmarker

    const { FaceLandmarker } = tasksVision!
    faceLandmarker = await createLandmarker(delegate => FaceLandmarker.createFromOptions(vision!, {
      baseOptions: { modelAssetPath: visionTaskAssets.face, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    }))

    return faceLandmarker
  }

  async function run(frame: TexImageSource, jobs: MocapJob[], nowMs: number): Promise<PerceptionPartial> {
    if (!config)
      throw new Error('MediaPipe backend not initialized (call init() first)')

    await semaphore.acquire()
    busy = true
    try {
      const partial: PerceptionPartial = {}

      for (const job of jobs) {
        if (!config.enabled[job])
          continue

        if (job === 'pose') {
          const landmarker = await ensurePoseLandmarker()
          const res: PoseLandmarkerResult = landmarker.detectForVideo(frame, nowMs)
          const firstPose: NormalizedLandmark[] = res.landmarks[0] ?? []
          const firstWorld: Landmark[] = res.worldLandmarks[0] ?? []
          partial.pose = {
            landmarks2d: firstPose,
            worldLandmarks: firstWorld.map(p => ({
              x: p.x,
              y: p.y,
              z: p.z,
              visibility: p.visibility,
            })),
          }
        }
        else if (job === 'hands') {
          const landmarker = await ensureHandLandmarker()
          const res: HandLandmarkerResult = landmarker.detectForVideo(frame, nowMs)
          const landmarks: NormalizedLandmark[][] = res.landmarks ?? []
          const handedness: Category[][] = res.handedness ?? []

          partial.hands = landmarks.map((lm, i) => {
            const mostLikelyCategory = handedness[i]?.[0]
            const categoryName = mostLikelyCategory?.categoryName
            const score = mostLikelyCategory?.score
            const handed = categoryName === 'Left' || categoryName === 'Right' ? categoryName : 'Right'
            return {
              handedness: handed,
              landmarks2d: lm,
              worldLandmarks: res.worldLandmarks?.[i],
              score,
            }
          })
        }
        else if (job === 'face') {
          const landmarker = await ensureFaceLandmarker()
          const res: FaceLandmarkerResult = landmarker.detectForVideo(frame, nowMs)
          const firstFace: NormalizedLandmark[] = res.faceLandmarks?.[0] ?? []
          partial.face = {
            hasFace: firstFace.length > 0,
            landmarks2d: firstFace,
            blendshapes: Object.fromEntries((res.faceBlendshapes?.[0]?.categories ?? []).map(({ categoryName, score }) => [categoryName, score])),
            transform: res.facialTransformationMatrixes?.[0]?.data,
          }
        }
      }

      return partial
    }
    finally {
      busy = false
      semaphore.release()
    }
  }

  return {
    init,
    isBusy,
    run,
  }
}
