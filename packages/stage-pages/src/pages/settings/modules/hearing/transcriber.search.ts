import type { SettingsSearchModule } from '@proj-airi/stage-ui/libs/settings-search'

import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'

import { moduleSessionItems, providerViewItems } from '../module-session-search'

/** The speech recognition page, with its saved sessions and the settings of the Hearing view that a provider adds. */
export default {
  routes: [{
    path: '/settings/modules/hearing/transcriber',
    items: async ({ t }) => [
      ...moduleSessionItems('transcription'),
      ...await providerViewItems('hearing', useProviderStore().moduleTranscriptionProvidersMetadata, t),
    ],
  }],
} satisfies SettingsSearchModule
