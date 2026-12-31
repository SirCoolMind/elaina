import type { SettingsSearchContext, SettingsSearchItem } from '@proj-airi/stage-shared/settings-search'
import type { ProviderMetadata } from '@proj-airi/stage-ui/libs/providers/metadata'
import type { ProviderViews } from '@proj-airi/stage-ui/libs/providers/views'
import type { SessionModule } from '@proj-airi/stage-ui/stores/modules/module-sessions'

import { translateMetadata } from '@proj-airi/i18n'
import { settingsSearchItemKey } from '@proj-airi/stage-shared/settings-search'
import { useModuleSessionsStore } from '@proj-airi/stage-ui/stores/modules/module-sessions'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'

import { sessionLabel } from './module-session-label'

/** The marker of a session card on a module page. */
export function moduleSessionSearchKey(module: SessionModule, sessionId: string) {
  return settingsSearchItemKey('module-session', module, sessionId)
}

/** Lists the saved sessions of a module. The second line of a card names its provider and model, so a search for one finds the card. */
export function moduleSessionItems(module: SessionModule): SettingsSearchItem[] {
  return useModuleSessionsStore().sessionsOf(module).map((session) => {
    const { title, details } = sessionLabel(module, session)
    return { title: details ? `${title} · ${details}` : title, key: moduleSessionSearchKey(module, session.id) }
  })
}

/**
 * Lists the settings of the views that the providers add to a module page, such as the Hearing controls of a transcription provider.
 *
 * Each provider imports the settings of its views with `?settings-search`, so the build-time scan reads them from the view itself.
 * The page shows only the view of the provider in use.
 */
export async function providerViewItems(
  view: keyof ProviderViews,
  providers: readonly ProviderMetadata[],
  t: SettingsSearchContext['t'],
): Promise<SettingsSearchItem[]> {
  const providerStore = useProviderStore()
  const items = await Promise.all(providers.map(async (provider) => {
    const load = providerStore.findProviderDefinition(provider.id)?.viewSearchEntries?.[view]
    if (!load)
      return []
    const { default: entries } = await load()
    return entries.map(entry => ({
      title: translateMetadata(t, entry.key),
      key: entry.key,
      gates: [...entry.gates],
      section: provider.localizedName,
    }))
  }))
  return items.flat()
}
