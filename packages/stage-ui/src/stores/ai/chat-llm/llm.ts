import type { Conversation, StreamOptions } from '@proj-airi/core-agent'
import type { GenerationProvider } from '@proj-airi/provider-inference'
import type { ExecutableTool, Tool } from '@xsai/text'

import type { ModelUsage } from '../../../libs/usage'
import type { DescribeToolImage } from './tool-images'

import { streamFrom as coreStreamFrom, isContentArrayRelatedError, isToolRelatedError, modelKey } from '@proj-airi/core-agent'
import { models as createModelCatalog, listModels } from '@xsai/model'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import { recordModelUsage } from '../../../libs/usage'
import { resolveLlmTools } from './tool-resolver'

export type { StreamEvent, StreamOptions } from '@proj-airi/core-agent'
export { isContentArrayRelatedError, isToolRelatedError } from '@proj-airi/core-agent'

/** Core stream options plus the stage-ui reader of images in tool results. */
export interface LlmStreamOptions extends StreamOptions {
  /** Reads the images in tool results as text. See {@link resolveLlmTools}. */
  describeToolImage?: DescribeToolImage
  /** Wraps every tool of the request. See {@link resolveLlmTools}. */
  guardTool?: (tool: ExecutableTool) => ExecutableTool
  /**
   * The only tools of a task beside the chat, for example the icon search of a tool card. The request gets them in
   * place of the tools of the chat, and without the tools of the provider, so a task runs nothing else.
   */
  taskTools?: Tool[]
  /**
   * What the usage overview shows for the request.
   * @default a chat request with the provider of the stream options
   */
  usage?: Pick<ModelUsage, 'task' | 'provider'>
}

export const useLLM = defineStore('llm', () => {
  const toolsCompatibility = ref<Map<string, boolean>>(new Map())
  const contentArrayCompatibility = ref<Map<string, boolean>>(new Map())

  async function stream(model: string, chatProvider: GenerationProvider, context: Conversation, options?: LlmStreamOptions) {
    // Compatibility belongs to the model that received the failing request.
    let key = modelKey(model, chatProvider.generation(model))
    let toolExecutionStarted = false
    let hasOpenRequest = false
    const { tools: customTools, describeToolImage, guardTool, taskTools, usage: usageOwner, ...streamOptions } = options ?? {}
    const owner = { task: 'chat' as const, provider: streamOptions.providerId ?? 'unknown', ...usageOwner, model }
    const correlation = streamOptions.requestCorrelation
    const attribution = correlation?.conversationId
      ? {
          sessionId: correlation.conversationId,
          turnId: correlation.turnId,
        }
      : undefined
    const resolveTools = async () => taskTools ?? await resolveLlmTools({
      customTools,
      describeImage: describeToolImage,
      guardTool,
      attribution,
    })
    const builtinToolsResolver = resolveTools
    const resolveStep = streamOptions.resolveStep

    const runStream = () => coreStreamFrom({
      model,
      chatProvider,
      conversation: context,
      options: {
        ...streamOptions,
        ...(taskTools ? { providerTools: false } : {}),
        // Core uses only the tools of a resolved step, so each step carries the complete tool list.
        resolveStep: resolveStep
          ? async () => {
            const step = await resolveStep()
            const tools = await resolveTools()
            const request = step.chatProvider.generation(step.model)
            // SDK setup can fail before the request projection runs.
            key = modelKey(step.model, request)
            owner.provider = step.providerId
            owner.model = step.model
            return { ...step, chatProvider: { generation: () => request }, tools }
          }
          : undefined,
        prepareConversation: async (conversation, target) => {
          key = modelKey(target.model, target.request)
          hasOpenRequest = true
          return await streamOptions.prepareConversation?.(conversation, target) ?? conversation
        },
        onUsage: async (usage) => {
          hasOpenRequest = false
          // After a change of the model in a turn, the newest model gets the tokens of the turn.
          recordModelUsage({ ...owner, inputTokens: usage.inputTokens, cachedInputTokens: usage.cacheReadInputTokens, outputTokens: usage.outputTokens })
          await streamOptions.onUsage?.(usage)
        },
        onStreamEvent: async (event) => {
          if (event.type === 'tool-call')
            toolExecutionStarted = true
          await streamOptions.onStreamEvent?.(event)
        },
        toolsCompatibility: toolsCompatibility.value,
        contentArrayCompatibility: contentArrayCompatibility.value,
      },
      builtinToolsResolver,
    })

    try {
      await runStream()
    }
    catch (err) {
      // The provider still counts an answer that the user stopped, but its tokens never arrive here.
      if (hasOpenRequest && streamOptions.abortSignal?.aborted)
        recordModelUsage(owner)
      if (isToolRelatedError(err)) {
        console.warn(`[llm] Auto-disabling tools for "${key}" due to tool-related error`)
        toolsCompatibility.value.set(key, false)
      }
      // NOTICE:
      // Auto-degrade content-part arrays to plain strings on the next attempt
      // when the provider returned the Rust/serde-style "expected a string"
      // 400. We retry once inline so the user's failing turn recovers without
      // requiring them to resend; subsequent calls reuse the cached degrade.
      // See: https://github.com/moeru-ai/airi/issues/1500
      if (isContentArrayRelatedError(err) && contentArrayCompatibility.value.get(key) !== false) {
        console.warn(`[llm] Auto-disabling content-part arrays for "${key}" and retrying once`)
        contentArrayCompatibility.value.set(key, false)
        // A completed tool can have external effects. A full retry must not repeat it.
        if (toolExecutionStarted)
          throw err
        await runStream()
        return
      }
      throw err
    }
  }

  async function models(apiUrl: string, apiKey: string) {
    if (apiUrl === '')
      return []

    try {
      return await listModels(createModelCatalog({
        baseURL: (apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`) as `${string}/`,
        apiKey,
      }))
    }
    catch (err) {
      if (String(err).includes(`Failed to construct 'URL': Invalid URL`))
        return []
      throw err
    }
  }

  return {
    models,
    stream,
  }
})
