import type { UsageData } from './log'

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sumUsage } from '@proj-airi/stage-shared/usage'
import { describe, expect, it } from 'vitest'

import { EMPTY_USAGE, reportUsage, UsageLog } from './log'
import { addTestUsage, appendTestUsage } from './tests-file'

const brain = { task: 'chat' as const, provider: 'agy-cli', model: 'low', local: false }
const monday = new Date(2026, 11, 21, 23, 59)
const tuesday = new Date(2026, 11, 22, 0, 1)

function createLog() {
  let data: UsageData = EMPTY_USAGE
  return new UsageLog({ read: () => data, write: next => void (data = next) })
}

describe('usage log', () => {
  it('adds the requests of one model and starts a new entry at midnight', () => {
    const log = createLog()
    log.add({ ...brain, test: false, inputTokens: 100, cachedInputTokens: 60, outputTokens: 5 }, monday)
    log.add({ ...brain, test: false }, monday)
    log.add({ ...brain, test: false, inputTokens: 10, outputTokens: 1 }, tuesday)
    expect(log.read().days.map(day => [day.day, day.entries])).toMatchObject([
      ['2026-12-21', [{ requests: 2, unreportedRequests: 1, inputTokens: 100, cachedInputTokens: 60, outputTokens: 5 }]],
      ['2026-12-22', [{ requests: 1, unreportedRequests: 0, inputTokens: 10 }]],
    ])
  })

  it('keeps the average and the highest memory of a day', () => {
    const log = createLog()
    log.sample({ memoryMb: 1000, graphicsMb: 300 }, monday)
    log.sample({ memoryMb: 2000, graphicsMb: 100 }, monday)
    expect(reportUsage(log.read(), 1).days[0]).toMatchObject({ minutesOpen: 2, averageMemoryMb: 1500, highestGraphicsMemoryMb: 300 })
  })

  it('shows an unknown price as unknown, and charges cached tokens at their own price', () => {
    const log = createLog()
    log.add({ ...brain, test: false, inputTokens: 3_000_000, cachedInputTokens: 2_000_000, outputTokens: 1_000_000 }, monday)
    log.add({ ...brain, provider: 'lm-studio', local: true, test: false, inputTokens: 9 }, monday)
    const { entries } = log.read().days[0]
    expect(sumUsage(entries, {})).toMatchObject({ cost: 0, hasUnknownCost: true, requests: 2 })
    expect(sumUsage(entries, { 'agy-cli/low': { input: 2, cachedInput: 0.5, output: 10 } })).toMatchObject({ cost: 13, hasUnknownCost: false })
    expect(reportUsage(log.read(), 1).days[0].models.map(model => model.cost)).toEqual([null, 0])
  })
})

describe('usage of tests', () => {
  it('adds the requests of tests to the days of the user, marked as tests', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'usage-'))
    const path = join(directory, 'new', 'tests.jsonl')
    try {
      const log = createLog()
      log.add({ ...brain, test: false, inputTokens: 1 }, monday)
      expect(await addTestUsage(log.read(), path)).toEqual(log.read())

      await appendTestUsage(path, { ...brain, inputTokens: 5 }, monday)
      await appendTestUsage(path, { ...brain, inputTokens: 6 }, monday)
      expect((await addTestUsage(log.read(), path)).days[0].entries).toMatchObject([{ test: false, inputTokens: 1 }, { test: true, requests: 2, inputTokens: 11 }])
      // The stored days of the user stay without the tests.
      expect(log.read().days[0].entries).toHaveLength(1)

      await writeFile(path, 'broken\n')
      expect(await addTestUsage(log.read(), path)).toEqual(log.read())
    }
    finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
