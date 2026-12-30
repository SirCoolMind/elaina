export interface VisionTaskAssets {
  pose: string
  hands: string
  face: string
}

export const visionTaskAssets: VisionTaskAssets = {
  pose: new URL('./assets/pose_landmarker_lite.task', import.meta.url).href,
  hands: new URL('./assets/hand_landmarker.task', import.meta.url).href,
  face: new URL('./assets/face_landmarker.task', import.meta.url).href,
}

/** The files for a module worker. Each file has its own URL, so a bundler finds and copies it. */
export const visionTaskWasmModule = {
  wasmLoaderPath: new URL('./assets/wasm/vision_wasm_module_internal.js', import.meta.url).href,
  wasmBinaryPath: new URL('./assets/wasm/vision_wasm_module_internal.wasm', import.meta.url).href,
}

export const visionTaskWasmRoot = new URL('./assets/wasm', import.meta.url).href
