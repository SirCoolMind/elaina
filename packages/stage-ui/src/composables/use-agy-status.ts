import type { AgyStatus } from '@proj-airi/stage-shared/agy'

import { errorMessageFrom } from '@moeru/std'
import { computed, shallowRef } from 'vue'

import { getAgyClient, isAgyHost } from '../libs/providers/providers/agy-cli/client'

export type AgyConnection = 'checking' | 'not-installed' | 'sign-in-needed' | 'signed-in'

// Every view of a window shows the same CLI, so they share one state and one check.
const status = shallowRef<AgyStatus>()
const checking = shallowRef(false)
const error = shallowRef('')
/** True after the sign-in window opened, until the next check. */
const loginOpened = shallowRef(false)
let pendingCheck: Promise<void> | undefined

/** Checks the CLI again. A call during a check waits for that check. */
function refresh(): Promise<void> {
  if (!isAgyHost())
    return Promise.resolve()
  pendingCheck ??= (async () => {
    checking.value = true
    try {
      status.value = await getAgyClient().getStatus()
      error.value = status.value.error ?? ''
      loginOpened.value = false
    }
    catch (caught) {
      error.value = errorMessageFrom(caught) ?? 'Unknown error.'
    }
    finally {
      checking.value = false
      pendingCheck = undefined
    }
  })()
  return pendingCheck
}

async function openLogin(): Promise<void> {
  try {
    await getAgyClient().openLogin()
    error.value = ''
    loginOpened.value = true
  }
  catch (caught) {
    error.value = errorMessageFrom(caught) ?? 'Unknown error.'
  }
}

const connection = computed<AgyConnection>(() => {
  if (!status.value)
    return error.value ? 'sign-in-needed' : 'checking'
  if (!status.value.installed)
    return 'not-installed'
  return status.value.signedIn ? 'signed-in' : 'sign-in-needed'
})

/** The sign-in state of the local Antigravity CLI. The first use in a window starts a check. */
export function useAgyStatus() {
  if (!status.value && !error.value)
    void refresh()
  return { checking, connection, error, loginOpened, openLogin, refresh }
}
