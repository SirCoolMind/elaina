import { defineDeviceSetting, useDeviceSetting } from '@proj-airi/stage-shared/storage'
import { defineStore } from 'pinia'

// The setting that this module reads and writes.
defineDeviceSetting('webcam-mirror', 'enabled')

/** The switch of the webcam mirror. All windows share it, and the main window owns the camera. */
export const useWebcamMirrorStore = defineStore('webcam-mirror', () => {
  const enabled = useDeviceSetting<boolean>('webcam-mirror.enabled', false)

  return { enabled }
})
