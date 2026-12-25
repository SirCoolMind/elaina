import { detectWebGPU } from '@proj-airi/stage-shared/webgpu'

import { AGY_DEFAULT_MODEL, AGY_PROVIDER_ID } from '../../libs/providers/providers/agy-cli'
import { isAgyHost } from '../../libs/providers/providers/agy-cli/client'
import { DEFAULT_KOKORO_VOICE, getDefaultKokoroModel } from '../../workers/kokoro/constants'
import { useProviderConfigStore } from '../providers/config'
import { useProviderStore } from '../providers/provider'
import { useConsciousnessStore } from './consciousness'
import { useHearingStore } from './hearing'
import { useSpeechStore } from './speech'
import { useVisionStore } from './vision'

/**
 * Selects the local agy CLI as the chat provider when no usable provider is selected.
 *
 * The caller must own synchronized Pinia leadership. A provider that this build knows stays selected,
 * so a user who picks LM Studio keeps it. Hosts that cannot start the CLI keep an empty selection.
 *
 * @returns `true` when the command changes the selection.
 */
export async function selectLocalChatIfEmpty(): Promise<boolean> {
  const consciousnessStore = useConsciousnessStore()
  const providerStore = useProviderStore()
  if (!isAgyHost() || providerStore.findProviderDefinition(consciousnessStore.activeProvider))
    return false

  await providerStore.initializeProvider(AGY_PROVIDER_ID)
  await providerStore.forceProviderConfigured(AGY_PROVIDER_ID)
  consciousnessStore.customModelName = ''
  consciousnessStore.activeProvider = AGY_PROVIDER_ID
  consciousnessStore.activeModel = AGY_DEFAULT_MODEL
  return true
}

/**
 * Selects the local Kokoro voice when speech is on and no voice provider is selected.
 *
 * The caller must own synchronized Pinia leadership. A user who selects None turns speech off, so the character
 * stays silent. Only the desktop app selects the voice, because it downloads a model of about 330 MB one time.
 *
 * @returns `true` when the command changes the selection.
 */
export async function selectLocalVoiceIfEmpty(): Promise<boolean> {
  const speechStore = useSpeechStore()
  const providerStore = useProviderStore()
  if (!isAgyHost() || !speechStore.enabled || speechStore.activeSpeechProvider !== 'speech-noop')
    return false

  const { supported } = await detectWebGPU()
  const model = getDefaultKokoroModel(supported)
  await providerStore.initializeProvider('kokoro-local')
  await useProviderConfigStore().patchProviderConfig('kokoro-local', { model })
  await providerStore.forceProviderConfigured('kokoro-local')
  await speechStore.selectProviderModel('kokoro-local', model, DEFAULT_KOKORO_VOICE)
  return true
}

/**
 * Removes provider state that is valid only during an authenticated session.
 *
 * The caller must own synchronized Pinia leadership. Custom module selections
 * remain unchanged. An official speech selection falls back to No Speech so
 * the speech pipeline keeps its account-free disabled state after logout.
 *
 * @returns `true` when the command changes module or provider state.
 */
export async function unconfigureAuthenticationProviders(): Promise<boolean> {
  const consciousnessStore = useConsciousnessStore()
  const hearingStore = useHearingStore()
  const speechStore = useSpeechStore()
  const visionStore = useVisionStore()
  const providerStore = useProviderStore()
  const providerConfigStore = useProviderConfigStore()
  let changed = false

  if (providerConfigStore.providers[consciousnessStore.activeProvider]?.configuredBy === 'authentication') {
    consciousnessStore.activeProvider = ''
    consciousnessStore.activeModel = ''
    consciousnessStore.customModelName = ''
    changed = true
  }

  if (providerConfigStore.providers[hearingStore.activeTranscriptionProvider]?.configuredBy === 'authentication') {
    hearingStore.activeTranscriptionProvider = ''
    hearingStore.activeTranscriptionModel = ''
    hearingStore.activeCustomModelName = ''
    changed = true
  }

  if (providerConfigStore.providers[speechStore.activeSpeechProvider]?.configuredBy === 'authentication') {
    speechStore.activeSpeechProvider = 'speech-noop'
    speechStore.activeSpeechModel = ''
    speechStore.activeSpeechVoiceId = ''
    speechStore.activeSpeechVoice = undefined
    changed = true
  }

  if (providerConfigStore.providers[visionStore.activeProvider]?.configuredBy === 'authentication') {
    visionStore.activeProvider = ''
    visionStore.activeModel = ''
    visionStore.customModelName = ''
    changed = true
  }

  for (const [providerId, provider] of Object.entries(providerConfigStore.providers)) {
    if (provider.configuredBy !== 'authentication')
      continue

    const isPersistedAsAdded = providerConfigStore.addedProviders[providerId]
    if (provider.status === 'unconfigured' && !isPersistedAsAdded)
      continue

    await providerStore.setProviderUnconfigured(providerId)
    changed = true
  }

  return changed
}
