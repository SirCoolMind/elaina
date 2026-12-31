import type { MocapConfig, PerceptionPartial } from '@proj-airi/model-driver-mediapipe'
import type { MirrorPose } from '@proj-airi/model-driver-mediapipe/mirror'

import { errorMessageFrom } from '@moeru/std'
import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWebcamMirrorStore } from '../stores/webcam-mirror'

export interface WebcamMirrorOptions {
  /** Whether a character that can mirror is in view. The camera is off while there is none. */
  available: () => boolean
  /** Receives a text for the user when the camera or the detection does not work. The mirror is off then. */
  onError: (message: string) => void
}

/** Each entry has its own worker. The hands move the fastest, so they do not wait for the other models. */
const CONFIGS: MocapConfig[] = [
  { enabled: { pose: false, hands: true, face: false }, hz: { pose: 0, hands: 30, face: 0 }, maxPeople: 1 },
  { enabled: { pose: true, hands: false, face: true }, hz: { pose: 15, hands: 0, face: 15 }, maxPeople: 1 },
]
/** A pose that is older than this is not the pose of the person now. */
const MAX_POSE_AGE_MS = 1000

async function openCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  })
  const video = document.createElement('video')
  video.muted = true
  video.srcObject = stream
  return { stream, video }
}

/**
 * Lets the character mirror the person in front of the webcam. Call it once, in the window that draws the character.
 *
 * The pictures stay in this window and its worker. Nothing stores or sends them. The mirror is off after each start of
 * the app, so the camera never turns on without an action of the user.
 */
export function useWebcamMirror({ available, onError }: WebcamMirrorOptions) {
  const { t } = useI18n()
  const { enabled } = storeToRefs(useWebcamMirrorStore())
  enabled.value = false

  let latest: { pose: MirrorPose | undefined, atMs: number } | undefined

  function errorText(error: unknown) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotFoundError')
      return t('tamagotchi.stage.controls-island.webcam-mirror.no-camera')
    if (name === 'NotAllowedError')
      return t('tamagotchi.stage.controls-island.webcam-mirror.blocked')
    if (name === 'NotReadableError')
      return t('tamagotchi.stage.controls-island.webcam-mirror.busy')
    return t('tamagotchi.stage.controls-island.webcam-mirror.failed', { reason: errorMessageFrom(error) ?? 'unknown' })
  }

  watch(computed(() => enabled.value && available()), async (active, _, onCleanup) => {
    if (!active)
      return

    let stopped = false
    const cleanups: (() => void)[] = []
    function stop() {
      stopped = true
      latest = undefined
      for (const cleanup of cleanups.splice(0).reverse())
        cleanup()
    }
    onCleanup(stop)

    function fail(error: unknown) {
      if (stopped)
        return
      console.error('The webcam mirror stopped:', error)
      stop()
      enabled.value = false
      onError(errorText(error))
    }

    try {
      const { stream, video } = await openCamera()
      cleanups.push(() => {
        for (const track of stream.getTracks())
          track.stop()
        video.srcObject = null
      })
      // The user turned the mirror off while the camera opened.
      if (stopped)
        return stop()
      stream.getVideoTracks()[0]?.addEventListener('ended', () => fail(new DOMException('The camera stopped', 'NotReadableError')))
      await video.play()

      // The detection is large, so it loads with the first use.
      const [{ createMocapEngine, createWorkerMocapBackend }, { createMirrorTracker }] = await Promise.all([
        import('@proj-airi/model-driver-mediapipe'),
        import('@proj-airi/model-driver-mediapipe/mirror'),
      ])
      if (stopped)
        return
      const engines = CONFIGS.map((config) => {
        const backend = createWorkerMocapBackend()
        cleanups.push(backend.dispose)
        return createMocapEngine(backend, config)
      })
      await Promise.all(engines.map(engine => engine.init()))
      if (stopped)
        return
      const tracker = createMirrorTracker()
      let seen: PerceptionPartial = {}
      for (const engine of engines) {
        cleanups.push(engine.stop)
        engine.start({ getFrame: () => video }, ({ t, quality: _, ...found }) => {
          if (stopped)
            return
          seen = { ...seen, ...found }
          latest = { pose: tracker.track(seen, t, video.videoWidth / video.videoHeight), atMs: performance.now() }
        }, { onError: fail })
      }
    }
    catch (error) {
      fail(error)
    }
  }, { immediate: true })

  onScopeDispose(() => {
    enabled.value = false
  })

  /** The pose for the next frame. It is `undefined` when the mirror is off or sees nobody. */
  function pose(): MirrorPose | undefined {
    return latest && performance.now() - latest.atMs < MAX_POSE_AGE_MS ? latest.pose : undefined
  }

  return { pose }
}
