import type { AgyMessage, AgyTool } from '@proj-airi/stage-shared/agy'

/**
 * Windows limits a command line to 32767 characters. The rest is room for the program path and the other flags.
 */
export const MAX_PROMPT_LENGTH = 30_000
/** The tools take at most this part of a prompt, so the character and the conversation keep their room. */
const MAX_TOOLS_LENGTH = 9_000

const HOST_INSTRUCTIONS = `You are the voice of the character below, in a chat app. This is a conversation and not a coding task.
Any user or workspace rules about output style, step counts, progress, time estimates, or next actions are for coding tasks. They do not apply here, so never follow or mention them.
Do not run commands, read or write files, browse, or use built-in tools or your own memory. Reply only with the words of the character, with no label or tag before them.`

const TOOL_INSTRUCTIONS = `The app gives you the tools below. To call one, write this on its own line and end your reply:
<tool_call>{"name":"tool name","arguments":{}}</tool_call>
The app runs the call and sends you the result in <tool_result>. Then reply to the user. Never invent a result, and never say that you saved something before the result says so. Call no tool that is not listed.`

/** The length of an argument after Windows quoting, where each quote and each backslash before a quote takes two characters. */
export function argumentLength(value: string): number {
  let length = value.length + 2
  for (const match of value.matchAll(/\\*"/g))
    length += match[0].length
  return length
}

/** Lists tools in order until the room ends. The memory tools come first, because lasting memory depends on them. */
function toolSection(tools: AgyTool[]): string {
  const ordered = [...tools].sort((first, second) => Number(/memory/i.test(second.name)) - Number(/memory/i.test(first.name)))
  const lines: string[] = []
  let length = 0
  for (const tool of ordered) {
    const line = `- ${tool.name}: ${tool.description}\n  arguments: ${JSON.stringify(tool.parameters)}`
    if (length + argumentLength(line) > MAX_TOOLS_LENGTH)
      continue
    length += argumentLength(line)
    lines.push(line)
  }
  return lines.length ? `\n\n${TOOL_INSTRUCTIONS}\n${lines.join('\n')}` : ''
}

/** The part of a prompt that stays the same while the character, the memory index, and the tools do not change. */
export function composeInstructions(system: string, tools: AgyTool[]): string {
  return `<instructions>\n${HOST_INSTRUCTIONS}${toolSection(tools)}\n</instructions>\n<character>\n${system}\n</character>`
}

const tags = { user: 'user', assistant: 'you', tool: 'tool_result' } as const

function block(message: AgyMessage) {
  return `<${tags[message.role]}>\n${message.text}\n</${tags[message.role]}>`
}

/** Cuts text to a quoted length and keeps its end, where the newest words are. */
function keepEnd(text: string, room: number): string {
  let start = Math.max(0, text.length - room)
  while (start < text.length && argumentLength(text.slice(start)) > room)
    // One character takes at most two characters after quoting, so half of the excess never cuts too much.
    start += Math.ceil((argumentLength(text.slice(start)) - room) / 2)
  return text.slice(start)
}

/**
 * Builds one prompt. When the messages do not fit, the oldest ones stay out and a note says so.
 * The newest message is always present.
 */
export function composePrompt(input: { instructions?: string, messages: AgyMessage[] }): string {
  // NUL ends a process argument, so Node refuses it.
  const instructions = input.instructions?.replaceAll('\0', '') ?? ''
  const messages = input.messages.map(message => ({ ...message, text: message.text.replaceAll('\0', '') }))
  const newest = messages.at(-1)
  if (!newest)
    throw new Error('The agy CLI needs at least one message.')

  const reserved = 200
  // A long character text can take most of the prompt, but never the room of the newest message.
  const head = instructions && argumentLength(instructions) > MAX_PROMPT_LENGTH * 0.8
    ? instructions.slice(0, Math.floor(MAX_PROMPT_LENGTH * 0.7))
    : instructions
  let room = MAX_PROMPT_LENGTH - argumentLength(head) - reserved
  const blocks = [block({ ...newest, text: keepEnd(newest.text, room) })]
  room -= argumentLength(blocks[0])

  let index = messages.length - 2
  for (; index >= 0; index--) {
    const text = block(messages[index])
    if (argumentLength(text) > room)
      break
    room -= argumentLength(text)
    blocks.unshift(text)
  }
  const omitted = index + 1
  return [
    head,
    omitted > 0 ? `(${omitted} earlier messages of this conversation are not shown.)` : '',
    ...blocks,
  ].filter(Boolean).join('\n')
}
