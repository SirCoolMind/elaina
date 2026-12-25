import type { ProviderModelCatalog } from '../../types'
import type { WireRequest } from './chat-completions'

import { errorMessageFrom } from '@moeru/std'
import { createOpenAICompatibleProvider } from '@proj-airi/provider-inference'
import { z } from 'zod'

import { AIRI_CHAT_SESSION_ID_HEADER } from '../../../product-signals/headers'
import { defineProvider } from '../registry'
import { toAgyRequest, toChatCompletionsResponse } from './chat-completions'
import { getAgyClient, isAgyHost } from './client'
import { AGY_DEFAULT_MODEL, AGY_PROVIDER_ID } from './constants'

export { AGY_DEFAULT_MODEL, AGY_PROVIDER_ID } from './constants'

const configSchema = z.object({})

/** Serves the Chat Completions protocol from the CLI in the main process. No request leaves through the network here. */
async function fetchFromAgy(request: Request): Promise<Response> {
  const body = await request.json() as WireRequest
  const client = getAgyClient()
  const requestId = crypto.randomUUID()
  const cancel = () => void client.cancel({ requestId }).catch(() => {})
  request.signal.throwIfAborted()
  request.signal.addEventListener('abort', cancel, { once: true })
  try {
    const chunks = client.ask({
      ...toAgyRequest(body),
      requestId,
      sessionId: request.headers.get(AIRI_CHAT_SESSION_ID_HEADER) ?? undefined,
      model: body.model === AGY_DEFAULT_MODEL ? undefined : body.model,
    })
    // The signal still cancels the CLI while the body streams. After the end, a cancel finds no request.
    const response = await toChatCompletionsResponse(body, chunks)
    request.signal.throwIfAborted()
    return response
  }
  catch (error) {
    request.signal.removeEventListener('abort', cancel)
    request.signal.throwIfAborted()
    // The CLI already ran, so a status that asks for a retry would only run it again.
    return Response.json({ error: { message: errorMessageFrom(error) ?? 'The agy CLI failed.' } }, { status: 400 })
  }
}

async function listModelCatalog(): Promise<ProviderModelCatalog> {
  const status = await getAgyClient().getStatus()
  if (status.error)
    throw new Error(status.error)
  return {
    models: [{ id: AGY_DEFAULT_MODEL, name: 'Default' }, ...status.models].map(model => ({
      ...model,
      provider: AGY_PROVIDER_ID,
      // The CLI accepts the pictures of tool results, for example of the screen.
      inputModalities: ['text', 'image'],
    })),
    defaultModel: AGY_DEFAULT_MODEL,
  }
}

export const providerAgyCli = defineProvider<z.input<typeof configSchema>, typeof AGY_PROVIDER_ID>({
  id: AGY_PROVIDER_ID,
  order: 0,
  name: 'Google Antigravity CLI',
  nameLocalize: ({ t }) => t('settings.pages.providers.provider.agy-cli.title'),
  description: 'Chat through the official agy CLI that is signed in on this computer.',
  descriptionLocalize: ({ t }) => t('settings.pages.providers.provider.agy-cli.description'),
  tasks: ['chat'],
  icon: 'i-lobe-icons:antigravity',
  requiresCredentials: false,
  isAvailableBy: isAgyHost,
  createProviderConfig: () => configSchema,
  createProvider: () => createOpenAICompatibleProvider({
    // The host never receives a request. `fetchFromAgy` answers all of them.
    baseURL: 'http://agy.localhost/v1/',
    fetch: fetchFromAgy,
  }),
  validationRequiredWhen: () => true,
  validators: {
    validateConfig: [
      ({ t }) => ({
        id: 'agy-cli:check-status',
        name: t('settings.pages.providers.provider.agy-cli.validator'),
        validator: async () => {
          let reason = ''
          try {
            const status = await getAgyClient().getStatus()
            if (!status.installed)
              reason = t('settings.pages.providers.provider.agy-cli.not-installed')
            else if (!status.signedIn)
              reason = status.error ?? t('settings.pages.providers.provider.agy-cli.sign-in-needed')
          }
          catch (error) {
            reason = errorMessageFrom(error) ?? 'Unknown error.'
          }
          return { errors: reason ? [{ error: new Error(reason) }] : [], reason, reasonKey: '', valid: !reason }
        },
      }),
    ],
  },
  extraMethods: { listModelCatalog },
})
