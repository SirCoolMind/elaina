import type { UsageRecord } from '@proj-airi/stage-shared/usage'

import type { UsageData } from './log'

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { destr } from 'destr'
import { boolean, number, object, optional, picklist, safeParse, string } from 'valibot'

import { UsageLog } from './log'

/** One line of the file: one request of a test. */
const testUsageSchema = object({
  at: number(),
  task: picklist(['chat', 'helper', 'vision', 'speech', 'hearing']),
  provider: string(),
  model: string(),
  local: boolean(),
  inputTokens: optional(number()),
  cachedInputTokens: optional(number()),
  outputTokens: optional(number()),
  characters: optional(number()),
})

/** Several test programs can write at the same time, so each request is one appended line. */
export async function appendTestUsage(path: string, usage: UsageRecord, now: Date): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, `${JSON.stringify({ at: now.getTime(), ...usage })}\n`)
}

/** Returns the usage with the requests of the tests, which stay marked as tests. */
export async function addTestUsage(data: UsageData, path: string): Promise<UsageData> {
  const lines = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    // No test ran on this computer yet.
    if (error.code === 'ENOENT')
      return ''
    throw error
  })
  const log = new UsageLog({ read: () => data, write: next => void (data = next) })
  for (const line of lines.split('\n')) {
    const { success, output } = safeParse(testUsageSchema, destr(line))
    if (success)
      log.add({ ...output, test: true }, new Date(output.at))
  }
  return data
}
