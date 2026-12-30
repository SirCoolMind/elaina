import { describe, expect, it, vi } from 'vitest'
import { toJsonSchema } from 'xsschema'

import { laptopTools } from '../../../shared/eventa/laptop'
import { toReminderNotify } from './laptop'

vi.mock('@proj-airi/electron-vueuse', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/ai/chat-llm/tools', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/character', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/character/runtime-config', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/chat', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/modules/hearing', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/modules/vision', () => ({}))
vi.mock('@proj-airi/stage-ui/stores/settings', () => ({}))

describe('laptop tools', () => {
  it('has schemas that strict providers accept', async () => {
    for (const { schema } of Object.values(laptopTools)) {
      const json = await toJsonSchema(schema) as { type?: string, properties?: object, required?: string[], additionalProperties?: boolean }
      expect(json.type).toBe('object')
      expect(json.additionalProperties).toBe(false)
      expect(json.required ?? []).toEqual(Object.keys(json.properties ?? {}))
    }
  })

  it('tells the character that a reminder is late', () => {
    expect(toReminderNotify([{ text: 'Call', late: false }], 'r1').data.note).not.toContain('late')
    const late = toReminderNotify([{ text: 'Call', late: true }, { text: 'Eat', late: false }], 'r1').data
    expect(late.headline).toBe('Reminder for the user: Call; Eat')
    expect(late.note).toContain('late')
  })
})
