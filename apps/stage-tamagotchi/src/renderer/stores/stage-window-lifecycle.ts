import type { ElectronWindowLifecycleState } from '../../shared/eventa'

import { defineInvoke } from '@moeru/eventa'
import { electronEvents } from '@proj-airi/electron-eventa'
import { getElectronEventaContext } from '@proj-airi/electron-vueuse'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { electronGetWindowLifecycleState, electronWindowLifecycleChanged } from '../../shared/eventa'

export function createDefaultWindowLifecycleState(): ElectronWindowLifecycleState {
  return {
    focused: true,
    minimized: false,
    reason: 'initial',
    updatedAt: 0,
    visible: true,
  }
}

export function shouldPauseStageFromLifecycle(
  state: ElectronWindowLifecycleState,
  options?: { powerSuspended?: boolean },
) {
  // When the app window is moved to another virtual desktop on Windows, it may be treated as not visible
  // by the platform even though we still need the stage to keep animating (for window capture usage).
  // Only pause when minimized or while the system is suspended or locked.
  return state.minimized || Boolean(options?.powerSuspended)
}

export const useStageWindowLifecycleStore = defineStore('stageWindowLifecycle', () => {
  const windowLifecycle = ref<ElectronWindowLifecycleState>(createDefaultWindowLifecycleState())
  const powerSuspended = ref(false)
  const stagePaused = computed(() => shouldPauseStageFromLifecycle(windowLifecycle.value, {
    powerSuspended: powerSuspended.value,
  }))

  let initialized = false

  function updateWindowLifecycle(state: ElectronWindowLifecycleState) {
    windowLifecycle.value = { ...state }
  }

  async function initializeWindowLifecycleBridge() {
    if (initialized)
      return

    initialized = true

    const context = getElectronEventaContext()
    context.on(electronWindowLifecycleChanged, (event) => {
      if (!event?.body)
        return
      updateWindowLifecycle(event.body)
    })
    context.on(electronEvents.powerMonitor.suspended, () => {
      powerSuspended.value = true
    })
    context.on(electronEvents.powerMonitor.lockScreen, () => {
      powerSuspended.value = true
    })
    context.on(electronEvents.powerMonitor.resumed, () => {
      powerSuspended.value = false
    })
    context.on(electronEvents.powerMonitor.unlockScreen, () => {
      powerSuspended.value = false
    })

    try {
      const getWindowLifecycleState = defineInvoke(context, electronGetWindowLifecycleState)
      updateWindowLifecycle(await getWindowLifecycleState())
    }
    catch (error) {
      console.warn('[StageWindowLifecycle] Failed to fetch initial window lifecycle state.', error)
    }
  }

  return {
    initializeWindowLifecycleBridge,
    powerSuspended,
    stagePaused,
    updateWindowLifecycle,
    windowLifecycle,
  }
})
