import type { ExecutableTool, JSONSchema7 } from '@xsai/text'

import type { SubChats } from '../stores/chat/sub-chats'

import { errorMessageFrom } from '@moeru/std'
import { tool } from '@xsai/text'
import { array, description, looseObject, maxLength, minLength, nullable, picklist, pipe, safeParse, strictObject, string } from 'valibot'
import { toJsonSchema } from 'xsschema'

export const START_SUB_CHATS_TOOL_NAME = 'start_sub_chats'
export const MANAGE_SUB_CHATS_TOOL_NAME = 'manage_sub_chats'

const MAX_STARTS = 8

const startParameters = strictObject({
  chats: pipe(
    array(strictObject({
      title: pipe(string(), description('A short name that the user sees in the chat list, in the language of the user.')),
      brief: pipe(string(), description('The full task. The sub-chat sees only this text, and nothing of this chat. Give the goal, every fact that it needs, which tool or website to use, what the report must contain, and the language of the report.')),
    })),
    minLength(1),
    maxLength(MAX_STARTS),
    description('One entry for each sub-chat.'),
  ),
})

// Some providers show the model only the names of the top arguments, so the description repeats the fields of an entry,
// and a wrong entry gets an answer that the model can repair.
const START_SHAPE = 'Each entry of chats is {"title": "...", "brief": "..."}, with exactly these two names.'
const startInput = looseObject({ chats: pipe(array(looseObject({ title: string(), brief: string() })), minLength(1)) })

const manageParameters = strictObject({
  action: pipe(picklist(['list', 'read', 'message', 'stop']), description('list: the state and the current step of each sub-chat. read: the last report of one. message: gives one more instructions, also after it ended or was interrupted, and it continues. stop: ends one.')),
  chat: pipe(nullable(string()), description('The id or the exact title of the sub-chat. Null for list.')),
  text: pipe(nullable(string()), description('Only for message: the words for the sub-chat. Otherwise null.')),
})

/**
 * Creates the tools that split the work of a chat into sub-chats and steer them.
 *
 * Only a turn that answers the owner starts, steers, or stops sub-chats. A turn that reads a report only looks at them,
 * so text from a web page in a report cannot start more work.
 */
export async function createSubChatTools(subChats: SubChats, parentSessionId: string, ownerTurn: boolean): Promise<ExecutableTool[]> {
  const manage = tool({
    name: MANAGE_SUB_CHATS_TOOL_NAME,
    description: 'Lists, reads, steers, or stops the sub-chats of this chat. Use it when the user asks how the work goes, wants a change, or wants to stop it.',
    inputSchema: await toJsonSchema(manageParameters) as JSONSchema7,
    strict: true,
    execute: async (rawInput) => {
      const { action, chat, text } = rawInput as { action: 'list' | 'read' | 'message' | 'stop', chat?: string | null, text?: string | null }
      try {
        if (action === 'list')
          return JSON.stringify(subChats.describe(parentSessionId))
        if (action !== 'read' && !ownerTurn)
          return 'Only a message of the user can change a sub-chat. Tell the user what you suggest.'
        const sessionId = subChats.find(parentSessionId, chat ?? '')
        if (action === 'read')
          return await subChats.read(sessionId)
        if (action === 'stop') {
          await subChats.stop(sessionId)
          return 'The sub-chat is stopped.'
        }
        if (!text?.trim())
          return 'Give the text for the sub-chat.'
        return await subChats.message(sessionId, text.trim())
      }
      catch (error) {
        return errorMessageFrom(error) ?? 'The action failed.'
      }
    },
  })
  if (!ownerTurn)
    return [manage]

  const start = tool({
    name: START_SUB_CHATS_TOOL_NAME,
    description: [
      'Starts sub-chats: separate chats where you work on parts of a task at the same time, while the user keeps talking with you here.',
      START_SHAPE,
      'Use it for research, web pages, files, and checks of the laptop. Do not use it for coding.',
      'When the user asks for sub-chats, separate chats or conversations, or parallel work, call it at once.',
      'When it is your own idea, first tell the user the short plan and wait for a yes.',
      'Do not use it for one quick question.',
      'Then say in one short sentence what you started, and end your reply. Do not do the same work here, and do not wait.',
      'You get one notice with all results when every sub-chat ended.',
    ].join(' '),
    inputSchema: await toJsonSchema(startParameters) as JSONSchema7,
    strict: true,
    execute: async (rawInput) => {
      const input = safeParse(startInput, rawInput)
      if (!input.success)
        return `Nothing started. ${START_SHAPE} Call the tool again.`
      try {
        return JSON.stringify(await subChats.start(parentSessionId, input.output.chats.slice(0, MAX_STARTS)))
      }
      catch (error) {
        return errorMessageFrom(error) ?? 'The sub-chats did not start.'
      }
    },
  })
  return [start, manage]
}
