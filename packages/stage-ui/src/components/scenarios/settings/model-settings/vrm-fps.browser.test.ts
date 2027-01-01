import { deleteDeviceSetting, getDeviceSettingValue } from '@proj-airi/stage-shared/storage'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { expect, it } from 'vitest'
import { nextTick } from 'vue'

it('persists VRM frame limits without changing the model view', async () => {
  const key = 'three.max-fps'
  deleteDeviceSetting(key)
  const { AUTO_MAX_FPS, useModelStore } = await import('@proj-airi/stage-ui-three')
  const pinia = createPinia()
  setActivePinia(pinia)

  try {
    const model = useModelStore()
    const offset = { ...model.modelOffset }
    expect(model.maxFps).toBe(AUTO_MAX_FPS)

    for (const limit of [30, 60, 0, AUTO_MAX_FPS]) {
      model.maxFps = limit
      await nextTick()
      expect(getDeviceSettingValue(key)).toBe(limit)
      expect(model.modelOffset).toEqual(offset)
    }
  }
  finally {
    disposePinia(pinia)
    deleteDeviceSetting(key)
  }
})
