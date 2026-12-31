import type { SettingsSearchModule } from '@proj-airi/stage-ui/libs/settings-search'

import { moduleSessionItems } from './module-session-search'

/** The vision page, with its saved sessions. */
export default {
  routes: [{
    path: '/settings/modules/vision',
    items: () => moduleSessionItems('vision'),
  }],
} satisfies SettingsSearchModule
