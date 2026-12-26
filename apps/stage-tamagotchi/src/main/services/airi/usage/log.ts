import type { UsageCosts, UsageDay, UsageEntry, UsageRecord } from '@proj-airi/stage-shared/usage'
import type { InferOutput } from 'valibot'

import { usageCostOf } from '@proj-airi/stage-shared/usage'
import { format, getDaysInMonth, parseISO } from 'date-fns'
import { array, boolean, number, object, picklist, record, string } from 'valibot'

/** A bit more than one year, so a month can be compared with the same month of the year before. */
const DAYS_KEPT = 400

export const usageSchema = object({
  days: array(object({
    day: string(),
    entries: array(object({
      task: picklist(['chat', 'helper', 'vision', 'speech', 'hearing']),
      provider: string(),
      model: string(),
      local: boolean(),
      test: boolean(),
      requests: number(),
      unreportedRequests: number(),
      inputTokens: number(),
      cachedInputTokens: number(),
      outputTokens: number(),
      characters: number(),
    })),
    resources: object({ minutes: number(), memoryMbSum: number(), memoryMbPeak: number(), graphicsMbPeak: number() }),
  })),
  costs: object({
    currency: string(),
    monthly: number(),
    prices: record(string(), object({ input: number(), cachedInput: number(), output: number() })),
  }),
})
export type UsageData = InferOutput<typeof usageSchema>

export const EMPTY_USAGE: UsageData = { days: [], costs: { currency: 'USD', monthly: 0, prices: {} } }

/** The usage of each day. The storage belongs to the caller. */
export class UsageLog {
  constructor(private readonly storage: { read: () => UsageData, write: (data: UsageData) => void }) {}

  read(): UsageData {
    return this.storage.read()
  }

  setCosts(costs: UsageCosts): void {
    this.storage.write({ ...this.read(), costs })
  }

  add(usage: UsageRecord & { test: boolean }, now: Date): void {
    this.changeDay(now, (day) => {
      const isSame = (entry: UsageEntry) => entry.task === usage.task && entry.provider === usage.provider && entry.model === usage.model && entry.local === usage.local && entry.test === usage.test
      const before = day.entries.find(isSame)
      const hasTokens = usage.inputTokens !== undefined || usage.outputTokens !== undefined
      // Speech and hearing have no tokens, so a missing count is normal there.
      const needsTokens = usage.task !== 'speech' && usage.task !== 'hearing'
      const entry: UsageEntry = {
        task: usage.task,
        provider: usage.provider,
        model: usage.model,
        local: usage.local,
        test: usage.test,
        requests: (before?.requests ?? 0) + 1,
        unreportedRequests: (before?.unreportedRequests ?? 0) + (needsTokens && !hasTokens ? 1 : 0),
        inputTokens: (before?.inputTokens ?? 0) + (usage.inputTokens ?? 0),
        cachedInputTokens: (before?.cachedInputTokens ?? 0) + (usage.cachedInputTokens ?? 0),
        outputTokens: (before?.outputTokens ?? 0) + (usage.outputTokens ?? 0),
        characters: (before?.characters ?? 0) + (usage.characters ?? 0),
      }
      return { ...day, entries: [...day.entries.filter(item => !isSame(item)), entry] }
    })
  }

  /** Adds the sample of one minute. */
  sample(sample: { memoryMb: number, graphicsMb: number }, now: Date): void {
    this.changeDay(now, ({ resources, ...day }) => ({
      ...day,
      resources: {
        minutes: resources.minutes + 1,
        memoryMbSum: resources.memoryMbSum + sample.memoryMb,
        memoryMbPeak: Math.max(resources.memoryMbPeak, sample.memoryMb),
        graphicsMbPeak: Math.max(resources.graphicsMbPeak, sample.graphicsMb),
      },
    }))
  }

  private changeDay(now: Date, change: (day: UsageDay) => UsageDay): void {
    const data = this.read()
    const name = format(now, 'yyyy-MM-dd')
    const day = data.days.find(item => item.day === name) ?? { day: name, entries: [], resources: { minutes: 0, memoryMbSum: 0, memoryMbPeak: 0, graphicsMbPeak: 0 } }
    const days = [...data.days.filter(item => item.day !== name), change(day)].sort((a, b) => a.day.localeCompare(b.day))
    this.storage.write({ ...data, days: days.slice(-DAYS_KEPT) })
  }
}

/** The usage of the last days in plain numbers, for the character. */
export function reportUsage({ days, costs }: UsageData, count: number) {
  return {
    note: 'A cost of null is unknown, because the user gave no price for that model in Settings > System > Usage and costs. Local models cost nothing. byTests marks the use by tests of the app and not by the user. subscriptionShare is the part of the monthly subscriptions for that day.',
    currency: costs.currency,
    days: days.slice(-count).reverse().map(({ day, entries, resources }) => ({
      day,
      subscriptionShare: Number((costs.monthly / getDaysInMonth(parseISO(day))).toFixed(2)),
      models: entries.map((entry) => {
        const cost = usageCostOf(entry, costs.prices)
        return {
          usedFor: entry.task,
          byTests: entry.test,
          model: `${entry.provider}, ${entry.model}`,
          requests: entry.requests,
          inputTokens: entry.inputTokens,
          ofWhichCached: entry.cachedInputTokens,
          outputTokens: entry.outputTokens,
          spokenCharacters: entry.characters,
          cost: cost === undefined ? null : Number(cost.toFixed(4)),
        }
      }),
      minutesOpen: resources.minutes,
      averageMemoryMb: resources.minutes ? Math.round(resources.memoryMbSum / resources.minutes) : 0,
      highestGraphicsMemoryMb: resources.graphicsMbPeak,
    })),
  }
}
