import type { ProviderContext, ProviderTranslator } from '../../../types'

import { listModels, models } from '@xsai/model'
import { z } from 'zod'

import { createOpenAICompatibleProvider } from '../../../xsai'
import { defineProvider } from '../../registry'
import { limitSpokenLanguages } from './spoken-languages'

const openAICompatibleAudioConfigSchema = z.object({
  apiKey: z.string(),
  baseUrl: z.string().default(''),
})

type OpenAICompatibleAudioConfig = z.input<typeof openAICompatibleAudioConfigSchema>

/** The transcription settings on the Hearing page. They do not belong to the connection. */
interface OpenAICompatibleTranscriptionConfig extends OpenAICompatibleAudioConfig {
  /** Codes of the languages that the user speaks. Without them, the server selects from all languages. */
  languages?: string[]
}

function createAudioConfigSchema(t: ProviderTranslator) {
  const schema = openAICompatibleAudioConfigSchema
  return schema.extend({
    apiKey: schema.shape.apiKey.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.placeholder'),
      type: 'password',
    }),
    baseUrl: schema.shape.baseUrl.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.placeholder'),
    }),
  })
}

function normalizeBaseUrl(baseUrl: string | undefined) {
  const value = baseUrl?.trim() ?? ''
  return value && !value.endsWith('/') ? `${value}/` : value
}

function createAudioProvider(config: OpenAICompatibleAudioConfig) {
  return createOpenAICompatibleProvider({
    apiKey: config.apiKey.trim(),
    baseURL: normalizeBaseUrl(config.baseUrl),
  })
}

function createTranscriptionProvider(config: OpenAICompatibleTranscriptionConfig) {
  return createOpenAICompatibleProvider({
    apiKey: config.apiKey.trim(),
    baseURL: normalizeBaseUrl(config.baseUrl),
    fetch: config.languages?.length ? limitSpokenLanguages(config.languages) : undefined,
  })
}

function createAudioValidators() {
  return {
    validateConfig: [
      ({ t }: ProviderContext) => ({
        id: 'openai-audio:check-config',
        name: t('settings.pages.providers.catalog.edit.validators.openai-compatible.check-config.title'),
        validator: async (config: OpenAICompatibleAudioConfig) => {
          const errors: Array<{ error: unknown }> = []
          const apiKey = config.apiKey?.trim() ?? ''
          const baseUrl = config.baseUrl?.trim() ?? ''

          if (!apiKey)
            errors.push({ error: new Error('API Key is required') })
          if (!baseUrl)
            errors.push({ error: new Error('Base URL is required.') })

          if (baseUrl) {
            try {
              const url = new URL(baseUrl)
              if (!url.host)
                errors.push({ error: new Error('Base URL is not absolute. Try to include a scheme (http:// or https://).') })
              else if (!baseUrl.endsWith('/'))
                errors.push({ error: new Error('Base URL must end with a trailing slash (/).') })
            }
            catch {
              errors.push({ error: new Error('Base URL is not absolute. Try to include a scheme (http:// or https://).') })
            }
          }

          return {
            errors,
            reason: errors.map(item => (item.error as Error).message).join(', '),
            reasonKey: '',
            valid: errors.length === 0,
          }
        },
      }),
    ],
  }
}

export const providerOpenAICompatibleAudioSpeech = defineProvider<OpenAICompatibleAudioConfig, 'openai-compatible-audio-speech'>({
  id: 'openai-compatible-audio-speech',
  name: 'OpenAI Compatible',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.openai-compatible.title'),
  description: 'Connect to any API that follows the OpenAI specification.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.openai-compatible.description'),
  tasks: ['text-to-speech'],
  icon: 'i-lobe-icons:openai',
  createProviderConfig: ({ t }) => createAudioConfigSchema(t),
  createProvider: createAudioProvider,
  validationRequiredWhen: config => Boolean(config.apiKey?.trim() && config.baseUrl?.trim()),
  validators: createAudioValidators(),
  extraMethods: {
    voiceCatalogConfig: () => ({}),
    listVoices: async () => [],
    listModels: async (config) => {
      const apiKey = config.apiKey?.trim() ?? ''
      const baseUrl = normalizeBaseUrl(config.baseUrl)
      if (!apiKey || !baseUrl)
        return []

      const listedModels = await listModels(models({ apiKey, baseURL: baseUrl }))
      return listedModels
        .filter(model => model.id.toLowerCase().includes('tts'))
        .map(model => ({
          id: model.id,
          name: model.id,
          provider: 'openai-compatible-audio-speech',
          description: '',
          contextLength: 0,
          deprecated: false,
        }))
    },
  },
})

export const providerOpenAICompatibleAudioTranscription = defineProvider<OpenAICompatibleTranscriptionConfig, 'openai-compatible-audio-transcription'>({
  id: 'openai-compatible-audio-transcription',
  name: 'OpenAI Compatible',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.openai-compatible.title'),
  description: 'Connect to any API that follows the OpenAI specification.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.openai-compatible.description'),
  tasks: ['speech-to-text', 'automatic-speech-recognition', 'asr', 'stt'],
  icon: 'i-lobe-icons:openai',
  capabilities: {
    transcription: { protocol: 'http', generateOutput: true, streamOutput: false, streamInput: false },
  },
  createProviderConfig: ({ t }) => createAudioConfigSchema(t),
  createProvider: createTranscriptionProvider,
  validationRequiredWhen: config => Boolean(config.apiKey?.trim() && config.baseUrl?.trim()),
  validators: createAudioValidators(),
  // Transcription model names are not reliably available from /v1/models.
  extraMethods: { listModels: async () => [] },
})
