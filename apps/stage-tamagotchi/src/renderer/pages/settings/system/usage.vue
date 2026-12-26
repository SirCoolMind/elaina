<script setup lang="ts">
import type { UsageCosts, UsageDay, UsageEntry, UsageNow, UsagePrice } from '@proj-airi/stage-shared/usage'

import { errorMessageFrom } from '@moeru/std'
import { useElectronEventaInvoke } from '@proj-airi/electron-vueuse'
import { sumUsage, usageCostOf, usageGet, usageGetNow, usagePriceKey, usageSetCosts } from '@proj-airi/stage-shared/usage'
import { useProviderStore } from '@proj-airi/stage-ui/stores/providers/provider'
import { Alert, Button, FieldCombobox, FieldInput, Progress, SelectTab, Skeleton, Table, TableCell, TableHead } from '@proj-airi/ui'
import { useIntervalFn } from '@vueuse/core'
import { eachDayOfInterval, format, formatDuration, getDaysInMonth, intervalToDuration, startOfToday, subDays } from 'date-fns'
import { computed, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

type Measure = 'cost' | 'tokens' | 'requests'
/** A price form. The user can leave each field empty. */
type DraftPrice = Partial<UsagePrice>

const REFRESH_MS = 10_000
const NO_RESOURCES = { minutes: 0, memoryMbSum: 0, memoryMbPeak: 0, graphicsMbPeak: 0 }

const { t, locale } = useI18n()
const providers = useProviderStore()
const readUsage = useElectronEventaInvoke(usageGet)
const readNow = useElectronEventaInvoke(usageGetNow)
const setCosts = useElectronEventaInvoke(usageSetCosts)

const days = shallowRef<UsageDay[]>()
const costs = shallowRef<UsageCosts>({ currency: 'USD', monthly: 0, prices: {} })
const now = shallowRef<UsageNow>()
const loadError = ref('')

const range = ref<7 | 30>(7)
const measure = ref<Measure>('tokens')
const selected = ref<string>()

const currency = ref('USD')
const monthly = ref<number>()
const draft = ref<Record<string, DraftPrice>>({})
const saving = ref(false)
const saveResult = ref<{ error?: string }>()

const text = (key: string, values: Record<string, unknown> = {}) => t(`tamagotchi.settings.pages.system.usage.${key}`, values)
const rangeOptions = computed(() => [{ value: 7 as const, label: text('range.week') }, { value: 30 as const, label: text('range.month') }])
const measureOptions = computed(() => (['tokens', 'cost', 'requests'] as const).map(value => ({ value, label: text(`measures.${value}`) })))
const currencyOptions = Intl.supportedValuesOf('currency').map(value => ({ value, label: value }))

/** The days on the chart, with the days without use. */
const shown = computed(() => {
  const today = startOfToday()
  const first = days.value?.[0]?.day
  return eachDayOfInterval({ start: subDays(today, range.value - 1), end: today }).map((date) => {
    const day = format(date, 'yyyy-MM-dd')
    const stored = days.value?.find(item => item.day === day)
    const entries = stored?.entries ?? []
    const user = sumUsage(entries.filter(entry => !entry.test), costs.value.prices)
    const tests = sumUsage(entries.filter(entry => entry.test), costs.value.prices)
    // The app knows nothing about the days before its first record, so they get no part of the subscriptions.
    const subscription = first && day >= first ? costs.value.monthly / getDaysInMonth(date) : 0
    return { day, date, entries, resources: stored?.resources ?? NO_RESOURCES, subscription, user: { ...user, cost: user.cost + subscription }, tests }
  })
})
const highest = computed(() => Math.max(...shown.value.map(day => day.user[measure.value] + day.tests[measure.value])))
const current = computed(() => shown.value.find(day => day.day === selected.value) ?? shown.value.at(-1)!)
const total = computed(() => ({
  cost: shown.value.reduce((sum, day) => sum + day.user.cost + day.tests.cost, 0),
  tokens: shown.value.reduce((sum, day) => sum + day.user.tokens + day.tests.tokens, 0),
  requests: shown.value.reduce((sum, day) => sum + day.user.requests + day.tests.requests, 0),
}))
const hasUnknownCost = computed(() => shown.value.some(day => day.user.hasUnknownCost || day.tests.hasUnknownCost))
const rows = computed(() => [...current.value.entries].sort((a, b) => Number(a.test) - Number(b.test) || b.inputTokens + b.outputTokens - a.inputTokens - a.outputTokens))
const tiles = computed(() => [
  { label: text('measures.cost'), value: formatCost(current.value.user.cost + current.value.tests.cost, current.value.user.hasUnknownCost || current.value.tests.hasUnknownCost) },
  { label: text('measures.tokens'), value: formatCount(current.value.user.tokens + current.value.tests.tokens) },
  { label: text('measures.requests'), value: formatCount(current.value.user.requests + current.value.tests.requests) },
  { label: text('spoken'), value: formatCount(current.value.user.characters + current.value.tests.characters) },
])
const memory = computed(() => now.value && [
  { label: text('memory.app'), used: now.value.memoryMb, total: now.value.computerMemoryTotalMb, value: text('memory.used', { used: toGb(now.value.memoryMb) }) },
  { label: text('memory.computer'), used: now.value.computerMemoryUsedMb, total: now.value.computerMemoryTotalMb, value: text('memory.of', { used: toGb(now.value.computerMemoryUsedMb), total: toGb(now.value.computerMemoryTotalMb) }) },
  ...now.value.graphics
    ? [{ label: text('memory.graphics'), used: now.value.graphics.usedMb, total: now.value.graphics.totalMb, value: text('memory.of', { used: toGb(now.value.graphics.usedMb), total: toGb(now.value.graphics.totalMb) }) }]
    : [],
])
const openedFor = computed(() => {
  const { minutes, memoryMbSum, memoryMbPeak } = current.value.resources
  if (!minutes)
    return undefined
  const duration = formatDuration(intervalToDuration({ start: 0, end: minutes * 60_000 }), { format: ['days', 'hours', 'minutes'] })
  return text('memory.day', { duration, average: toGb(memoryMbSum / minutes), peak: toGb(memoryMbPeak) })
})
/** The models that can have a price, each one time. */
const pricedModels = computed(() => {
  const entries = (days.value ?? []).flatMap(day => day.entries).filter(entry => !entry.local && entry.task !== 'hearing')
  return [...new Map(entries.map(entry => [usagePriceKey(entry), entry])).entries()].map(([key, entry]) => ({ key, entry }))
})

function toGb(megabytes: number): string {
  return new Intl.NumberFormat(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(megabytes / 1024)
}

function formatCount(value: number): string {
  return new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

function formatMoney(value: number): string {
  // One message costs a small part of a cent, so a small amount needs more digits.
  return new Intl.NumberFormat(locale.value, { style: 'currency', currency: costs.value.currency, maximumFractionDigits: value > 0 && value < 0.1 ? 4 : 2 }).format(value)
}

/** A zero must not look like a free day when only the price is missing. */
function formatCost(cost: number, hasUnknownCost: boolean): string {
  return !cost && hasUnknownCost ? text('no-price') : formatMoney(cost)
}

function formatMeasure(value: number): string {
  return measure.value === 'cost' ? formatMoney(value) : formatCount(value)
}

function formatDay(date: Date): string {
  return new Intl.DateTimeFormat(locale.value, { weekday: 'long', day: 'numeric', month: 'long' }).format(date)
}

function formatTick(date: Date): string {
  return new Intl.DateTimeFormat(locale.value, range.value === 7 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric' }).format(date)
}

function describeBar(day: typeof shown.value[number]): string {
  return `${formatDay(day.date)}. ${text('you')}: ${formatMeasure(day.user[measure.value])}. ${text('tests')}: ${formatMeasure(day.tests[measure.value])}`
}

function percentOf(value: number, of: number): number {
  return of ? value / of * 100 : 0
}

function nameOf(entry: UsageEntry): string {
  const { allChatProvidersMetadata, allVisionProvidersMetadata, allAudioSpeechProvidersMetadata, allAudioTranscriptionProvidersMetadata } = providers
  return [...allChatProvidersMetadata, ...allVisionProvidersMetadata, ...allAudioSpeechProvidersMetadata, ...allAudioTranscriptionProvidersMetadata].find(provider => provider.id === entry.provider)?.localizedName ?? entry.provider
}

function costOf(entry: UsageEntry): string {
  if (entry.local)
    return text('free')
  const cost = usageCostOf(entry, costs.value.prices)
  return cost === undefined ? text('no-price') : formatMoney(cost)
}

async function refresh() {
  try {
    const usage = await readUsage()
    days.value = usage.days
    costs.value = usage.costs
    loadError.value = ''
  }
  catch (error) {
    loadError.value = errorMessageFrom(error) ?? text('load-error')
  }
  // The memory is extra information, so its failure does not hide the usage.
  now.value = await readNow().catch(() => undefined)
}

function fillDraft() {
  currency.value = costs.value.currency
  monthly.value = costs.value.monthly || undefined
  draft.value = Object.fromEntries(pricedModels.value.map(({ key }) => [key, { ...costs.value.prices[key] }]))
}

async function load() {
  await refresh()
  if (!loadError.value)
    fillDraft()
}

/** An empty number field gives an empty text, and a price is never negative. */
function readPrice(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 ? value : undefined
}

async function save() {
  saving.value = true
  saveResult.value = undefined
  try {
    const prices = { ...costs.value.prices }
    for (const [key, price] of Object.entries(draft.value)) {
      const input = readPrice(price.input)
      const output = readPrice(price.output)
      if (input === undefined && output === undefined)
        delete prices[key]
      else
        prices[key] = { input: input ?? 0, cachedInput: readPrice(price.cachedInput) ?? input ?? 0, output: output ?? 0 }
    }
    await setCosts({ currency: currency.value, monthly: readPrice(monthly.value) ?? 0, prices })
    await refresh()
    fillDraft()
    saveResult.value = {}
  }
  catch (error) {
    saveResult.value = { error: errorMessageFrom(error) ?? '' }
  }
  finally {
    saving.value = false
  }
}

/** A model that the user first used while the page is open needs its price fields too. */
function draftOf(key: string): DraftPrice {
  return draft.value[key] ??= {}
}

onMounted(load)
useIntervalFn(refresh, REFRESH_MS)
</script>

<template>
  <div :class="['flex flex-col gap-8 pb-12', 'text-neutral-800 dark:text-neutral-100']">
    <Alert v-if="loadError" type="error">
      <template #title>
        {{ text('load-error') }}
      </template>
      <template #content>
        <div :class="['flex flex-col items-start gap-3']">
          {{ loadError }}
          <Button size="sm" @click="load">
            {{ text('retry') }}
          </Button>
        </div>
      </template>
    </Alert>

    <section :class="['flex flex-col gap-4']">
      <div :class="['flex flex-wrap justify-between gap-3']">
        <SelectTab v-model="measure" :options="measureOptions" size="sm" />
        <SelectTab v-model="range" :options="rangeOptions" size="sm" />
      </div>

      <Skeleton v-if="!days && !loadError" :class="['h-64 rounded-xl']" />
      <div v-else-if="days" :class="['flex flex-col gap-4 rounded-xl p-4', 'bg-neutral-100 dark:bg-neutral-900']">
        <div :class="['flex flex-wrap items-end justify-between gap-3']">
          <div>
            <div :class="['text-2xl font-medium']">
              {{ measure === 'cost' ? formatCost(total.cost, hasUnknownCost) : formatCount(total[measure]) }}
            </div>
            <div :class="['text-sm text-neutral-600 dark:text-neutral-400']">
              {{ text('total', { days: range }) }}
            </div>
          </div>
          <div :class="['flex gap-4 text-xs text-neutral-600 dark:text-neutral-400']">
            <span :class="['flex items-center gap-1.5']"><i :class="['size-2.5 rounded-sm bg-primary-500']" />{{ text('you') }}</span>
            <span :class="['flex items-center gap-1.5']"><i :class="['size-2.5 rounded-sm bg-neutral-400 dark:bg-neutral-500']" />{{ text('tests') }}</span>
          </div>
        </div>

        <div role="group" :aria-label="text('chart', { measure: text(`measures.${measure}`) })" :class="['flex items-stretch gap-0.5']">
          <button
            v-for="(day, index) in shown"
            :key="day.day"
            type="button"
            :title="describeBar(day)"
            :aria-label="describeBar(day)"
            :aria-pressed="day.day === current.day"
            :class="[
              'min-w-0 flex flex-1 flex-col items-center gap-2 rounded-lg px-0.5 py-2 outline-none',
              'focus-visible:outline-2 focus-visible:outline-primary-500',
              day.day === current.day ? 'bg-primary-500/15' : 'hover:bg-neutral-200/70 dark:hover:bg-neutral-800',
            ]"
            @click="selected = day.day"
          >
            <span :class="['h-36 max-w-6 w-full flex flex-col justify-end gap-0.5']">
              <span v-if="day.tests[measure]" :class="['w-full shrink-0 rounded-t', 'bg-neutral-400 dark:bg-neutral-500']" :style="{ height: `max(2px, ${percentOf(day.tests[measure], highest) * 0.98}%)` }" />
              <span v-if="day.user[measure]" :class="['w-full shrink-0 bg-primary-500', { 'rounded-t': !day.tests[measure] }]" :style="{ height: `max(2px, ${percentOf(day.user[measure], highest) * 0.98}%)` }" />
            </span>
            <span :class="['h-4 whitespace-nowrap text-xs text-neutral-600 tabular-nums dark:text-neutral-400']">
              {{ range === 7 || (shown.length - 1 - index) % 5 === 0 ? formatTick(day.date) : '' }}
            </span>
          </button>
        </div>
        <p v-if="measure === 'cost' && hasUnknownCost" :class="['text-sm text-neutral-600 dark:text-neutral-400']">
          {{ text('unknown-cost') }}
        </p>
      </div>
    </section>

    <section v-if="days" :class="['flex flex-col gap-4']">
      <h2 :class="['text-lg font-medium']">
        {{ formatDay(current.date) }}
      </h2>
      <dl :class="['grid grid-cols-2 gap-3 sm:grid-cols-4']">
        <div v-for="tile in tiles" :key="tile.label" :class="['flex flex-col-reverse gap-1 rounded-xl p-4', 'bg-neutral-100 dark:bg-neutral-900']">
          <dt :class="['text-sm text-neutral-600 dark:text-neutral-400']">
            {{ tile.label }}
          </dt>
          <dd :class="['text-xl font-medium']">
            {{ tile.value }}
          </dd>
        </div>
      </dl>
      <p v-if="current.subscription" :class="['text-sm text-neutral-600 dark:text-neutral-400']">
        {{ text('subscriptions', { amount: formatMoney(current.subscription) }) }}
      </p>
      <p v-if="!rows.length" :class="['rounded-xl p-4 text-sm', 'bg-neutral-100 text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400']">
        {{ text('empty') }}
      </p>
      <Table v-else>
        <template #header>
          <tr>
            <TableHead>{{ text('columns.model') }}</TableHead>
            <TableHead align="right">
              {{ text('columns.requests') }}
            </TableHead>
            <TableHead align="right">
              {{ text('columns.input') }}
            </TableHead>
            <TableHead align="right">
              {{ text('columns.output') }}
            </TableHead>
            <TableHead align="right">
              {{ text('columns.characters') }}
            </TableHead>
            <TableHead align="right">
              {{ text('columns.cost') }}
            </TableHead>
          </tr>
        </template>
        <tr v-for="entry in rows" :key="`${entry.task}/${usagePriceKey(entry)}/${entry.local}/${entry.test}`" :class="['align-top tabular-nums']">
          <TableCell>
            <div :class="['font-medium']">
              {{ text(`tasks.${entry.task}`) }}{{ entry.test ? ` (${text('tests')})` : '' }}
            </div>
            <div :class="['text-xs text-neutral-600 dark:text-neutral-400']">
              {{ nameOf(entry) }}, {{ entry.model }}
            </div>
          </TableCell>
          <TableCell align="right">
            {{ formatCount(entry.requests) }}
            <div v-if="entry.unreportedRequests" :class="['text-xs text-neutral-600 dark:text-neutral-400']">
              {{ text('not-counted', { count: entry.unreportedRequests }) }}
            </div>
          </TableCell>
          <TableCell align="right">
            {{ entry.inputTokens ? formatCount(entry.inputTokens) : '' }}
            <div v-if="entry.cachedInputTokens" :class="['text-xs text-neutral-600 dark:text-neutral-400']">
              {{ text('cached', { count: formatCount(entry.cachedInputTokens) }) }}
            </div>
          </TableCell>
          <TableCell align="right">
            {{ entry.outputTokens ? formatCount(entry.outputTokens) : '' }}
          </TableCell>
          <TableCell align="right">
            {{ entry.characters ? formatCount(entry.characters) : '' }}
          </TableCell>
          <TableCell align="right">
            {{ costOf(entry) }}
          </TableCell>
        </tr>
      </Table>
    </section>

    <section v-if="days" :class="['flex flex-col gap-4']">
      <h2 :class="['text-lg font-medium']">
        {{ text('memory.title') }}
      </h2>
      <div :class="['flex flex-col gap-4 rounded-xl p-4', 'bg-neutral-100 dark:bg-neutral-900']">
        <template v-if="memory">
          <div v-for="item in memory" :key="item.label" :class="['flex flex-col gap-2']">
            <div :class="['flex justify-between gap-3 text-sm']">
              <span>{{ item.label }}</span>
              <span :class="['tabular-nums text-neutral-600 dark:text-neutral-400']">{{ item.value }}</span>
            </div>
            <Progress :progress="percentOf(item.used, item.total)" :aria-label="item.label" size-class="h-2" bar-class="bg-primary-500" track-class="bg-neutral-200 dark:bg-neutral-800" />
          </div>
        </template>
        <Skeleton v-else :class="['h-24 rounded-lg']" />
        <p v-if="openedFor" :class="['text-sm']">
          {{ openedFor }}
        </p>
        <p :class="['text-sm text-neutral-600 dark:text-neutral-400']">
          {{ text('memory.note') }}
        </p>
      </div>
    </section>

    <!-- The browser rejects a price such as 0.1 in a number field without a step, so its own check is off. -->
    <form v-if="days" novalidate :class="['flex flex-col gap-4']" @submit.prevent="save">
      <div>
        <h2 :class="['text-lg font-medium']">
          {{ text('prices.title') }}
        </h2>
        <p :class="['text-sm text-neutral-600 dark:text-neutral-400']">
          {{ text('prices.description') }}
        </p>
      </div>
      <div :class="['flex flex-col gap-5 rounded-xl p-4', 'bg-neutral-100 dark:bg-neutral-900']">
        <FieldCombobox v-model="currency" :label="text('prices.currency')" :options="currencyOptions" />
        <FieldInput v-model="monthly" type="number" :label="text('prices.monthly')" :description="text('prices.monthly-description')" />
        <fieldset v-for="{ key, entry } in pricedModels" :key="key" :class="['flex flex-col gap-3']">
          <legend :class="['mb-3 text-sm font-medium']">
            {{ nameOf(entry) }}, {{ entry.model }}
          </legend>
          <FieldInput v-if="entry.task === 'speech'" v-model="draftOf(key).input" type="number" :label="text('prices.characters')" />
          <div v-else :class="['grid gap-3 sm:grid-cols-3']">
            <FieldInput v-model="draftOf(key).input" type="number" :label="text('prices.input')" />
            <FieldInput v-model="draftOf(key).cachedInput" type="number" :label="text('prices.cached')" />
            <FieldInput v-model="draftOf(key).output" type="number" :label="text('prices.output')" />
          </div>
        </fieldset>
        <div :class="['flex items-center gap-3']">
          <Button type="submit" :loading="saving">
            {{ text('prices.save') }}
          </Button>
          <span v-if="saveResult && !saveResult.error" role="status" :class="['text-sm']">{{ text('prices.saved') }}</span>
        </div>
        <Alert v-if="saveResult?.error" type="error">
          <template #title>
            {{ text('prices.save-error') }}
          </template>
          <template #content>
            {{ saveResult.error }}
          </template>
        </Alert>
      </div>
    </form>
  </div>
</template>

<route lang="yaml">
meta:
  layout: settings
  titleKey: tamagotchi.settings.pages.system.usage.title
  subtitleKey: settings.title
  stageTransition:
    name: slide
</route>
