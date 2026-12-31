import type { ModuleSessionValues, SessionModule } from '@proj-airi/stage-ui/stores/modules/module-sessions'

import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'

/** The providers that a module can run on, for the session editor. */
export function sessionProviders(module: SessionModule) {
  const store = useProviderStore()
  switch (module) {
    case 'consciousness': return store.allChatProvidersMetadata
    case 'speech': return store.allAudioSpeechProvidersMetadata.filter(provider => provider.id !== 'speech-noop')
    case 'transcription': return store.allAudioTranscriptionProvidersMetadata
    case 'vision': return store.allVisionProvidersMetadata
  }
}

/** The two lines of a session card. A session without a name shows its model first. */
export function sessionLabel(module: SessionModule, session: ModuleSessionValues & { name?: string }) {
  const provider = sessionProviders(module).find(({ id }) => id === session.provider)
  const providerName = provider?.localizedName ?? session.provider
  const model = useProviderStore().getModelsForProvider(session.provider).find(({ id }) => id === session.model)?.name || session.model
  const voice = session.voiceName || session.voice
  const title = session.name || voice || model
  return {
    title,
    details: [providerName, model, voice].filter(part => part && part !== title).join(' · '),
    icon: provider?.icon ?? 'i-solar:box-minimalistic-bold-duotone',
  }
}
