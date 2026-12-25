import type { ProviderDefinition, ProviderTranslator, ProviderValidationResult } from '../../../types'
import type { ElevenLabsVoiceSettings } from './speech'

import { errorMessageFrom } from '@moeru/std'
import { z } from 'zod'

import { defineProvider } from '../../registry'
import { ELEVENLABS_BASE_URL, ElevenLabsError, requestElevenLabs } from './client'
import { ELEVENLABS_SPEECH_ID, elevenLabsSpeech, listElevenLabsSpeechModels, listElevenLabsVoices } from './speech'
import { ELEVENLABS_TRANSCRIPTION_ID, elevenLabsTranscription, elevenLabsTranscriptionModels } from './transcription'

const KEY_CHECK_TIMEOUT_MS = 10_000

const connectionSchema = z.object({
  apiKey: z.string(),
  baseUrl: z.string().default(ELEVENLABS_BASE_URL),
})

const speechSchema = connectionSchema.extend({
  voiceSettings: z.object({
    similarityBoost: z.number().default(0.75),
    speed: z.number().default(1),
    stability: z.number().default(0.5),
    style: z.number().default(0),
    useSpeakerBoost: z.boolean().default(true),
  }).default({ similarityBoost: 0.75, speed: 1, stability: 0.5, style: 0, useSpeakerBoost: true }),
})

type ConnectionConfig = z.input<typeof connectionSchema>
type SpeechConfig = z.input<typeof speechSchema>

function connectionFields(t: ProviderTranslator) {
  return {
    apiKey: connectionSchema.shape.apiKey.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.api-key.placeholder'),
      type: 'password',
    }),
    baseUrl: connectionSchema.shape.baseUrl.meta({
      labelLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.label'),
      descriptionLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.description'),
      placeholderLocalized: t('settings.pages.providers.catalog.edit.config.common.fields.field.base-url.placeholder'),
    }),
  }
}

const valid: ProviderValidationResult = { errors: [], reason: '', reasonKey: '', valid: true }

function invalid(error: unknown): ProviderValidationResult {
  return { errors: [{ error }], reason: errorMessageFrom(error) ?? 'ElevenLabs did not answer.', reasonKey: '', valid: false }
}

function connectionValidators<TConfig extends ConnectionConfig>(id: string): ProviderDefinition<TConfig>['validators'] {
  return {
    validateConfig: [
      ({ t }) => ({
        id: `${id}:check-config`,
        name: t('settings.pages.providers.catalog.edit.validators.openai-compatible.check-config.title'),
        validator: async (config) => {
          if (!config.apiKey?.trim())
            return invalid(new Error('API Key is required'))
          const baseUrl = config.baseUrl?.trim()
          if (baseUrl && (!URL.canParse(baseUrl) || !/^https?:$/.test(new URL(baseUrl).protocol)))
            return invalid(new Error('Base URL is not absolute. Try to include a scheme (http:// or https://).'))
          return valid
        },
      }),
    ],
    validateProvider: [
      ({ t }) => ({
        id: `${id}:check-key`,
        name: t('settings.pages.providers.catalog.edit.validators.openai-compatible.check-connectivity.title'),
        validator: async (config) => {
          try {
            // This request reads a list, so the check costs no credits.
            await requestElevenLabs(config, 'v1/models', { signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS) })
            return valid
          }
          catch (error) {
            // A key can allow only speech or only transcription. ElevenLabs accepts such a key, so it is good.
            return error instanceof ElevenLabsError && error.isPermissionError ? valid : invalid(error)
          }
        },
      }),
    ],
  }
}

/** ElevenLabs text to speech. Requests go straight to ElevenLabs with the key of the user. */
export const providerElevenLabsSpeech = defineProvider<SpeechConfig, typeof ELEVENLABS_SPEECH_ID>({
  id: ELEVENLABS_SPEECH_ID,
  name: 'ElevenLabs',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.elevenlabs.title'),
  description: 'elevenlabs.io',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.elevenlabs.description'),
  tasks: ['text-to-speech'],
  icon: 'i-simple-icons:elevenlabs',
  createProviderConfig: ({ t }) => speechSchema.extend(connectionFields(t)),
  createProvider: config => ({
    speech: (model: string, options?: Record<string, unknown>) => elevenLabsSpeech(
      config,
      model,
      { ...config.voiceSettings, ...options?.voiceSettings as ElevenLabsVoiceSettings | undefined },
    ),
  }),
  validationRequiredWhen: config => Boolean(config.apiKey?.trim()),
  validators: connectionValidators(ELEVENLABS_SPEECH_ID),
  extraMethods: {
    listModels: config => listElevenLabsSpeechModels(config),
    voiceCatalogConfig: ({ apiKey, baseUrl }) => ({ apiKey, baseUrl }),
    listVoices: (config, _provider, _model, signal) => listElevenLabsVoices(config, signal),
  },
})

/** ElevenLabs speech to text. Requests go straight to ElevenLabs with the key of the user. */
export const providerElevenLabsTranscription = defineProvider<ConnectionConfig, typeof ELEVENLABS_TRANSCRIPTION_ID>({
  id: ELEVENLABS_TRANSCRIPTION_ID,
  name: 'ElevenLabs',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.elevenlabs.title'),
  description: 'elevenlabs.io',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.elevenlabs.description'),
  tasks: ['speech-to-text', 'automatic-speech-recognition', 'asr', 'stt'],
  icon: 'i-simple-icons:elevenlabs',
  capabilities: {
    transcription: { protocol: 'http', generateOutput: true, streamOutput: false, streamInput: false },
  },
  createProviderConfig: ({ t }) => connectionSchema.extend(connectionFields(t)),
  createProvider: config => ({
    transcription: (model: string) => elevenLabsTranscription(config, model),
  }),
  validationRequiredWhen: config => Boolean(config.apiKey?.trim()),
  validators: connectionValidators(ELEVENLABS_TRANSCRIPTION_ID),
  extraMethods: { listModels: async () => elevenLabsTranscriptionModels },
})
