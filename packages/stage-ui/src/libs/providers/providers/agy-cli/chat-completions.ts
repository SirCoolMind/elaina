import type { AgyAskChunk, AgyAskInput, AgyAskResult, AgyMessage, AgyTool } from '@proj-airi/stage-shared/agy'

interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string, arguments: string }
}

interface WireMessage {
  role: string
  content?: string | null | Array<{ type: string, text?: string, image_url?: { url: string } }>
  tool_call_id?: string
  tool_calls?: WireToolCall[]
}

/** The fields of a Chat Completions request that the CLI can use. */
export interface WireRequest {
  model: string
  messages: WireMessage[]
  stream?: boolean
  tools?: Array<{ function: { name: string, description?: string, parameters?: unknown } }>
}

/**
 * Tools that stay out of a CLI turn. Each call takes the CLI some seconds, and these tools draw, need long arguments, or
 * run in the background, so the answer of the character would come much later.
 */
const SLOW_TOOLS = new Set(['builtIn_drawCard', 'builtIn_searchIcons', 'builtIn_proposeRecipe', 'builtIn_readRecipe', 'builtIn_emitSparkCommand'])
/** Arguments that only decorate the call in the chat. */
const DECORATIONS = new Set(['call_summary', 'call_icon'])

function withoutDecorations(parameters: unknown): unknown {
  const { properties, required, ...rest } = parameters as { properties?: Record<string, unknown>, required?: string[] }
  return {
    ...rest,
    properties: Object.fromEntries(Object.entries(properties ?? {}).filter(([name]) => !DECORATIONS.has(name))),
    required: (required ?? []).filter(name => !DECORATIONS.has(name)),
  }
}

function textOf(content: WireMessage['content']): string {
  if (typeof content === 'string')
    return content
  return (content ?? []).map(part => part.type === 'text' ? part.text ?? '' : `[${part.type.replace('_url', '')} not shown]`).join('\n')
}

/**
 * The first words of the user message in which `@xsai/text-chat` sends the images of the tool results before it.
 * Chat Completions has no images in a tool message.
 */
const TOOL_IMAGES_LABEL = 'Attached image(s) from tool result:'

function imagesOf(content: WireMessage['content']): string[] {
  return Array.isArray(content) ? content.flatMap(part => part.image_url?.url.startsWith('data:') ? [part.image_url.url] : []) : []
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
      // The CLI runs its own tool calls. This text matters only when a new CLI conversation receives the old messages.
      const calls = (message.tool_calls ?? []).map(call => `(You used the tool ${call.function.name} with ${call.function.arguments}.)`)
      messages.push({ role: 'assistant', text: [text, ...calls].filter(Boolean).join('\n') })
    }
    else if (message.role === 'tool') {
      messages.push({ role: 'tool', text, toolCallId: message.tool_call_id })
    }
    else if (Array.isArray(message.content) && message.content[0]?.text === TOOL_IMAGES_LABEL && messages.at(-1)?.role === 'tool') {
      messages.at(-1)!.images = imagesOf(message.content)
      // The user can write a message while the tool runs. It is in the same wire message.
      const added = message.content.slice(1).filter(part => part.type === 'text')
      if (added.length)
        messages.push({ role: 'user', text: textOf(added) })
    }
    else {
      messages.push({ role: 'user', text })
    }
  }
  const tools = (request.tools ?? []).filter(tool => !SLOW_TOOLS.has(tool.function.name)).map((tool): AgyTool => ({
    name: tool.function.name,
    description: tool.function.description ?? '',
    parameters: withoutDecorations(tool.function.parameters ?? {}),
  }))
  return { system: system.join('\n\n'), messages, tools }
}

/**
 * Builds the Chat Completions response of a CLI reply: server-sent events for a stream, else one JSON body.
 * It resolves with the first chunk, so an error before the first word rejects and does not start a stream.
 */
export async function toChatCompletionsResponse(request: WireRequest, chunks: AsyncIterable<AgyAskChunk>): Promise<Response> {
  const base = { id: `agy-${crypto.randomUUID()}`, created: Math.floor(Date.now() / 1000), model: request.model }
  const iterator = readChunks(chunks)
  if (!request.stream) {
    for await (const chunk of iterator) {
      if ('delta' in chunk)
        continue
      const toolCalls = toWireCalls(chunk.result)
      return Response.json({
        ...base,
        model: chunk.result.model ?? base.model,
        object: 'chat.completion',
        choices: [{ index: 0, finish_reason: toolCalls.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: chunk.result.text, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }],
        usage: toWireUsage(chunk.result),
      })
    }
    throw new Error('The agy CLI returned no reply.')
  }

  const encoder = new TextEncoder()
  const first = await iterator.next()
  async function* events() {
    const event = (value: object) => `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...value })}\n\n`
    const choice = (delta: object, reason: string | null = null) => event({ choices: [{ index: 0, delta, finish_reason: reason }] })
    let streamed = false
    for (let step = first; !step.done; step = await iterator.next()) {
      if ('delta' in step.value) {
        yield choice(streamed ? { content: step.value.delta } : { role: 'assistant', content: step.value.delta })
        streamed = true
        continue
      }
      const { result } = step.value
      const toolCalls = toWireCalls(result)
      const usage = toWireUsage(result)
      if (!streamed)
        yield choice({ role: 'assistant', content: result.text })
      for (const call of toolCalls)
        yield choice({ tool_calls: [call] })
      yield choice({}, toolCalls.length ? 'tool_calls' : 'stop')
      if (usage)
        yield event({ choices: [], usage })
    }
    yield 'data: [DONE]\n\n'
  }
  const source = events()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await source.next()
      if (done)
        controller.close()
      else
        controller.enqueue(encoder.encode(value))
    },
    async cancel() {
      await source.return(undefined)
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

async function* readChunks(chunks: AsyncIterable<AgyAskChunk>) {
  for await (const chunk of chunks) {
    if ('error' in chunk)
      throw new Error(chunk.error)
    yield chunk
  }
}

function toWireCalls(result: AgyAskResult) {
  return (result.calls ?? []).map((call, index) => ({
    index,
    id: call.id,
    type: 'function' as const,
    function: { name: call.name, arguments: call.arguments },
  }))
}

function toWireUsage({ usage }: AgyAskResult) {
  return usage && {
    prompt_tokens: usage.inputTokens,
    prompt_tokens_details: { cached_tokens: usage.cachedInputTokens },
    completion_tokens: usage.outputTokens,
    total_tokens: usage.inputTokens + usage.outputTokens,
  }
}
