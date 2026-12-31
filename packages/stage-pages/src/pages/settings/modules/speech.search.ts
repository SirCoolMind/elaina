import type { SettingsSearchModule } from '@proj-airi/stage-ui/libs/settings-search'

import { moduleSessionItems } from './module-session-search'

/** The speech page, with its saved sessions. */
export default {
  routes: [{
    path: '/settings/modules/speech',
    items: () => moduleSessionItems('speech'),
  }],
} satisfies SettingsSearchModule
