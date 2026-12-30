import type { ExecutableTool } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import type { ToolAttributionContext } from '@proj-airi/stage-ui/types/chat'
import type { JSONSchema7, ToolExecuteOptions } from '@xsai/text'

import type { LaptopToolName, SelfSettings } from '../../../shared/eventa/laptop'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaContext, useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { useLlmToolsStore } from '@proj-airi/stage-ui/stores/ai/chat-llm/tools'
import { useCharacterOrchestratorStore } from '@proj-airi/stage-ui/stores/character'
import { useCharacterRuntimeConfig } from '@proj-airi/stage-ui/stores/character/runtime-config'
import { useChatStore } from '@proj-airi/stage-ui/stores/chat'
import { useHearingStore } from '@proj-airi/stage-ui/stores/modules/hearing'
import { useVisionStore } from '@proj-airi/stage-ui/stores/modules/vision'
import { useSettingsAudioDevice } from '@proj-airi/stage-ui/stores/settings'
import { TOOL_ICONS } from '@proj-airi/stage-ui/tools/icons'
import { tool } from '@xsai/text'
import { nanoid } from 'nanoid'
import { defineStore } from 'pinia'
import { toJsonSchema } from 'xsschema'

import { laptopAnswer, laptopQuestion, laptopRunTool, laptopTools, plannerDue } from '../../../shared/eventa/laptop'
import { storeLaptopPicture } from './laptop-picture'
import { createMicrophoneTool } from './microphone'

/** Reminders that are due wait this long in the notify queue at most, because a late voice confuses the user. */
const REMINDER_TTL_MS = 10 * 60_000

const fileTools = new Set<LaptopToolName>(['read_file', 'list_dir', 'manage_files'])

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

/**
 * Exposes the laptop tools to the model and speaks the reminders that are due.
 * The main process owns the tools. Only the leader window calls {@link refresh}, so one window speaks.
 */
export const useTamagotchiLaptopStore = defineStore('tamagotchi-laptop-tools', () => {
  const llmToolsStore = useLlmToolsStore()
  const orchestrator = useCharacterOrchestratorStore()
  const context = useElectronEventaContext()
  const runTool = useElectronEventaInvoke(laptopRunTool)
  const answer = useElectronEventaInvoke(laptopAnswer)
  let stopReminders: (() => void) | undefined

  /** Reads the settings that explain how the character works now. Addresses and keys stay out. */
  function readSettings(): SelfSettings {
    const hearing = useHearingStore()
    const vision = useVisionStore()
    const character = useCharacterRuntimeConfig().resolveStageCharacter()
    const selection = (provider = '', model = '') => provider ? [provider, model].filter(Boolean).join(', ') : 'not selected'
    return {
      'Character': character?.card.name ?? 'none',
      'Brain': selection(character?.consciousness.provider, character?.consciousness.model),
      'Voice': selection(character?.speech.provider, character?.speech.voice_id),
      'Ears': hearing.enabled ? selection(hearing.activeTranscriptionProvider, hearing.activeTranscriptionModel) : 'off',
      'Microphone': useSettingsAudioDevice().listening ? 'on' : 'off',
      'Listening mode': hearing.inputMode,
      'Send speech automatically': hearing.autoSendEnabled ? 'on' : 'off, so speech waits as a draft',
      'Brain checks speech before it is sent': hearing.endJudgeEnabled || hearing.rephraseEnabled ? 'on, which delays each answer' : 'off',
      'Vision model': vision.enabled ? selection(character?.vision.provider, character?.vision.model) : 'off',
    }
  }

  async function execute(name: LaptopToolName, input: unknown, attribution?: ToolAttributionContext) {
    const chat = useChatStore()
    const subChat = attribution && chat.isSubChatSession(attribution.sessionId) ? attribution.sessionId : undefined
    // Several sub-chats can ask at the same time, so their questions show in the main chat, each with its sub-chat.
    const asks = subChat ? nanoid() : undefined
    const stopQuestions = subChat === undefined
      ? undefined
      : context.value.on(laptopQuestion, ({ body }) => {
          if (!body || body.asks !== asks)
            return
          const { id, message, detail, buttons, cancel } = body
          void chat.askInSubChat(subChat, { id, message, detail, buttons, cancel }).then(choice => answer({ id, choice })).catch(error => console.warn('[laptop] Cannot answer a question:', errorMessageFrom(error)))
        })
    try {
      const { text, image, picture } = await runTool({ name, input, asks, turn: attribution?.turnId, settings: name === 'about_yourself' || name === 'write_update_request' ? readSettings() : undefined })
      // The picture belongs to a chat. A failure to store it must not lose the answer.
      const shown = picture && attribution && await storeLaptopPicture(picture, attribution.sessionId).catch(error => console.warn('[laptop] Cannot store a picture:', errorMessageFrom(error)))
      if (!image && !shown)
        return text
      return [{ type: 'text' as const, text }, ...image ? [{ type: 'image' as const, data: image }] : [], ...shown ? [shown] : []]
    }
    catch (error) {
      return JSON.stringify({ error: errorMessageFrom(error) ?? 'The laptop tool failed.' })
    }
    finally {
      stopQuestions?.()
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
        execute: (input, options?: ToolExecuteOptions & { attribution?: ToolAttributionContext }) => execute(name, input, options?.attribution),
      }),
      icon: name.startsWith('planner_') ? TOOL_ICONS.planner : fileTools.has(name) ? TOOL_ICONS.files : TOOL_ICONS.computerUse,
      id: `laptop:${name}`,
    } satisfies ExecutableTool)))
    // The same id replaces an earlier registration.
    llmToolsStore.addTools(...tools, await createMicrophoneTool())

    stopReminders?.()
    stopReminders = context.value.on(plannerDue, ({ body }) => {
      if (body?.length)
        void orchestrator.handleSparkNotify(toReminderNotify(body, `reminder:${nanoid()}`), { forceTextResponse: true }).catch(error => console.warn('[laptop] Cannot speak a reminder:', errorMessageFrom(error)))
    })
  }

  return { refresh }
}, {
  synced: {
    actions: ['refresh'],
    state: false,
  },
})
