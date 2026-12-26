import type { MaybeRefOrGetter } from 'vue'

import type { ProviderConnection } from '../libs/module-status'

import { errorMessageFrom } from '@moeru/std'
import { isLoopbackUrl } from '@proj-airi/stage-shared'
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import { computed, ref, toRaw, toValue, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { serverAnswers } from '../libs/module-status'
import { useProviderConfigStore } from '../stores/providers/config'
import { useProviderStore } from '../stores/providers/provider'

const SERVER_CHECK_INTERVAL_MS = 5000

/**
 * Checks if the providers work now, while the page is visible.
 *
 * A server on this computer can stop at any time, so it gets a request every 5 seconds.
 * Every other provider gets one check, because its check can start a program or use a cloud service.
 */
export function useProviderConnections(providerIds: MaybeRefOrGetter<string[]>) {
  const { t } = useI18n()
  const providersStore = useProviderStore()
  const configStore = useProviderConfigStore()
  const visibility = useDocumentVisibility()
  const connections = ref<Record<string, ProviderConnection>>({})

  const targets = computed(() => [...new Set(toValue(providerIds))].filter(Boolean).map((id) => {
    const config = configStore.getProviderConfig(id) ?? {}
    return { id, config, serverUrl: isLoopbackUrl(config.baseUrl) ? config.baseUrl : undefined }
  }))
  type Target = typeof targets.value[number]

  async function checkServer(id: string, serverUrl: string): Promise<ProviderConnection> {
    if (!await serverAnswers(serverUrl))
      return { state: 'offline', detail: t('settings.pages.modules.status.no-answer', { address: new URL(serverUrl).host }) }

    const outcome = providersStore.providerRuntimeState[id]?.validationOutcome
    if (outcome === 'unconfigured')
      return { state: 'not-set-up' }
    // The server started after the last check of the app. A new check lets the modules use the provider again.
    if (outcome === 'invalid' && connections.value[id]?.state !== 'online')
      void providersStore.validateProvider(id, { force: true }).catch(error => console.warn('[providers] The check failed:', errorMessageFrom(error)))
    return { state: 'online' }
  }

  async function checkProvider({ id, config }: Target): Promise<ProviderConnection> {
    try {
      // A program on this computer can change after the check at startup, and a new check of it is free.
      if (providersStore.findProviderDefinition(id)?.requiresCredentials === false) {
        // The store can run in another window, and a reactive proxy cannot be sent there.
        const { valid, reason } = await providersStore.validateProviderConfig(id, toRaw(config), { skipChatPingCheck: true })
        return valid ? { state: 'ready' } : { state: 'failed', detail: reason }
      }
      if (await providersStore.validateProvider(id))
        return { state: 'ready' }
      const runtime = providersStore.providerRuntimeState[id]
      return runtime?.validationOutcome === 'unconfigured' ? { state: 'not-set-up' } : { state: 'failed', detail: runtime?.validationReason }
    }
    catch (error) {
      return { state: 'failed', detail: errorMessageFrom(error) }
    }
  }

  async function check(target: Target) {
    const connection = target.serverUrl ? await checkServer(target.id, target.serverUrl) : await checkProvider(target)
    // The selection or the address can change during the check. The newer check gives the result then.
    if (targets.value.some(({ id, serverUrl }) => id === target.id && serverUrl === target.serverUrl))
      connections.value[target.id] = connection
  }

  function checkServers() {
    if (visibility.value === 'visible')
      targets.value.filter(target => target.serverUrl).forEach(target => void check(target))
  }

  watch(() => JSON.stringify(targets.value), () => targets.value.forEach(target => void check(target)), { immediate: true })
  watch(visibility, checkServers)
  useIntervalFn(checkServers, SERVER_CHECK_INTERVAL_MS)

  return connections
}
