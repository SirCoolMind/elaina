import type { ExecutableTool } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import type { JSONSchema7 } from '@xsai/text'

import type { FixRequest, LaptopToolName } from '../../../shared/eventa/laptop'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useLlmToolsStore } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import { useCharacterOrchestratorStore } from '@proj-airi/stage-ui/stores/character'
import { TOOL_ICONS } from '@proj-airi/stage-ui/tools/icons'
import { tool } from '@xsai/text'
import { nanoid } from 'nanoid'
import { defineStore } from 'pinia'
import { toJsonSchema } from 'xsschema'

import { fixFinished, laptopRunTool, laptopTools, plannerDue } from '../../../shared/eventa/laptop'

/** Reminders that are due wait this long in the notify queue at most, because a late voice confuses the user. */
const REMINDER_TTL_MS = 10 * 60_000

/** Describes due reminders to the character, which then tells the user in its own words. */
export function toReminderNotify(due: Array<{ text: string, late: boolean }>, id: string) {
  const missed = due.some(reminder => reminder.late)
  return {
    type: 'spark:notify' as const,
    source: 'laptop:planner',
    data: {
      id,
      eventId: id,
      kind: 'reminder' as const,
      urgency: 'immediate' as const,
      ttlMs: REMINDER_TTL_MS,
      headline: `Reminder for the user: ${due.map(reminder => reminder.text).join('; ')}`,
      note: `The user asked you to remind them of this. Tell them now, briefly and in character.${missed ? ' The app was closed at the planned time, so say that this reminder is late.' : ''}`,
      payload: { reminders: due },
      destinations: ['character'],
    },
  }
}

/** Describes the end of a request to Claude Code to the character. */
export function toFixNotify({ id, title, state, summary }: Pick<FixRequest, 'id' | 'title' | 'state' | 'summary'>) {
  const eventId = `fix:${id}`
  return {
    type: 'spark:notify' as const,
    source: 'laptop:fixer',
    data: {
      id: eventId,
      eventId,
      kind: 'ping' as const,
      urgency: 'immediate' as const,
      ttlMs: REMINDER_TTL_MS,
      headline: `Claude Code ended the request "${title}": ${state === 'ready' ? 'the change is ready' : 'it did not work'}`,
      note: `The user asked you to hand over this change of the app. Tell them the result now, briefly and in character.${state === 'ready' ? ' Ask if they want to keep or to discard the change. Do not decide it yourself.' : ''}`,
      payload: { id, summary },
      destinations: ['character'],
    },
  }
}

/**
 * Exposes the laptop tools to the model and speaks the reminders that are due.
 * The main process owns the tools. Only the leader window calls {@link refresh}, so one window speaks.
 */
export const useTamagotchiLaptopStore = defineStore('tamagotchi-laptop-tools', () => {
  const llmToolsStore = useLlmToolsStore()
  const orchestrator = useCharacterOrchestratorStore()
  const context = useElectronEventaContext()
  const runTool = useElectronEventaInvoke(laptopRunTool)
  let stopEvents: (() => void) | undefined

  function speak(event: ReturnType<typeof toReminderNotify> | ReturnType<typeof toFixNotify>) {
    void orchestrator.handleSparkNotify(event, { forceTextResponse: true }).catch(error => console.warn('[laptop] Cannot speak a message:', errorMessageFrom(error)))
  }

  async function execute(name: LaptopToolName, input: unknown) {
    try {
      const { text, image } = await runTool({ name, input })
      return image ? [{ type: 'text' as const, text }, { type: 'image' as const, data: image }] : text
    }
    catch (error) {
      return JSON.stringify({ error: errorMessageFrom(error) ?? 'The laptop tool failed.' })
    }
  }

  async function refresh() {
    const names = Object.keys(laptopTools) as LaptopToolName[]
    const tools = await Promise.all(names.map(async name => ({
      ...tool({
        name,
        description: laptopTools[name].description,
        inputSchema: await toJsonSchema(laptopTools[name].schema) as JSONSchema7,
        strict: true,
        execute: input => execute(name, input),
      }),
      icon: name.startsWith('planner_') ? TOOL_ICONS.planner : TOOL_ICONS.computerUse,
      id: `laptop:${name}`,
    } satisfies ExecutableTool)))
    // The same id replaces an earlier registration.
    llmToolsStore.addTools(...tools)

    stopEvents?.()
    const stops = [
      context.value.on(plannerDue, ({ body }) => {
        if (body?.length)
          speak(toReminderNotify(body, `reminder:${nanoid()}`))
      }),
      context.value.on(fixFinished, ({ body }) => {
        if (body)
          speak(toFixNotify(body))
      }),
    ]
    stopEvents = () => stops.forEach(stop => stop())
  }

  return { refresh }
}, {
  synced: {
    actions: ['refresh'],
    state: false,
  },
})
