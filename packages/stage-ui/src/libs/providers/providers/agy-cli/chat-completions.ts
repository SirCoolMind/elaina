import type { AgyAskInput, AgyAskResult, AgyMessage, AgyTool } from '@proj-airi/stage-shared/agy'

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

/** Builds the Chat Completions response of a CLI reply: server-sent events for a stream, else one JSON body. */
export function toChatCompletionsResponse(request: WireRequest, result: AgyAskResult): Response {
  const { text, calls = [] } = result
  const toolCalls = calls.map((call, index) => ({
    index,
    id: call.id,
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
