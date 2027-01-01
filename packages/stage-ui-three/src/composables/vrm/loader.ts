import type { WebGLRenderer } from 'three'

import {
  MToonMaterialLoaderPlugin,
  MToonMaterialOutlineWidthMode,
  VRMLoaderPlugin,
} from '@pixiv/three-vrm'
import { VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

import { isGlbImageOpaque, OPAQUE_ALPHA_CUTOFF_KEY } from './opaque-mask'

let loader: GLTFLoader
let ktx2Loader: KTX2Loader | undefined
let detectedRenderer: WebGLRenderer | undefined

// Lilia: This is an experimental option to enable fallback outline for all materials regardless of the original outline settings.
const AIRI_ALL_OUTLINE = false

interface OutlineFallbackSettings {
  mode: MToonMaterialOutlineWidthMode
  widthFactor: number
}

interface GltfMaterialJson {
  alphaCutoff?: number
  alphaMode?: string
  pbrMetallicRoughness?: {
    baseColorTexture?: { index?: number }
  }
}

interface GltfTextureJson {
  extensions?: {
    KHR_texture_basisu?: { source?: number }
  }
  source?: number
}

interface GltfImageJson {
  bufferView?: number
  mimeType?: string
}

interface GltfJson {
  images?: GltfImageJson[]
  materials?: GltfMaterialJson[]
  textures?: GltfTextureJson[]
}

class AiriMToonMaterialLoaderPlugin extends MToonMaterialLoaderPlugin {
  private _outlineFallbackSettings?: OutlineFallbackSettings
  private readonly _opaqueMaskCutoffs = new Map<number, number>()

  override async beforeRoot() {
    await super.beforeRoot()

    // Inspect MASK image headers before KTX2Loader transfers bufferViews to its worker and detaches them.
    await this._collectOpaqueMaskCutoffs()

    if (!AIRI_ALL_OUTLINE)
      return

    this._outlineFallbackSettings = this._resolveOutlineFallbackSettings()
  }

  override async extendMaterialParams(materialIndex: number, materialParams: Record<string, unknown>) {
    const pending = super.extendMaterialParams(materialIndex, materialParams)
    this._applyOutlineFallback(materialIndex, materialParams)
    await pending
    // Wait for GLTFLoader's synchronous alphaTest assignment before clearing it for opaque MASK textures.
    this._disableOpaqueMaskAlphaTest(materialIndex, materialParams)
  }

  private _applyOutlineFallback(materialIndex: number, materialParams: Record<string, unknown>) {
    if (!AIRI_ALL_OUTLINE)
      return

    const extension = this._getMToonExtension(materialIndex)
    if (!extension)
      return

    if (this._hasEnabledOutline(extension))
      return

    if (!this._outlineFallbackSettings)
      return

    // NOTICE: We patch fallback outline params before three-vrm starts mesh setup so the upstream
    // `MToonMaterialLoaderPlugin` can keep using its own `_generateOutline()` path. This keeps the
    // same mesh + material array + geometry groups structure as the stock loader.
    materialParams.outlineWidthMode = this._outlineFallbackSettings.mode
    materialParams.outlineWidthFactor = this._outlineFallbackSettings.widthFactor
  }

  private async _collectOpaqueMaskCutoffs() {
    this._opaqueMaskCutoffs.clear()
    const json = this.parser.json as GltfJson
    const materials = json.materials
    if (!materials?.length)
      return

    const imageOpaqueCache = new Map<number, Promise<boolean>>()
    for (let materialIndex = 0; materialIndex < materials.length; materialIndex++) {
      const materialDef = materials[materialIndex]
      if (materialDef?.alphaMode !== 'MASK')
        continue

      const cutoff = typeof materialDef.alphaCutoff === 'number' ? materialDef.alphaCutoff : 0.5
      if (cutoff <= 0)
        continue

      const textureIndex = materialDef.pbrMetallicRoughness?.baseColorTexture?.index
      if (textureIndex === undefined) {
        this._opaqueMaskCutoffs.set(materialIndex, cutoff)
        continue
      }

      const textureDef = json.textures?.[textureIndex]
      const sourceIndex = textureDef?.extensions?.KHR_texture_basisu?.source ?? textureDef?.source
      if (sourceIndex === undefined)
        continue

      let check = imageOpaqueCache.get(sourceIndex)
      if (!check) {
        check = this._isImageOpaque(json, sourceIndex)
        imageOpaqueCache.set(sourceIndex, check)
      }
      if (await check)
        this._opaqueMaskCutoffs.set(materialIndex, cutoff)
    }
  }

  private _disableOpaqueMaskAlphaTest(materialIndex: number, materialParams: Record<string, unknown>) {
    const cutoff = this._opaqueMaskCutoffs.get(materialIndex)
    if (cutoff === undefined)
      return

    // Clearing alphaTest omits USE_ALPHATEST (no shader discard) and restores hardware early-Z.
    // Keep the glTF cutoff in userData so hidden-materials still hides opacity-muted parts.
    materialParams.alphaTest = 0
    materialParams.userData = {
      ...(materialParams.userData as Record<string, unknown> | undefined),
      [OPAQUE_ALPHA_CUTOFF_KEY]: cutoff,
    }
  }

  private async _isImageOpaque(json: GltfJson, sourceIndex: number): Promise<boolean> {
    const imageDef = json.images?.[sourceIndex]
    if (!imageDef || imageDef.bufferView === undefined)
      return false

    const buffer = await this.parser.getDependency('bufferView', imageDef.bufferView)
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0)
      return false

    return isGlbImageOpaque(imageDef.mimeType, new Uint8Array(buffer))
  }

  private _hasEnabledOutline(extension: NonNullable<ReturnType<MToonMaterialLoaderPlugin['_getMToonExtension']>>) {
    return typeof extension.outlineWidthMode === 'string'
      && extension.outlineWidthMode !== MToonMaterialOutlineWidthMode.None
      && typeof extension.outlineWidthFactor === 'number'
      && extension.outlineWidthFactor > 0
  }

  private _resolveOutlineFallbackSettings() {
    const materials = (this.parser.json as { materials?: unknown[] }).materials
    if (!materials?.length)
      return undefined

    const groupedWidthFactors = new Map<MToonMaterialOutlineWidthMode, number[]>()

    for (let materialIndex = 0; materialIndex < materials.length; materialIndex++) {
      const extension = this._getMToonExtension(materialIndex)
      if (!extension || !this._hasEnabledOutline(extension))
        continue

      const mode = extension.outlineWidthMode as MToonMaterialOutlineWidthMode
      const widthFactors = groupedWidthFactors.get(mode) ?? []
      widthFactors.push(extension.outlineWidthFactor!)
      groupedWidthFactors.set(mode, widthFactors)
    }

    if (groupedWidthFactors.size === 0)
      return undefined

    let dominantMode: MToonMaterialOutlineWidthMode | undefined
    let dominantModeWidthFactors: number[] = []

    for (const [mode, widthFactors] of groupedWidthFactors) {
      if (widthFactors.length <= dominantModeWidthFactors.length)
        continue

      dominantMode = mode
      dominantModeWidthFactors = widthFactors
    }

    if (!dominantMode || dominantModeWidthFactors.length === 0)
      return undefined

    const widthFactorAverage = dominantModeWidthFactors.reduce((sum, value) => sum + value, 0) / dominantModeWidthFactors.length

    return {
      mode: dominantMode,
      widthFactor: widthFactorAverage,
    } satisfies OutlineFallbackSettings
  }
}

export function useVRMLoader(renderer?: WebGLRenderer) {
  if (!ktx2Loader) {
    // Leave transcoderPath unset so Three.js resolves basis_transcoder.{js,wasm} via import.meta.url for Vite bundling.
    ktx2Loader = new KTX2Loader()
  }

  if (renderer && renderer !== detectedRenderer) {
    ktx2Loader.detectSupport(renderer)
    detectedRenderer = renderer
  }

  if (loader) {
    return loader
  }

  loader = new GLTFLoader()
  loader.setKTX2Loader(ktx2Loader)

  loader.crossOrigin = 'anonymous'
  loader.register((parser) => {
    // NOTICE: Keep the ALL_OUTLINE policy inside the loader stage so three-vrm itself can decide
    // whether to generate the built-in outline layer. This avoids rebuilding the same-mesh
    // dual-material/groups structure later in AIRI runtime hooks.
    const mtoonMaterialPlugin = new AiriMToonMaterialLoaderPlugin(parser)
    return new VRMLoaderPlugin(parser, { mtoonMaterialPlugin })
  })
  // loader.register(parser => new VRMCoreLoaderPlugin(parser))
  loader.register(parser => new VRMAnimationLoaderPlugin(parser))

  return loader
}
