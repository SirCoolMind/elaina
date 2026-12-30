import type { ProviderTranslator } from '../../../types'

import { z } from 'zod'

import { createOpenAICompatibleProvider } from '../../../xsai'
import { limitSpokenLanguages } from '../../cloud/openai-audio/spoken-languages'
import { defineProvider } from '../../registry'

export const GLOBAL_STT_PROVIDER_ID = 'global-stt'

const DEFAULT_BASE_URL = 'http://127.0.0.1:8178/v1/'

const configSchema = z.object({
  baseUrl: z.string().default(DEFAULT_BASE_URL),
  /** The model that a user gets before the server lists its models. */
  model: z.string().default('tinyasr'),
})

type GlobalSttConfig = z.input<typeof configSchema> & {
  /** Codes of the languages that the user speaks. Without them, the server selects from all languages of the model. */
  languages?: string[]
}

const modelListSchema = z.object({
  data: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    description: z.string().optional(),
  })),
})

function createConfigSchema(t: ProviderTranslator) {
  return configSchema.extend({
    baseUrl: configSchema.shape.baseUrl.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.description'),
      placeholderLocalized: DEFAULT_BASE_URL,
    }),
  })
}

function baseUrlOf(config: GlobalSttConfig) {
  const value = config.baseUrl?.trim() || DEFAULT_BASE_URL
  return value.endsWith('/') ? value : `${value}/`
}

async function listServerModels(config: GlobalSttConfig) {
  const baseUrl = baseUrlOf(config)
  const response = await fetch(new URL('models', baseUrl)).catch((cause: unknown) => {
    throw new Error(`GlobalSTT does not answer at ${baseUrl}. Start it with the desktop shortcut "Start GlobalSTT". Then try again.`, { cause })
  })
  if (!response.ok)
    throw new Error(`GlobalSTT gave no model list (HTTP ${response.status}). Close it and start it again, so the newest version runs.`)
  return modelListSchema.parse(await response.json()).data
}

/**
 * The speech server GlobalSTT on the computer of the user.
 *
 * It follows the OpenAI format. The model of a request selects the engine, and the server loads that engine first when
 * another one runs.
 */
export const providerGlobalStt = defineProvider<GlobalSttConfig, typeof GLOBAL_STT_PROVIDER_ID>({
  id: GLOBAL_STT_PROVIDER_ID,
  order: 1,
  name: 'GlobalSTT (Local)',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.global-stt.title'),
  description: 'Your own speech server on this computer.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.global-stt.description'),
  tasks: ['speech-to-text', 'automatic-speech-recognition', 'asr', 'stt'],
  icon: 'i-solar:microphone-3-bold-duotone',
  requiresCredentials: false,
  capabilities: {
    transcription: { protocol: 'http', generateOutput: true, streamOutput: false, streamInput: false },
  },
  createProviderConfig: ({ t }) => createConfigSchema(t),
  createProvider: config => createOpenAICompatibleProvider({
    baseURL: baseUrlOf(config),
    fetch: config.languages?.length ? limitSpokenLanguages(config.languages) : undefined,
  }),
  extraMethods: {
    listModels: async config => (await listServerModels(config)).map(model => ({
      id: model.id,
      name: model.name ?? model.id,
      provider: GLOBAL_STT_PROVIDER_ID,
      description: model.description ?? '',
      contextLength: 0,
      deprecated: false,
    })),
  },
})
