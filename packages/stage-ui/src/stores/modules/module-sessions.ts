import type {} from 'pinia-plugin-synced'

import { defineProfileSetting, getProfileSettingValue, setProfileSettingValue } from '@proj-airi/stage-shared/storage'
import { nanoid } from 'nanoid'
import { defineStore } from 'pinia'
import { computed, shallowRef } from 'vue'

import * as v from 'valibot'

import { useProviderConfigStore } from '../providers/config'
import { useProviderStore } from '../providers/provider'
import { useConsciousnessStore } from './consciousness'
import { reasoningSettingOf, useConsciousnessSettingsStore } from './consciousness-settings'
import { useHearingStore } from './hearing'
import { useSpeechStore } from './speech'
import { useVisionStore } from './vision'

const SAVED_SETTING = defineProfileSetting('module-sessions', 'saved', { syncGroup: 'preferences' })
const LAST_USED_SETTING = defineProfileSetting('module-sessions', 'last-used', { syncGroup: 'preferences' })

/** The modules that run on a provider and a model. */
export type SessionModule = 'consciousness' | 'speech' | 'transcription' | 'vision'

const sessionValuesSchema = v.object({
  provider: v.string(),
  model: v.string(),
  /** Consciousness: the thinking of the model. Without it, a session keeps the thinking that the model has. */
  reasoning: v.optional(v.string()),
  /** Consciousness: without it, the provider decides the temperature. */
  temperature: v.optional(v.number()),
  /** Consciousness: without it, the provider decides Top P. */
  topP: v.optional(v.number()),
  /** Speech */
  voice: v.optional(v.string()),
  /** Speech: some providers give their voices only as codes, so the name shows on the card before the voices load. */
  voiceName: v.optional(v.string()),
  pitch: v.optional(v.number()),
  ssml: v.optional(v.boolean()),
  /** Transcription */
  confidenceThreshold: v.optional(v.number()),
  languages: v.optional(v.array(v.string())),
  prompt: v.optional(v.string()),
  /** Vision: whether Ollama thinks before it answers. */
  thinking: v.optional(v.boolean()),
})

const sessionSchema = v.object({
  ...sessionValuesSchema.entries,
  id: v.string(),
  /** Empty when the interface names the session after its provider and model. */
  name: v.string(),
})

const savedSessionsSchema = v.partial(v.object({
  consciousness: v.array(sessionSchema),
  speech: v.array(sessionSchema),
  transcription: v.array(sessionSchema),
  vision: v.array(sessionSchema),
}))

const lastUsedSchema = v.record(v.string(), v.string())

/** The provider, the model, and the options of a module. The connection of the provider stays in the provider settings. */
export type ModuleSessionValues = v.InferOutput<typeof sessionValuesSchema>
export type ModuleSession = v.InferOutput<typeof sessionSchema>
type SavedSessions = v.InferOutput<typeof savedSessionsSchema>

const NO_SESSIONS: readonly ModuleSession[] = Object.freeze([])

function load<TSchema extends v.GenericSchema>(schema: TSchema, key: string, fallback: v.InferOutput<TSchema>): v.InferOutput<TSchema> {
  const stored = v.safeParse(schema, getProfileSettingValue(key))
  return stored.success ? stored.output : fallback
}

/**
 * Stores the saved sessions of the modules. A session is a provider with its model and its options.
 *
 * The module stores hold the values that Elaina uses now. `useSession` copies a session into them. A change of a module
 * store from another place, such as the onboarding, changes no session. Then no session is in use.
 */
export const useModuleSessionsStore = defineStore('module-sessions', () => {
  const providersStore = useProviderStore()
  const providerConfigStore = useProviderConfigStore()
  const consciousness = useConsciousnessStore()
  const consciousnessSettings = useConsciousnessSettingsStore()
  const speech = useSpeechStore()
  const hearing = useHearingStore()
  const vision = useVisionStore()

  // Only synchronized actions write the durable values, so a follower cannot persist an uncommitted proposal.
  const saved = shallowRef<SavedSessions>(load(savedSessionsSchema, SAVED_SETTING, {}))
  const lastUsed = shallowRef(load(lastUsedSchema, LAST_USED_SETTING, {}))

  function setSaved(module: SessionModule, sessions: ModuleSession[]) {
    saved.value = { ...saved.value, [module]: sessions }
    setProfileSettingValue(SAVED_SETTING, saved.value)
  }

  function setLastUsed(module: SessionModule, id: string) {
    lastUsed.value = { ...lastUsed.value, [module]: id }
    setProfileSettingValue(LAST_USED_SETTING, lastUsed.value)
  }

  /** The values that each module uses now. A module without a provider or a model has none. */
  const current = computed((): Record<SessionModule, ModuleSessionValues | undefined> => {
    const transcriptionConfig = providerConfigStore.providers[hearing.activeTranscriptionProvider]?.config
    const values: Record<SessionModule, ModuleSessionValues> = {
      consciousness: {
        provider: consciousness.activeProvider,
        model: consciousness.activeModel,
        reasoning: reasoningSettingOf(consciousnessSettings, consciousness.activeProvider, consciousness.activeModel),
        temperature: consciousness.activeTemperature,
        topP: consciousness.activeTopP,
      },
      speech: {
        provider: speech.activeSpeechProvider === 'speech-noop' ? '' : speech.activeSpeechProvider,
        model: speech.activeSpeechModel,
        voice: speech.activeSpeechVoiceId,
        voiceName: speech.activeSpeechVoice?.id === speech.activeSpeechVoiceId ? speech.activeSpeechVoice?.name : undefined,
        pitch: speech.pitch,
        ssml: speech.ssmlEnabled,
      },
      transcription: {
        provider: hearing.activeTranscriptionProvider,
        model: hearing.activeTranscriptionModel,
        confidenceThreshold: hearing.confidenceThreshold,
        languages: Array.isArray(transcriptionConfig?.languages) ? transcriptionConfig.languages.map(String) : undefined,
        prompt: typeof transcriptionConfig?.prompt === 'string' ? transcriptionConfig.prompt : undefined,
      },
      vision: {
        provider: vision.activeProvider,
        model: vision.activeModel,
        thinking: vision.ollamaThinkingEnabled,
      },
    }
    const used = (module: SessionModule) => values[module].provider && values[module].model ? values[module] : undefined
    return { consciousness: used('consciousness'), speech: used('speech'), transcription: used('transcription'), vision: used('vision') }
  })

  function sessionsOf(module: SessionModule): readonly ModuleSession[] {
    return saved.value[module] ?? NO_SESSIONS
  }

  /**
   * The session that a module uses now. Two sessions can share a provider, a model, and a voice and differ in their options,
   * so the last used one comes first.
   */
  function sessionInUse(module: SessionModule): ModuleSession | undefined {
    const values = current.value[module]
    if (!values)
      return undefined
    const matches = sessionsOf(module).filter(session =>
      session.provider === values.provider && session.model === values.model && (session.voice ?? '') === (values.voice ?? ''))
    return matches.find(session => session.id === lastUsed.value[module]) ?? matches[0]
  }

  /** Saves what a module uses now as its first session. It runs once for each module, so a deleted session stays deleted. */
  async function adoptCurrent(module: SessionModule) {
    if (saved.value[module])
      return
    const values = current.value[module]
    const session = values && v.parse(sessionSchema, { ...values, id: nanoid(), name: '' })
    setSaved(module, session ? [session] : [])
    if (session)
      setLastUsed(module, session.id)
  }

  async function apply(module: SessionModule, session: ModuleSessionValues) {
    await providersStore.initializeProvider(session.provider)
    // Some providers read the model from their own settings, for example Kokoro.
    if (providerConfigStore.getProviderConfig(session.provider)?.model !== undefined)
      await providerConfigStore.setProviderModel(session.provider, session.model)

    if (module === 'consciousness') {
      // A new provider clears the model, so the provider comes first.
      consciousness.activeProvider = session.provider
      consciousness.activeModel = session.model
      if (session.temperature !== undefined)
        consciousness.temperature = session.temperature
      if (session.topP !== undefined)
        consciousness.topP = session.topP
      await consciousnessSettings.setTemperatureEnabled(session.temperature !== undefined)
      await consciousnessSettings.setTopPEnabled(session.topP !== undefined)
      if (session.reasoning !== undefined)
        await consciousnessSettings.setReasoningLevel(session.provider, session.model, session.reasoning)
    }
    else if (module === 'speech') {
      await speech.selectProviderModel(session.provider, session.model, session.voice ?? '')
      speech.pitch = session.pitch ?? 0
      speech.ssmlEnabled = session.ssml ?? false
    }
    else if (module === 'transcription') {
      if (session.languages || session.prompt !== undefined) {
        await providerConfigStore.patchProviderConfig(session.provider, {
          ...(session.languages && { languages: session.languages }),
          ...(session.prompt !== undefined && { prompt: session.prompt }),
        })
      }
      hearing.activeTranscriptionProvider = session.provider
      hearing.activeTranscriptionModel = session.model
      hearing.activeCustomModelName = session.model
      if (session.confidenceThreshold !== undefined)
        hearing.confidenceThreshold = session.confidenceThreshold
    }
    else {
      vision.activeProvider = session.provider
      vision.activeModel = session.model
      vision.ollamaThinkingEnabled = session.thinking ?? false
    }
    // A running instance keeps the settings that it started with.
    await providersStore.disposeProviderInstance(session.provider)
  }

  /** Copies a saved session into its module and turns the module on. */
  async function useSession(module: SessionModule, id: string) {
    const session = sessionsOf(module).find(session => session.id === id)
    if (!session)
      return
    await apply(module, session)
    if (module === 'speech')
      speech.enabled = true
    else if (module === 'transcription')
      hearing.enabled = true
    else if (module === 'vision')
      vision.enabled = true
    setLastUsed(module, id)
  }

  /** Adds a session, or replaces the one with the same id. A change of the session in use applies at once, and a module that is off stays off. Returns the id. */
  async function saveSession(module: SessionModule, values: ModuleSessionValues & { id?: string, name: string }) {
    const session = v.parse(sessionSchema, { ...values, id: values.id ?? nanoid(), name: values.name.trim() })
    const wasInUse = sessionInUse(module)?.id === session.id
    const sessions = sessionsOf(module)
    setSaved(module, sessions.some(({ id }) => id === session.id)
      ? sessions.map(existing => existing.id === session.id ? session : existing)
      : [...sessions, session])
    if (wasInUse) {
      await apply(module, session)
      setLastUsed(module, session.id)
    }
    return session.id
  }

  /** Deletes a session. The connection of its provider stays. When the session was in use, the module has no provider after it. */
  async function deleteSession(module: SessionModule, id: string) {
    const wasInUse = sessionInUse(module)?.id === id
    setSaved(module, sessionsOf(module).filter(session => session.id !== id))
    // Another session with the same provider and model can take over. Then nothing changes for the module.
    if (!wasInUse || sessionInUse(module))
      return

    if (module === 'consciousness') {
      consciousness.activeProvider = ''
    }
    else if (module === 'speech') {
      await speech.selectProviderModel('speech-noop', '')
    }
    else if (module === 'transcription') {
      hearing.activeTranscriptionProvider = ''
      hearing.activeTranscriptionModel = ''
      hearing.activeCustomModelName = ''
    }
    else {
      vision.activeProvider = ''
      vision.resetModelSelection()
    }
  }

  return {
    saved,
    lastUsed,
    current,
    sessionsOf,
    sessionInUse,
    adoptCurrent,
    useSession,
    saveSession,
    deleteSession,
  }
}, {
  synced: {
    actions: ['adoptCurrent', 'useSession', 'saveSession', 'deleteSession'],
    state: true,
  },
})
