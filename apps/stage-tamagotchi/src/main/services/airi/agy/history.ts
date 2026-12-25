import type { AgyMessage } from '@proj-airi/stage-shared/agy'
import type { InferOutput } from 'valibot'

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { array, number, object, optional, picklist, safeParse, string } from 'valibot'

const threadSchema = object({
  /** The chat session of the app. */
  id: string(),
  /** The conversation of the CLI that `--resume` takes. */
  conversation_id: optional(string()),
  model: optional(string()),
  title: string(),
  updated_at: number(),
  /** Identifies the character and tool text that the CLI conversation knows. */
  instructions_hash: optional(string()),
  messages: array(object({ role: picklist(['user', 'assistant', 'tool']), text: string() })),
})
const historySchema = object({ version: number(), threads: array(threadSchema) })

export type AgyThread = InferOutput<typeof threadSchema>

/**
 * Removes the live context block that the app adds to the newest user message.
 * The app leaves the block out when the message is no longer the newest, so it does not identify a message.
 */
function withoutContext(message: AgyMessage) {
  return message.role === 'user' ? message.text.split('\n[Context]\n')[0] : message.text
}

function sameMessage(first: AgyMessage, second: AgyMessage) {
  const normalized = (message: AgyMessage) => withoutContext(message).replaceAll(/\s+/g, ' ').trim()
  // The app replaces an old tool result with a shorter text, for example a picture with a note.
  return first.role === second.role && (first.role === 'tool' || normalized(first) === normalized(second))
}

/**
 * Returns the messages that the CLI conversation does not know yet.
 * Undefined means that the app changed an earlier message, for example with an edit or a retry, so the conversation
 * of the CLI no longer matches and must start again.
 */
export function newMessages(known: AgyMessage[], current: AgyMessage[]): AgyMessage[] | undefined {
  if (known.length === 0 || current.length <= known.length)
    return undefined
  const matches = known.every((message, index) => sameMessage(message, current[index]))
  return matches ? current.slice(known.length) : undefined
}

/**
 * Keeps the CLI conversations in one local JSON file. It reads the file once, and writes it only after a reply or a
 * deletion. Writes run one after the other and replace the file in one step.
 */
export class AgyHistory {
  private threads: Promise<Map<string, AgyThread>> | undefined
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(private readonly path: string) {}

  async get(id: string): Promise<AgyThread | undefined> {
    return (await this.load()).get(id)
  }

  async save(thread: AgyThread): Promise<void> {
    (await this.load()).set(thread.id, thread)
    await this.write()
  }

  async remove(ids: string[]): Promise<void> {
    const threads = await this.load()
    const removed = ids.filter(id => threads.delete(id))
    if (removed.length > 0)
      await this.write()
  }

  private load() {
    this.threads ??= this.read()
    return this.threads
  }

  private async read(): Promise<Map<string, AgyThread>> {
    let raw: string
    try {
      raw = await readFile(this.path, 'utf8')
    }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
        return new Map()
      throw error
    }
    let data: unknown
    try {
      data = JSON.parse(raw)
    }
    catch {
      data = undefined
    }
    const parsed = safeParse(historySchema, data)
    if (parsed.success)
      return new Map(parsed.output.threads.map(thread => [thread.id, thread]))
    // Keep the unreadable file for the user. The next save writes a new one.
    await rename(this.path, `${this.path}.invalid`)
    return new Map()
  }

  private write(): Promise<void> {
    this.pendingWrite = this.pendingWrite.catch(() => {}).then(async () => {
      const threads = [...(await this.load()).values()].sort((first, second) => second.updated_at - first.updated_at)
      await mkdir(dirname(this.path), { recursive: true })
      const temporary = `${this.path}.tmp`
      await writeFile(temporary, JSON.stringify({ version: 1, threads }, null, 2), 'utf8')
      await rename(temporary, this.path)
    })
    return this.pendingWrite
  }
}
