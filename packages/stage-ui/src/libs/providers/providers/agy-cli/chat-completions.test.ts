import type { WireRequest } from './chat-completions'

import { describe, expect, it } from 'vitest'

import { splitReply, toAgyRequest, toChatCompletionsResponse } from './chat-completions'

const request: WireRequest = {
  model: 'default',
  stream: true,
  messages: [
    { role: 'system', content: 'You are AIRI.' },
    { role: 'user', content: [{ type: 'text', text: 'My cat is Mochi.' }, { type: 'image_url' }] },
    { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'save', arguments: '{ "fact": "cat" }' } }] },
    { role: 'tool', content: 'Saved.' },
  ],
  tools: [{ function: { name: 'save', description: 'Save a fact.', parameters: { type: 'object' } } }],
}

describe('agy chat completions', () => {
  it('translates messages, tool calls, and tools', () => {
    expect(toAgyRequest(request)).toEqual({
      system: 'You are AIRI.',
      messages: [
        { role: 'user', text: 'My cat is Mochi.\n[image not shown]' },
        { role: 'assistant', text: '<tool_call>{"name":"save","arguments":{"fact":"cat"}}</tool_call>' },
        { role: 'tool', text: 'Saved.' },
      ],
      tools: [{ name: 'save', description: 'Save a fact.', parameters: { type: 'object' } }],
    })
  })

  it('separates calls from words and drops calls of unknown tools', () => {
    const reply = 'Got it!\n<tool_call>{"name":"save","arguments":{"fact":"cat"}}</tool_call>\n<tool_call>{"name":"shell","arguments":{}}</tool_call>'
    expect(splitReply(reply, new Set(['save']))).toEqual({ text: 'Got it!', calls: [{ name: 'save', arguments: '{"fact":"cat"}' }] })
  })

  it('never shows a call that the model did not close or wrote wrong', () => {
    expect(splitReply('Hi <tool_call>{"name":', new Set(['save']))).toEqual({ text: 'Hi', calls: [] })
  })

  it('streams words, then calls, then the finish reason', async () => {
    const response = toChatCompletionsResponse(request, { text: 'Ok <tool_call>{"name":"save","arguments":{}}</tool_call>' })
    const events = (await response.text()).trim().split('\n\n').map(line => line.replace('data: ', ''))
    expect(events.at(-1)).toBe('[DONE]')
    const chunks = events.slice(0, -1).map(event => JSON.parse(event))
    expect(chunks[0].choices[0].delta.content).toBe('Ok')
    expect(chunks[1].choices[0].delta.tool_calls[0].function.name).toBe('save')
    expect(chunks[2].choices[0].finish_reason).toBe('tool_calls')
  })

  it('answers a request without a stream with one JSON body', async () => {
    const body = await toChatCompletionsResponse({ ...request, stream: false }, { text: 'Hello' }).json()
    expect(body.choices[0].message.content).toBe('Hello')
  })
})
