import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { UsageNow } from '@proj-airi/stage-shared/usage'

import type { UsageData } from './log'

import { freemem, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { env } from 'node:process'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { usageGet, usageGetNow, usageRecord, usageSetCosts } from '@proj-airi/stage-shared/usage'
import { millisecondsInMinute } from 'date-fns/constants'
import { app } from 'electron'

import { createConfig } from '../../../libs/electron/persistence'
import { readGraphicsCards } from '../laptop/vitals'
import { EMPTY_USAGE, UsageLog, usageSchema } from './log'
import { addTestUsage, appendTestUsage } from './tests-file'

const MB = 1024 ** 2
/** Test copies of the app and test scripts add their requests here, so the overview of the user has them too. */
const TESTS_PATH = join(homedir(), '.elaina', 'usage-tests.jsonl')

async function readNow(): Promise<UsageNow> {
  const [card] = await readGraphicsCards()
  return {
    // Private bytes count the memory that the processes share only one time. Only Windows reports them.
    memoryMb: Math.round(app.getAppMetrics().reduce((sum, { memory }) => sum + (memory.privateBytes ?? memory.workingSetSize), 0) / 1024),
    computerMemoryUsedMb: Math.round((totalmem() - freemem()) / MB),
    computerMemoryTotalMb: Math.round(totalmem() / MB),
    graphics: card && { usedMb: card.usedMb, totalMb: card.totalMb },
  }
}

/** Keeps the usage of each day in one file of the user data folder. Nothing leaves the computer. */
export function setupUsage(context: ReturnType<typeof createContext>['context']): { read: () => Promise<UsageData> } {
  const logger = useLogg('usage').useGlobalConfig()
  const config = createConfig('usage', 'days.json', usageSchema, { default: EMPTY_USAGE })
  config.setup()
  const log = new UsageLog({ read: () => config.get() ?? EMPTY_USAGE, write: data => config.update(data) })

  // Only a test copy of the app runs with its own data folder.
  const isTest = Boolean(env.APP_USER_DATA_PATH?.trim())
  const read = () => addTestUsage(log.read(), TESTS_PATH)

  defineInvokeHandler(context, usageRecord, usage => isTest ? appendTestUsage(TESTS_PATH, usage, new Date()) : log.add({ ...usage, test: false }, new Date()))
  defineInvokeHandler(context, usageGet, read)
  defineInvokeHandler(context, usageGetNow, readNow)
  defineInvokeHandler(context, usageSetCosts, costs => log.setCosts(costs))

  const timer = setInterval(() => {
    readNow().then(
      now => log.sample({ memoryMb: now.memoryMb, graphicsMb: now.graphics?.usedMb ?? 0 }, new Date()),
      error => logger.withError(error).warn('Cannot read the memory of the app.'),
    )
  }, millisecondsInMinute)
  app.once('before-quit', () => clearInterval(timer))
  return { read }
}
