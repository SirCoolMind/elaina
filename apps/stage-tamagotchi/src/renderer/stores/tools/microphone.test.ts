import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createMicrophoneTool, switchMicrophone } from './microphone'

const devices = vi.hoisted(() => ({ listening: true, error: undefined as string | undefined, setListening: vi.fn<(on: boolean) => Promise<boolean>>() }))
const hearing = vi.hoisted(() => ({ enabled: true, inputMode: 'always-on' }))

vi.mock('@proj-airi/stage-ui/stores/settings', () => ({ useSettingsAudioDevice: () => devices }))
vi.mock('@proj-airi/stage-ui/stores/modules/hearing', () => ({ useHearingStore: () => hearing }))

describe('microphone tool', () => {
  beforeEach(() => {
    devices.listening = true
    devices.error = undefined
    devices.setListening.mockReset().mockImplementation(async (on) => {
      devices.listening = on
      return true
    })
  })

  it('mutes, and says how the user can turn it on again', async () => {
    expect(await switchMicrophone({ action: 'off' })).toContain('click the microphone button')
    expect(devices.listening).toBe(false)
  })

  it('sets the switch also when the app does not listen, so a call cannot open the microphone', async () => {
    devices.listening = false
    await switchMicrophone({ action: 'off' })
    expect(devices.setListening).toHaveBeenCalledWith(false)
  })

  it('toggles in both directions', async () => {
    await switchMicrophone({ action: 'toggle' })
    expect(devices.listening).toBe(false)
    expect(await switchMicrophone({ action: 'toggle' })).toContain('is on')
  })

  it('changes nothing for a status, or when the state is already right', async () => {
    await switchMicrophone({ action: 'status' })
    await switchMicrophone({ action: 'on' })
    expect(devices.setListening).not.toHaveBeenCalled()
  })

  it('reports a refused permission', async () => {
    devices.listening = false
    devices.error = 'Permission denied'
    devices.setListening.mockResolvedValue(false)
    expect(await switchMicrophone({ action: 'on' })).toContain('stays off. Reason: Permission denied')
  })

  it('has a schema that strict providers accept', async () => {
    const { inputSchema } = await createMicrophoneTool()
    expect(inputSchema).toMatchObject({ schema: { type: 'object', additionalProperties: false, required: ['action'] } })
  })
})
