/**
 * Inference model preloading composable.
 *
 * Reads the user's provider configuration and preloads local inference
 * voice models (Kokoro, Pocket TTS) in the background after a delay.
 * Only the selected voice loads, because each model holds some hundred megabytes.
 *
 * Call `triggerPreload()` once during app initialization (e.g. in App.vue
 * onMounted, after stores are initialized).
 */

import type { PreloadTask } from './use-model-preload'

import { detectWebGPU } from '@proj-airi/stage-shared/webgpu'

import { loadKokoroModel, synthesizeKokoroSpeech } from '../libs/inference/kokoro-runtime'
import { POCKET_TTS_PROVIDER_ID, preparePocketTts } from '../libs/providers/providers/pocket-tts'
import { useSpeechStore } from '../stores/modules/speech'
import { useProviderConfigStore } from '../stores/providers/config'
import { DEFAULT_KOKORO_VOICE, getDefaultKokoroModel, KOKORO_MODELS } from '../workers/kokoro/constants'
import { useModelPreload } from './use-model-preload'

export interface UseInferencePreloadOptions {
  /** Delay in ms before starting preloads (default: 3000) */
  delayMs?: number
}

export function useInferencePreload(options: UseInferencePreloadOptions = {}) {
  const { delayMs = 3000 } = options

  const preload = useModelPreload({ delayMs })

  /**
   * @param loadModels Pass `false` in a window that does not speak. Each window that loads a model keeps its own copy in GPU memory.
   */
  async function triggerPreload(loadModels = true): Promise<void> {
    // Ensure WebGPU capabilities are cached for downstream use
    const capabilities = await detectWebGPU()
    if (!loadModels)
      return

    const providerStore = useProviderConfigStore()
    const { activeSpeechProvider, activeSpeechVoiceId, enabled } = useSpeechStore()
    const tasks: PreloadTask[] = []

    if (enabled && activeSpeechProvider === POCKET_TTS_PROVIDER_ID && activeSpeechVoiceId) {
      tasks.push({
        modelId: `${POCKET_TTS_PROVIDER_ID}-${activeSpeechVoiceId}`,
        loader: () => preparePocketTts(activeSpeechVoiceId),
      })
    }

    if (enabled && activeSpeechProvider === 'kokoro-local' && providerStore.configuredProviders['kokoro-local']) {
      const config = providerStore.getProviderConfig('kokoro-local')
      const modelId = (config?.model as string) || getDefaultKokoroModel(capabilities.supported)
      const modelDef = KOKORO_MODELS.find(m => m.id === modelId)

      if (modelDef) {
        tasks.push({
          modelId: `kokoro-${modelDef.id}`,
          loader: async (signal) => {
            await loadKokoroModel(modelDef.id, { signal })
            // The first synthesis compiles the shaders for some seconds. Do it here, not on the first reply.
            if (!signal.aborted)
              await synthesizeKokoroSpeech(modelDef.id, 'Hello.', DEFAULT_KOKORO_VOICE)
          },
        })
      }
    }

    // NOTICE: Whisper preloading is intentionally omitted here.
    // Whisper's model (~800 MB) is too large to preload eagerly —
    // it should only be loaded when the user explicitly enables ASR.
    // If this changes in the future, add a similar block checking
    // for a configured 'whisper-local' provider.

    if (tasks.length > 0) {
      preload.schedulePreload(tasks)
    }
  }

  return {
    ...preload,
    triggerPreload,
  }
}
