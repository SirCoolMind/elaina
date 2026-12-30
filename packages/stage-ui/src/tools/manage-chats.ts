import type { ExecutableTool, JSONSchema7 } from '@xsai/text'

import { tool } from '@xsai/text'
import { description, nullable, picklist, pipe, strictObject, string } from 'valibot'
import { toJsonSchema } from 'xsschema'

export const MANAGE_CHATS_TOOL_NAME = 'manage_chats'

const TITLE_LENGTH = 80

/** What happens to the chats after the reply of one turn. */
export interface ChatPlan {
  /** The title of a new chat. An empty string gives the chat its automatic title. */
  create?: string
  archive?: boolean
}

/**
 * Creates the tool that opens a new chat and archives the current one.
 *
 * The tool only writes the plan. The caller runs it after the turn, because the reply still belongs to the current chat.
 * The action is named `delete`, because the model refused that word when the action had the name `archive`.
 * The tool has no permanent deletion. Only the user deletes chats, in the archive.
 */
export async function createManageChatsTool(plan: ChatPlan): Promise<ExecutableTool> {
  return tool({
    name: MANAGE_CHATS_TOOL_NAME,
    description: [
      'Opens a new chat, or removes the current chat from the chat list. Use it only when the user asks for that.',
      'You can delete the current chat with the action delete. Call it at once for delete, remove, close, or archive, without a question, because the user can restore the chat.',
      'Then say that you moved the chat to the archive. The user can delete it forever there: the chat list, then Archived.',
      'The change happens after your reply, so reply first in one short sentence.',
      'For both, call the tool two times in the same turn.',
    ].join(' '),
    inputSchema: await toJsonSchema(strictObject({
      action: pipe(picklist(['new', 'delete']), description('new: opens an empty chat and shows it. delete: takes the current chat out of the list, keeps it in the archive, and shows the latest other one.')),
      title: pipe(nullable(string()), description('Only for new: a short title when the user names a topic. Otherwise null.')),
    })) as JSONSchema7,
    strict: true,
    execute: async (rawInput) => {
      const { action, title } = rawInput as { action: 'new' | 'delete', title?: string | null }
      if (action === 'new') {
        plan.create = (title ?? '').trim().slice(0, TITLE_LENGTH)
        return 'After this reply, the app opens the new chat and shows it.'
      }
      plan.archive = true
      return 'After this reply, the app archives this chat. The user can restore it from the archive of the chat list.'
    },
  })
}
