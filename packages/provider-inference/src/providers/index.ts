import type { ProviderDefinition } from '../types'

import { providerElevenLabsSpeech, providerElevenLabsTranscription } from './cloud/elevenlabs'
import { providerOpenAICompatibleAudioSpeech, providerOpenAICompatibleAudioTranscription } from './cloud/openai-audio'
import { providerOpenAICompatible } from './cloud/openai-compatible'
import { providerBrowserWebSpeechApi } from './local/browser-web-speech-api'
import { providerGlobalStt } from './local/global-stt'
import { providerIndexTtsVllm } from './local/index-tts-vllm'
import { providerLmStudio } from './local/lm-studio'
import { providerOllama } from './local/ollama'
import { providerPlayer2Speech } from './local/player2-speech'
import { providerSpeechNoop } from './local/speech-noop'
import { providerAivisSpeech, providerVoicevox } from './local/voicevox'

/**
 * Erases configuration types at the registry boundary.
 *
 * A registry selects definitions by a runtime id. It cannot know the selected
 * configuration type. Individual provider exports preserve their exact type.
 */
type ProviderDefinitionRegistration<TId extends string = string> = Pick<ProviderDefinition, 'name' | 'order'> & { id: TId }

type ErasedProviderDefinitions<TDefinitions extends readonly ProviderDefinitionRegistration[]> = {
  [K in keyof TDefinitions]: TDefinitions[K] extends ProviderDefinitionRegistration<infer TId>
    ? ProviderDefinition<Record<string, unknown>, TId>
    : never
}

function eraseProviderDefinitions<const TDefinitions extends readonly ProviderDefinitionRegistration[]>(
  ...definitions: TDefinitions
): ErasedProviderDefinitions<TDefinitions> {
  return definitions as unknown as ErasedProviderDefinitions<TDefinitions>
}

/**
 * Definitions that can load without Vue, Pinia, persistence, or Electron.
 *
 * This list includes Browser-only definitions. Hosts must call
 * `isAvailableBy` before they offer one to a user in the current runtime.
 */
export const portableProviderDefinitions = eraseProviderDefinitions(
  providerOpenAICompatible,
  providerOpenAICompatibleAudioSpeech,
  providerOpenAICompatibleAudioTranscription,
  providerElevenLabsSpeech,
  providerElevenLabsTranscription,
  providerBrowserWebSpeechApi,
  providerGlobalStt,
  providerIndexTtsVllm,
  providerLmStudio,
  providerOllama,
  providerPlayer2Speech,
  providerSpeechNoop,
  providerAivisSpeech,
  providerVoicevox,
)

export { createProviderRegistry, defineProvider } from './registry'
