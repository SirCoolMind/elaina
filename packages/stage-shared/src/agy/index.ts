import { defineInvokeEventa } from '@moeru/eventa'

/** One message of a chat request, in the order of the conversation. */
export interface AgyMessage {
  role: 'user' | 'assistant' | 'tool'
  text: string
  /** The call that a tool message answers. */
  toolCallId?: string
  /** The pictures of a tool result, as data URLs. */
  images?: string[]
}

/** An app tool that the model can call. `parameters` is a JSON Schema. */
export interface AgyTool {
  name: string
  description: string
  parameters: unknown
}

/** A tool call of the model. `arguments` is JSON text. */
export interface AgyToolCall {
  id: string
  name: string
  arguments: string
}

export interface AgyAskInput {
  /** Identifies this request for {@link agyCancel}. */
  requestId: string
  /** The chat session. Without one, the request is a one-off: it resumes nothing and saves nothing. */
  sessionId?: string
  /** Omit to use the model that the CLI selects. */
  model?: string
  system: string
  messages: AgyMessage[]
  tools: AgyTool[]
}

/**
 * With `calls`, the CLI waits for tool results. The next request with these results continues the same turn.
 */
export interface AgyAskResult {
  text: string
  calls?: AgyToolCall[]
  model?: string
  /** The tokens of this turn. `inputTokens` has the cached ones too. */
  usage?: { inputTokens: number, cachedInputTokens: number, outputTokens: number }
}

export type AgyAskChunk = { delta: string } | { result: AgyAskResult } | { error: string }

export interface AgyModel {
  id: string
  name: string
}

/** The state of the local CLI. The account name stays in the main process. */
export interface AgyStatus {
  installed: boolean
  signedIn: boolean
  models: AgyModel[]
  /** Why the CLI or its model list is not available. */
  error?: string
}

export const agyGetStatus = defineInvokeEventa<AgyStatus>('eventa:invoke:electron:agy:get-status')
/** Opens a visible terminal window where the user signs in to the CLI. */
export const agyOpenLogin = defineInvokeEventa<void>('eventa:invoke:electron:agy:open-login')
/** Streams the words while the model writes them. The last chunk has the result or the error. */
export const agyAsk = defineInvokeEventa<AgyAskChunk, AgyAskInput>('eventa:invoke:electron:agy:ask')
export const agyCancel = defineInvokeEventa<void, { requestId: string }>('eventa:invoke:electron:agy:cancel')
/** Deletes the saved copies of chat sessions that the user deleted. */
export const agyForgetSessions = defineInvokeEventa<void, { sessionIds: string[] }>('eventa:invoke:electron:agy:forget-sessions')
