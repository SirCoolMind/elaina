import type { SettingsSearchModule } from '@proj-airi/stage-ui/libs/settings-search'

import { moduleSessionItems } from './module-session-search'

/** The consciousness page, with its saved sessions. */
export default {
  routes: [{
    path: '/settings/modules/consciousness',
    items: () => moduleSessionItems('consciousness'),
  }],
} satisfies SettingsSearchModule
