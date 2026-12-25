import { describe, expect, it } from 'vitest'

import { compatibleProtocols, generationProtocolOptions } from '../generation'
import { getGenerationProvider, isGenerationProvider } from '../types'
import { providerOpenAICompatible } from './cloud/openai-compatible'

describe('generation selection', () => {
  it('builds protocol options from the shared protocol registry in provider order', () => {
    expect(generationProtocolOptions(compatibleProtocols)).toEqual([
      { label: 'Chat Completions', value: 'chat-completions' },
      { label: 'Responses API', value: 'responses' },
    ])
  })

  it('keeps compatible endpoints on Chat unless the user selects Responses', async () => {
    for (const api of ['chat-completions', 'responses'] as const) {
      const provider = await providerOpenAICompatible.createProvider({ api, baseUrl: 'https://custom.test/v1' })
      if (!isGenerationProvider(provider))
        throw new Error('Expected generation')
      expect(provider.generation('custom')).toMatchObject({ protocol: api, config: { baseURL: 'https://custom.test/v1' } })
    }
  })
})

it('adapts existing SDK instances once without replacing their provider definitions', async () => {
  const definition = providerOpenAICompatible
  const instance = await definition.createProvider({ apiKey: 'test', baseUrl: 'https://custom.test/v1/' })
  const inference = getGenerationProvider(instance)
  expect(inference?.generation('model')).toMatchObject({ protocol: 'chat-completions', config: { model: 'model' } })
  if (!inference)
    throw new Error('Expected a chat inference provider')
  expect(getGenerationProvider(inference)).toBe(inference)
})
