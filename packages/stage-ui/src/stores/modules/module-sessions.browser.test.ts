import type { LeadershipMode, SyncedPiniaRuntime } from 'pinia-plugin-synced'
import type { App } from 'vue'

import { getProfileSettingValue } from '@proj-airi/stage-shared/storage'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createSyncedPiniaPlugin } from 'pinia-plugin-synced'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'

import { useConsciousnessStore } from './consciousness'
import { useModuleSessionsStore } from './module-sessions'

const syncedContexts: Array<{
  app: App
  pinia: ReturnType<typeof createPinia>
  runtime: SyncedPiniaRuntime
}> = []

function createSyncedContext(namespace: string, leadership: LeadershipMode) {
  const pinia = createPinia()
  const runtime = createSyncedPiniaPlugin({
    callTimeout: 5000,
    leadership,
    namespace,
  })
  pinia.use(runtime.plugin)
  // The Hearing store reads the locale while it starts, so the stores start inside a mounted app.
  const app = createApp({
    setup() {
      useModuleSessionsStore()
      return () => null
    },
  })
  app.use(pinia).use(createI18n({ legacy: false, locale: 'en', messages: { en: {} } })).mount(document.createElement('div'))
  syncedContexts.push({ app, pinia, runtime })
  return { pinia, runtime }
}

describe('module sessions synchronization', () => {
  beforeEach(() => localStorage.clear())

  afterEach(() => {
    for (const context of syncedContexts.splice(0)) {
      context.app.unmount()
      context.runtime.dispose()
      disposePinia(context.pinia)
    }
    localStorage.clear()
  })

  it('saves and uses a session of the settings window in the leader window', async () => {
    const namespace = `module-sessions:${crypto.randomUUID()}`
    const leaderContext = createSyncedContext(namespace, 'leader-only')
    await vi.waitFor(() => expect(leaderContext.runtime.isLeader()).toBe(true))
    setActivePinia(leaderContext.pinia)
    const leaderStore = useModuleSessionsStore()
    const leaderConsciousness = useConsciousnessStore()

    const followerContext = createSyncedContext(namespace, 'follower-only')
    setActivePinia(followerContext.pinia)
    const followerStore = useModuleSessionsStore()
    const followerConsciousness = useConsciousnessStore()
    await vi.waitFor(() => expect(followerContext.runtime.getLeaderId()).toBe(leaderContext.runtime.participantId))

    let leaderSaves = 0
    leaderStore.$onAction(({ name }) => {
      if (name === 'saveSession')
        leaderSaves++
    })

    const local = await followerStore.saveSession('consciousness', { provider: 'prompt-api', model: 'a', name: '' })
    const other = await followerStore.saveSession('consciousness', { provider: 'ollama', model: 'b', name: '' })
    expect(leaderSaves).toBe(2)
    expect(getProfileSettingValue('module-sessions.saved')).toMatchObject({ consciousness: [{ id: local }, { id: other }] })

    // The provider change clears the model in each window. The model of the session must win in both.
    for (const [id, provider, model] of [[local, 'prompt-api', 'a'], [other, 'ollama', 'b'], [local, 'prompt-api', 'a']]) {
      await followerStore.useSession('consciousness', id)
      await vi.waitFor(() => expect(followerConsciousness.activeModel).toBe(model))
      await new Promise(resolve => setTimeout(resolve, 100))
      for (const store of [leaderConsciousness, followerConsciousness])
        expect([store.activeProvider, store.activeModel]).toEqual([provider, model])
      expect(followerStore.sessionInUse('consciousness')?.id).toBe(id)
    }

    await followerStore.deleteSession('consciousness', local)
    await vi.waitFor(() => expect(followerStore.sessionsOf('consciousness').map(session => session.id)).toEqual([other]))
    expect(leaderConsciousness.activeProvider).toBe('')
  })
})
