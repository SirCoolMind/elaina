import type { AgyAskInput, AgyAskResult, AgyMessage, AgyTool } from '@proj-airi/stage-shared/agy'

interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string, arguments: string }
}

interface WireMessage {
  role: string
  content?: string | null | Array<{ type: string, text?: string }>
  tool_calls?: WireToolCall[]
}

/** The fields of a Chat Completions request that the CLI can use. */
export interface WireRequest {
  model: string
  messages: WireMessage[]
  stream?: boolean
  tools?: Array<{ function: { name: string, description?: string, parameters?: unknown } }>
}

function textOf(content: WireMessage['content']): string {
  if (typeof content === 'string')
    return content
  return (content ?? []).map(part => part.type === 'text' ? part.text ?? '' : `[${part.type.replace('_url', '')} not shown]`).join('\n')
}

function parsedArguments(value: string): unknown {
  try {
    return JSON.parse(value)
  }
  catch {
    return {}
  }
}

/** The text form of a call. The CLI has no field for the tools of this app, so calls travel in the reply text. */
function formatToolCall(name: string, args: unknown): string {
  return `<tool_call>${JSON.stringify({ name, arguments: args })}</tool_call>`
}

/** Translates a Chat Completions request to a request for the CLI. */
export function toAgyRequest(request: WireRequest): Pick<AgyAskInput, 'system' | 'messages' | 'tools'> {
  const system: string[] = []
  const messages: AgyMessage[] = []
  for (const message of request.messages) {
    const text = textOf(message.content)
    if (message.role === 'system' || message.role === 'developer') {
      system.push(text)
    }
    else if (message.role === 'assistant') {
      const calls = (message.tool_calls ?? []).map(call => formatToolCall(call.function.name, parsedArguments(call.function.arguments)))
      messages.push({ role: 'assistant', text: [text, ...calls].filter(Boolean).join('\n') })
    }
    else {
      messages.push({ role: message.role === 'tool' ? 'tool' : 'user', text })
    }
  }
  const tools = (request.tools ?? []).map((tool): AgyTool => ({
    name: tool.function.name,
    description: tool.function.description ?? '',
    parameters: tool.function.parameters ?? {},
  }))
  return { system: system.join('\n\n'), messages, tools }
}

/**
 * Separates the calls from the words of a reply. A block that is not a call of a known tool is dropped, because the
 * character must not say it.
 */
export function splitReply(reply: string, toolNames: ReadonlySet<string>): { text: string, calls: Array<{ name: string, arguments: string }> } {
  const calls: Array<{ name: string, arguments: string }> = []
  const text = reply.replaceAll(/<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/g, (_, body: string) => {
    const call = parsedArguments(body.trim()) as { name?: unknown, arguments?: unknown } | null
    if (typeof call?.name === 'string' && toolNames.has(call.name))
      calls.push({ name: call.name, arguments: JSON.stringify(call.arguments ?? {}) })
    return ''
  })
  return { text: text.trim(), calls }
}

/** Builds the Chat Completions response of a CLI reply: server-sent events for a stream, else one JSON body. */
export function toChatCompletionsResponse(request: WireRequest, result: AgyAskResult): Response {
  const { text, calls } = splitReply(result.text, new Set(request.tools?.map(tool => tool.function.name)))
  if (!text && calls.length === 0)
    throw new Error('The agy CLI returned no text and no usable tool call.')

  const toolCalls = calls.map((call, index) => ({
    index,
    id: `agy_${crypto.randomUUID()}`,
    type: 'function' as const,
    function: { name: call.name, arguments: call.arguments },
  }))
  const id = `agy-${crypto.randomUUID()}`
  const base = { id, created: Math.floor(Date.now() / 1000), model: result.model ?? request.model }
  const finishReason = toolCalls.length ? 'tool_calls' : 'stop'
  const usage = result.usage && {
    prompt_tokens: result.usage.inputTokens,
    completion_tokens: result.usage.outputTokens,
    total_tokens: result.usage.inputTokens + result.usage.outputTokens,
  }

  if (!request.stream) {
    return Response.json({
      ...base,
      object: 'chat.completion',
      choices: [{ index: 0, finish_reason: finishReason, message: { role: 'assistant', content: text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }],
      usage,
    })
  }

  const chunk = (delta: object, reason: string | null = null) => ({
    ...base,
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: reason }],
  })
  const chunks = [
    chunk({ role: 'assistant', content: text }),
    ...toolCalls.map(call => chunk({ tool_calls: [call] })),
    chunk({}, finishReason),
    ...(usage ? [{ ...base, object: 'chat.completion.chunk', choices: [], usage }] : []),
  ]
  const body = `${chunks.map(entry => `data: ${JSON.stringify(entry)}\n\n`).join('')}data: [DONE]\n\n`
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}
