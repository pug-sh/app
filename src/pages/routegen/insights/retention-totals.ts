import { equals } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  type RetentionResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter, propertySource } from '@/components/event-filters/filter-model'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { ADDED_UP, isIncompleteNumericAggregation } from './constants'
import { isChosen } from './event-rows'
import { columnsHint, type RetentionDays } from './retention-days'

const { CAME_BACK, RETURN_ON_SPEND } = RetentionMeasure

type Asked = Partial<Pick<InsightQuerySpec, 'insightType' | 'retentionMeasure' | 'retentionRollingDays'>> & {
  retentionDayRanges?: readonly unknown[]
}

/**
 * Whether the answer of a retention has a value for each column, by position. Only that of who came back in each bucket
 * has points, with gaps between them. Where there are values, the filters of the whole chart choose people by their
 * first event, and look at no other.
 */
export const hasValues = (spec: Asked | undefined) => {
  if (spec?.insightType !== InsightType.RETENTION) return false
  if (spec.retentionRollingDays || spec.retentionDayRanges?.length) return true
  return !!spec.retentionMeasure && spec.retentionMeasure !== CAME_BACK
}

/**
 * Whether the event that people start with is a return itself, so that at the start everybody is back. The server looks
 * for the second event from the first one on, that one included, and puts an "and" between the filters of an event.
 */
export const startIsReturn = (spec: InsightQuerySpec | undefined) => {
  const [first, second = first] = spec?.events.map(({ event }) => event) ?? []
  if (!first || !second) return false
  if (second.kind && second.kind !== first.kind) return false
  return second.filters.every(filter => first.filters.some(other => equals(PropertyFilterSchema, filter, other)))
}

/** Whether a server from before there were values answered. It says who came back in each bucket instead. */
export const isOlderAnswer = (result: RetentionResult, spec: InsightQuerySpec | undefined) =>
  hasValues(spec) && !result.overall

/** How a retention adds its second event up. `undefined` where it says who came back, and for every other chart. */
export const totalsMeasure = (spec: InsightQuerySpec | undefined) => {
  if (spec?.insightType !== InsightType.RETENTION) return undefined
  return ADDED_UP.has(spec.retentionMeasure) ? spec.retentionMeasure : undefined
}

const DAY_HEAD = msg({ context: 'over dates', message: 'Day' })

const ROW_HEADS: Partial<Record<Granularity, MessageDescriptor>> = {
  [Granularity.HOUR]: msg({ context: 'over dates', message: 'Hour' }),
  [Granularity.WEEK]: msg({ context: 'over dates', message: 'Week' }),
  [Granularity.MONTH]: msg({ context: 'over dates', message: 'Month' }),
}

/**
 * What stands over the dates that people started on, in every table of a retention and in its file, and over the bars of
 * New and lost in its own.
 */
export const rowHead = (granularity: Granularity) => i18n._(ROW_HEADS[granularity] ?? DAY_HEAD)

// How many hours, days, weeks or months after the first each column stands for, the most telling first. The highest is
// how long the server follows a person.
const COLUMNS: Partial<Record<Granularity, number[]>> = {
  [Granularity.HOUR]: [0, 48, 1, 24, 6, 12, 3, 2, 36, 18, 4, 8, 5, 7],
  [Granularity.DAY]: [0, 90, 7, 30, 1, 60, 3, 14, 2, 21, 45, 6, 5, 4],
  [Granularity.WEEK]: [0, 52, 4, 12, 1, 26, 2, 8, 39, 3, 16, 6, 5, 7],
  [Granularity.MONTH]: [0, 24, 1, 6, 12, 3, 2, 18, 9, 4, 5, 8, 7],
}

/** Every column that a table can have, the most telling first. */
export const columnOrder = (granularity: Granularity) => COLUMNS[granularity] ?? [0]

/** The columns of a table whose longest row has this many values. */
export const totalsColumns = (granularity: Granularity, count: number) =>
  columnOrder(granularity)
    .filter(n => n === 0 || n < count)
    .toSorted((a, b) => a - b)

/** The room each column but the last needs on paper: its own, and that of those that say more. The last one stays. */
export const roomNeeded = (
  order: readonly number[],
  widths: ReadonlyMap<number, number>,
  last = Math.max(...widths.keys()),
) => {
  const needed = new Map<number, number>()
  let room = widths.get(last) ?? 0
  for (const n of order) {
    const width = widths.get(n)
    if (n === last || width === undefined) continue
    room += width
    needed.set(n, room)
  }
  return needed
}

// Whole sentences, since a language can decline the limit in them.
const HINTS: Partial<Record<Granularity, MessageDescriptor>> = {
  [Granularity.HOUR]: msg`The second event counts up to now, at most 48 hours after the start.`,
  [Granularity.DAY]: msg`The second event counts up to now, at most 90 days after the start.`,
  [Granularity.WEEK]: msg`The second event counts up to now, at most 52 weeks after the start.`,
  [Granularity.MONTH]: msg`The second event counts up to now, at most 24 months after the start.`,
}

/** Who is in the chart, where that isn't everybody who does its first event in its dates. */
const startHint = (join: RetentionJoin) => {
  if (join !== RetentionJoin.FIRST_EVER) return undefined
  return t`People start the first time they ever do the first event. “Ever” goes back as far as Pug has your events, so in your first weeks everybody looks new.`
}

/** What a retention of who came back is about, where somebody chose more than its two events. */
export const optionsHint = (join: RetentionJoin, days: RetentionDays) =>
  [startHint(join), columnsHint(days)].filter(Boolean).join(sentenceGap()) || undefined

/**
 * Who is in the chart, and for how long they count. A tile goes by its board's granularity, which can change, so its
 * editor names none.
 */
export const totalsHint = (join: RetentionJoin, days: RetentionDays, granularity = Granularity.UNSPECIFIED) => {
  const limited = HINTS[granularity]
  const upToNow = limited ? i18n._(limited) : t`The second event counts up to now.`
  return [
    startHint(join) ??
      t`People start when they do the first event in the time range, even if it isn't their first time.`,
    days.dayRanges.length === 0 && upToNow,
    columnsHint(days),
  ]
    .filter(Boolean)
    .join(sentenceGap())
}

/** What stands in front of its events, in their order. */
export const totalsRowNames = () => [
  t({ context: 'the event that comes first', message: 'First' }),
  t({ context: 'the event that comes after it', message: 'Then' }),
]

/** What a retention still lacks to be added up: one of its events, the one to divide by, or a property. */
export const totalsMissing = (spec: InsightQuerySpec | undefined) => {
  if (!spec || !totalsMeasure(spec)) return undefined
  const chosen = spec.events.filter(({ event }) => isChosen(event))
  if (chosen.length < 2) return 'events'
  const { aggregation, aggregationProperty } = chosen[1]
  if (isIncompleteNumericAggregation(aggregation, aggregationProperty)) return 'property'
  if (spec.retentionMeasure !== RETURN_ON_SPEND) return undefined
  if (!isChosen(spec.retentionSpend?.event)) return 'spend'
  return spec.retentionSpend?.amountProperty.trim() ? undefined : 'property'
}

// The server counts no less than this as spend, since adding up leaves over a little.
const LEAST_SPEND = 1e-4

/** Whether a row has anything to be divided by. */
export const hasSpend = (spend = 0) => spend > LEAST_SPEND

const MONEY = /^(amount|price|revenue|total|subtotal|value|tax|shipping|discount|fee|cost|spend|refund)(s|es)?$/
const NO_MONEY = /^(quantity|qty|count|number|item|unit|percent|percentage|rate|index)(s|es)?$/

/**
 * Whether a property holds money, by the last word of its name, or the one before "per". `undefined` where that doesn't
 * say. The answer's currency can't tell: it is the event's, and a purchase in dollars has a quantity too.
 */
export const holdsMoney = (property: string) => {
  const words = property.match(/[A-Z]?[a-z]+|[A-Z]+/g)?.map(word => word.toLowerCase()) ?? []
  const per = words.indexOf('per')
  const named = words.at(per > 0 ? per - 1 : -1) ?? ''
  if (MONEY.test(named)) return true
  return NO_MONEY.test(named) ? false : undefined
}

const middle = (ascending: number[]) => {
  const half = ascending.length / 2
  return (ascending[Math.ceil(half) - 1] + ascending[Math.floor(half)]) / 2
}

/**
 * The value for the darkest shade: the highest, or three times the middle row's where that is less, so that one large
 * order doesn't leave every other row pale.
 */
export const shadeTop = (rows: number[][]) => {
  const best = rows.map(row => Math.max(...row)).filter(value => value > 0)
  if (best.length === 0) return 0
  best.sort((a, b) => a - b)
  return Math.min(best[best.length - 1], 3 * middle(best))
}

/**
 * The share for the darkest shade where people came back: the highest, but for those of a twentieth of the people, so
 * that two of two who came back don't leave every other row pale. Nearly everybody is back as they start, so that
 * counts only where nobody came back later.
 */
export const shareTop = (cells: { share: number; people: number; atStart: boolean }[]) => {
  const back = cells.filter(({ share }) => share > 0)
  const later = back.filter(({ atStart }) => !atStart)
  const ranked = (later.length > 0 ? later : back).toSorted((a, b) => b.share - a.share)
  let few = ranked.reduce((sum, { people }) => sum + people, 0) / 20
  for (const { share, people } of ranked) {
    few -= people
    if (few <= 0) return share
  }
  return 0
}

/** The shade of a value among `heatShadesAtom`'s, from 0 for the palest to 100 at the top and past it. */
export const shadeOf = (value: number, top: number) => {
  if (top <= 0 || value <= 0) return 0
  return Math.round(Math.min(1, value / top) * 100)
}

// What adding up leaves over isn't a fall: 0.1 spent by each of three people comes to 0.10000000000000002 a person.
const NOISE = 1e-9

/**
 * Whether a total is lower somewhere than in the column before it. `over` is how many people each is over, for one that
 * more of them can lower as well: such a fall is none.
 */
export const totalsFall = (totals: number[][], over: number[][] = []) =>
  totals.some((row, at) =>
    row.some((value, i) => {
      const joined = over[at]?.[i] > over[at]?.[i - 1]
      return i > 0 && !joined && row[i - 1] - value > NOISE * Math.max(1, Math.abs(value))
    }),
  )

export const CURRENCY = 'currency'

/**
 * The event in one currency. The server reads a code in either case, and a filter goes by the letter. One on what a
 * person has stays: it says who counts.
 */
export const onlyCurrency = (entry: EventFilterEntry, code: string): EventFilterEntry => ({
  ...entry,
  filters: [
    ...entry.filters.filter(({ property, source }) => property !== CURRENCY || source === PropertySource.PROFILE),
    createFilter(CURRENCY, propertySource(CURRENCY), FilterOperator.IN, [code, code.toLowerCase()]),
  ],
})
