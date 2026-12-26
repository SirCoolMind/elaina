import { defineInvokeEventa } from '@moeru/eventa'

/** What the character used a model for. */
export type UsageTask = 'chat' | 'helper' | 'vision' | 'speech' | 'hearing'

/** What one model did on one day. */
export interface UsageEntry {
  task: UsageTask
  provider: string
  model: string
  /** The model runs on this computer, so a request costs nothing. */
  local: boolean
  /** The request came from a test copy of the app or from a test script, not from the user. */
  test: boolean
  requests: number
  /** The requests whose provider reported no tokens. Their tokens are not in the counts. */
  unreportedRequests: number
  /** All input tokens, with the cached ones. */
  inputTokens: number
  /** The part of the input that the provider had in its cache. */
  cachedInputTokens: number
  outputTokens: number
  /** The characters that became speech. */
  characters: number
}

/** Samples of the app at one per minute. The memory of other programs, for example LM Studio, is not in `memoryMb`. */
export interface UsageResources {
  minutes: number
  /** The sum of the samples, for the average. */
  memoryMbSum: number
  memoryMbPeak: number
  /** The graphics memory of the whole computer. 0 without an NVIDIA card. */
  graphicsMbPeak: number
}

export interface UsageDay {
  /** The local day as `yyyy-MM-dd`. */
  day: string
  entries: UsageEntry[]
  resources: UsageResources
}

/** Prices for one million tokens. For speech, `input` is the price for one million characters. */
export interface UsagePrice {
  input: number
  cachedInput: number
  output: number
}

export interface UsageCosts {
  currency: string
  /** What the user pays each month for subscriptions. */
  monthly: number
  /** The prices by {@link usagePriceKey}. */
  prices: Record<string, UsagePrice>
}

export interface UsageNow {
  memoryMb: number
  computerMemoryUsedMb: number
  computerMemoryTotalMb: number
  graphics?: { usedMb: number, totalMb: number }
}

export type UsageRecord = Pick<UsageEntry, 'task' | 'provider' | 'model' | 'local'> & Partial<Pick<UsageEntry, 'inputTokens' | 'cachedInputTokens' | 'outputTokens' | 'characters'>>

export const usageRecord = defineInvokeEventa<void, UsageRecord>('eventa:invoke:electron:usage:record')
/** Returns the days oldest first. */
export const usageGet = defineInvokeEventa<{ days: UsageDay[], costs: UsageCosts }>('eventa:invoke:electron:usage:get')
export const usageGetNow = defineInvokeEventa<UsageNow>('eventa:invoke:electron:usage:get-now')
export const usageSetCosts = defineInvokeEventa<void, UsageCosts>('eventa:invoke:electron:usage:set-costs')

export function usagePriceKey({ provider, model }: Pick<UsageEntry, 'provider' | 'model'>): string {
  return `${provider}/${model}`
}

/** The cost of the requests. It is undefined when the user gave no price, because the cost is then unknown and not zero. */
export function usageCostOf(entry: UsageEntry, prices: UsageCosts['prices']): number | undefined {
  if (entry.local)
    return 0
  // The app does not know the length of the audio, so hearing has no price.
  if (entry.task === 'hearing')
    return undefined
  const price = prices[usagePriceKey(entry)]
  if (!price)
    return undefined
  if (entry.task === 'speech')
    return entry.characters * price.input / 1_000_000
  const freshTokens = entry.inputTokens - entry.cachedInputTokens
  return (freshTokens * price.input + entry.cachedInputTokens * price.cachedInput + entry.outputTokens * price.output) / 1_000_000
}

export interface UsageSum {
  /** The known costs only. */
  cost: number
  /** Some requests have no price, so the real cost can be higher. */
  hasUnknownCost: boolean
  tokens: number
  requests: number
  characters: number
}

export function sumUsage(entries: UsageEntry[], prices: UsageCosts['prices']): UsageSum {
  const costs = entries.map(entry => usageCostOf(entry, prices))
  const add = (pick: (entry: UsageEntry) => number) => entries.reduce((sum, entry) => sum + pick(entry), 0)
  return {
    cost: costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0),
    hasUnknownCost: costs.includes(undefined),
    tokens: add(entry => entry.inputTokens + entry.outputTokens),
    requests: add(entry => entry.requests),
    characters: add(entry => entry.characters),
  }
}
