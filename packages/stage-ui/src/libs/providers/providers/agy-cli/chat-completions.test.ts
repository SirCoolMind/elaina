import type { AgyAskChunk } from '@proj-airi/stage-shared/agy'

import type { WireRequest } from './chat-completions'

import { describe, expect, it } from 'vitest'

import { toAgyRequest, toChatCompletionsResponse } from './chat-completions'

const request: WireRequest = {
  model: 'default',
  stream: true,
  messages: [
    { role: 'system', content: 'You are AIRI.' },
    { role: 'user', content: [{ type: 'text', text: 'My cat is Mochi.' }, { type: 'image_url' }] },
    { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'save', arguments: '{ "fact": "cat" }' } }] },
    { role: 'tool', tool_call_id: '1', content: 'Saved.' },
    { role: 'user', content: [{ type: 'text', text: 'Attached image(s) from tool result:' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] },
  ],
  tools: [{ function: { name: 'save', description: 'Save a fact.', parameters: { type: 'object', properties: { call_summary: { type: 'string' }, fact: { type: 'string' } }, required: ['call_summary', 'fact'] } } }, { function: { name: 'builtIn_drawCard' } }],
}

async function* stream(...chunks: AgyAskChunk[]) {
  yield* chunks
}

describe('agy chat completions', () => {
  it('sends a reply that came without a stream, and rejects an early error', async () => {
    expect(await (await toChatCompletionsResponse(request, stream({ result: { text: 'Hello' } }))).text()).toContain('"content":"Hello"')
    await expect(toChatCompletionsResponse(request, stream({ error: 'quota reached' }))).rejects.toThrow('quota reached')
  })

  it('translates messages, tool calls, and tools', () => {
    expect(toAgyRequest(request)).toEqual({
      system: 'You are AIRI.',
      messages: [
        { role: 'user', text: 'My cat is Mochi.\n[image not shown]' },
        { role: 'assistant', text: '(You used the tool save with { "fact": "cat" }.)' },
        { role: 'tool', text: 'Saved.', toolCallId: '1', images: ['data:image/png;base64,QUJD'] },
      ],
      tools: [{ name: 'save', description: 'Save a fact.', parameters: { type: 'object', properties: { fact: { type: 'string' } }, required: ['fact'] } }],
    })
  })

  it('streams words, then calls, then the finish reason', async () => {
    const response = await toChatCompletionsResponse(request, stream({ delta: 'O' }, { delta: 'k' }, { result: { text: 'Ok', calls: [{ id: 'agy_1', name: 'save', arguments: '{}' }] } }))
    const events = (await response.text()).trim().split('\n\n').map(line => line.replace('data: ', ''))
    expect(events.at(-1)).toBe('[DONE]')
    const chunks = events.slice(0, -1).map(event => JSON.parse(event))
    expect(chunks.slice(0, 2).map(chunk => chunk.choices[0].delta.content)).toEqual(['O', 'k'])
    expect(chunks[2].choices[0].delta.tool_calls[0].function.name).toBe('save')
    expect(chunks[3].choices[0].finish_reason).toBe('tool_calls')
  })

  it('answers a request without a stream with one JSON body', async () => {
    const body = await (await toChatCompletionsResponse({ ...request, stream: false }, stream({ delta: 'Hello' }, { result: { text: 'Hello' } }))).json()
    expect(body.choices[0].message.content).toBe('Hello')
  })
})
