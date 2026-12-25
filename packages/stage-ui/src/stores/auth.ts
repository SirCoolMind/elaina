import type { Session, User } from 'better-auth'
import type {} from 'pinia-plugin-synced'

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

type AuthHook = () => void | Promise<void>

/**
 * The owner of the data on this device.
 *
 * This build has no account and no sign-in, so nothing in the app sets a user. The owner is always `local`,
 * and each store that can sync with an account stays on this device.
 *
 * The refs stay writable, because the tests of the sync stores set an owner to check how data of two owners stays apart.
 * This store sends no request and saves nothing.
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const session = ref<Session | null>(null)
  const token = ref<string | null>(null)

  const isAuthenticated = computed(() => !!user.value && !!session.value)
  const userId = computed(() => user.value?.id ?? 'local')
  const hasCredentials = computed(() => Boolean(token.value))

  /** Increases when another owner takes over. A request of an earlier version must not write its result. */
  const sessionVersion = ref(0)
  /** The version that `user` belongs to. */
  const verifiedSessionVersion = ref(0)
  /** False while `token` can belong to another owner than `user`. Requests that move private data must wait. */
  const isSessionVerified = computed(() => verifiedSessionVersion.value === sessionVersion.value)
  const verifiedSession = computed(() => isAuthenticated.value && isSessionVerified.value
    ? { userId: userId.value, sessionVersion: sessionVersion.value } as const
    : null)

  const authenticatedHooks = new Set<AuthHook>()
  const logoutHooks = new Set<AuthHook>()

  /** Runs `hook` when an owner takes over, and at once if there is one. Returns a function that removes the hook. */
  function onAuthenticated(hook: AuthHook) {
    authenticatedHooks.add(hook)
    if (isAuthenticated.value)
      void hook()
    return () => void authenticatedHooks.delete(hook)
  }

  /** Runs `hook` when the data goes back to the local owner. Returns a function that removes the hook. */
  function onLogout(hook: AuthHook) {
    logoutHooks.add(hook)
    return () => void logoutHooks.delete(hook)
  }

  watch(isAuthenticated, (authenticated) => {
    for (const hook of authenticated ? authenticatedHooks : logoutHooks)
      void hook()
  })

  return {
    user,
    session,
    token,
    isAuthenticated,
    userId,
    hasCredentials,
    sessionVersion,
    verifiedSessionVersion,
    isSessionVerified,
    verifiedSession,
    onAuthenticated,
    onLogout,
  }
}, {
  synced: { state: true },
})
