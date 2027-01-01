<script setup lang="ts">
/*
  * - Sky box component for NPR IBL
  * - Load HDRI texture and compute environmental lighting
  * - Display sky box as background
*/

import type {
  DataTexture,
  LightProbe,
  Scene,
  SphericalHarmonics3,
  Texture,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three'

import { useTres } from '@tresjs/core'
import { until } from '@vueuse/core'
import {
  ACESFilmicToneMapping,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  PMREMGenerator,
  SRGBColorSpace,
  WebGLCubeRenderTarget,
} from 'three'
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { onMounted, onUnmounted, ref, watch } from 'vue'

import skyBoxSrc from './assets/sky_linekotsi_23_HDRI.hdr?url'

/**
 * Props
 * - src: HDRI url
 * - asBackground: whether to also use as scene.background.
 * - backgroundBlurriness / backgroundIntensity: r152+ background controls.
 */
const props = withDefaults(defineProps<{
  skyBoxSrc?: string
  asBackground?: boolean
  backgroundBlurriness?: number
  backgroundIntensity?: number
}>(), {
  skyBoxSrc,
  asBackground: true,
  backgroundBlurriness: 0,
  backgroundIntensity: 1,
})

// emit equirect HDRI for NPR shader use
const emit = defineEmits<{
  (e: 'skyBoxReady', value: EnvPayload): void
}>()

interface EnvPayload {
  hdri?: Texture | null
  pmrem?: WebGLRenderTarget | null
  irrSH: SphericalHarmonics3 | null
}

let _pmrem: PMREMGenerator | null = null
let _envRT: WebGLRenderTarget | null = null // WebGLRenderTarget from PMREM
const isDisposed = ref(false)
let loadGeneration = 0

// ThreeScene also writes scene.background to show the card's scene, and yields the
// slot to whichever the user picked. Remembering what this component installed keeps
// it from clearing a background it does not own.
let installedBackground: Texture | null = null

const { scene, renderer } = useTres()

// Remove the sky box
function clearEnvironment(options?: { disposeGenerator?: boolean }) {
  const scn = scene.value as Scene | null
  if (scn) {
    scn.environment = null
    if (installedBackground && scn.background === installedBackground) {
      scn.background = null
      scn.backgroundBlurriness = 0
      scn.backgroundIntensity = 1
    }
  }
  installedBackground = null
  _envRT?.dispose?.()
  _envRT = null
  if (options?.disposeGenerator) {
    _pmrem?.dispose?.()
    _pmrem = null
  }
}

// load HDRI environment from sky box
async function loadEnvironment(skyBoxSrc: string) {
  const generation = ++loadGeneration
  // Wait until renderer is ready or the component unmounts
  await until(() => isDisposed.value || (!!renderer && !!renderer.domElement)).toBeTruthy()
  if (isDisposed.value || generation !== loadGeneration)
    return

  // Dispose the previous render target before switching sky boxes
  clearEnvironment()

  // Recommended renderer configuration for HDR + PBR
  renderer.outputColorSpace = SRGBColorSpace
  // This tone mapping is only for PBR parts. NPR parts disable it when loading the model.
  renderer.toneMapping = ACESFilmicToneMapping

  let hdrTex: DataTexture | null = null
  let rt: WebGLRenderTarget | null = null
  let cubeRT: WebGLCubeRenderTarget | null = null
  let committed = false
  try {
    // Resources:
    // - polyhaven.com
    // - hdrihaven.com
    hdrTex = await new RGBELoader().loadAsync(skyBoxSrc)
    if (isDisposed.value || generation !== loadGeneration)
      return

    hdrTex.mapping = EquirectangularReflectionMapping
    // PMREMGenerator and cubemap conversion sample the base level directly
    hdrTex.generateMipmaps = false
    hdrTex.minFilter = LinearFilter
    hdrTex.magFilter = LinearFilter
    hdrTex.colorSpace = LinearSRGBColorSpace

    const glRenderer = renderer as WebGLRenderer
    // Reuse the PMREM generator across reloads to avoid shader recompilation
    _pmrem ??= new PMREMGenerator(glRenderer)
    rt = _pmrem.fromEquirectangular(hdrTex)

    // Use a 64px half-float cube target to cut readback cost and keep HDR peaks above 1.0
    cubeRT = new WebGLCubeRenderTarget(64, { type: HalfFloatType })
    cubeRT.fromEquirectangularTexture(glRenderer, hdrTex)

    hdrTex.dispose()
    hdrTex = null

    // Generate SH from cube render target
    const probe: LightProbe = await LightProbeGenerator.fromCubeRenderTarget(
      glRenderer,
      cubeRT,
    )
    if (isDisposed.value || generation !== loadGeneration)
      return

    const scn = scene.value as Scene | null
    if (!scn)
      return

    _envRT = rt
    committed = true
    scn.environment = rt.texture // drives PBR materials (Standard/Physical)
    // The blur and intensity controls apply to whatever sits in the background slot,
    // so they are set only while this component is the one filling it.
    if (props.asBackground)
      showAsBackground(scn, rt.texture)

    // emit irrSH for NPR IBL
    emit('skyBoxReady', { irrSH: probe.sh })
  }
  catch (error) {
    if (!isDisposed.value && generation === loadGeneration)
      console.warn('Failed to load HDRI environment:', error)
  }
  finally {
    cubeRT?.dispose()
    hdrTex?.dispose()
    if (!committed)
      rt?.dispose()
  }
}

// Register the watcher synchronously so changes during the first load are not missed
watch(
  // TODO: expose background blurriness and intensity controls if settings need them
  () => props.skyBoxSrc,
  (nextSrc) => {
    void loadEnvironment(nextSrc)
  },
)

onMounted(() => {
  void loadEnvironment(props.skyBoxSrc)
})

function showAsBackground(scn: Scene, texture: Texture) {
  scn.background = texture
  // r152+: background controls (no-ops on older versions)
  scn.backgroundBlurriness = props.backgroundBlurriness
  scn.backgroundIntensity = props.backgroundIntensity
  installedBackground = texture
}

defineExpose({
  reload: async (skyBoxSrc: string) => await loadEnvironment(skyBoxSrc),
  /** Puts the loaded HDRI back in the background slot after a card scene releases it. */
  restoreBackground: () => {
    const scn = scene.value as Scene | null
    const texture = _envRT?.texture
    if (scn && texture)
      showAsBackground(scn, texture)
  },
})

onUnmounted(() => {
  isDisposed.value = true
  loadGeneration += 1
  clearEnvironment({ disposeGenerator: true })
})
</script>

<template>
  <slot />
</template>
