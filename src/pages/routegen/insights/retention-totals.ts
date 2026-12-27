import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter, propertySource } from '@/components/event-filters/filter-model'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { i18n } from '@/lib/language'
import { isIncompleteNumericAggregation } from './constants'

const { UNSPECIFIED, PER_PERSON, TOTAL } = RetentionMeasure

/** How a retention adds its second event up. `undefined` where it says who came back, and for every other chart. */
export const totalsMeasure = (spec: InsightQuerySpec | undefined) => {
  if (spec?.insightType !== InsightType.RETENTION) return undefined
  const { retentionMeasure, events } = spec
  if (retentionMeasure === PER_PERSON || retentionMeasure === TOTAL) return retentionMeasure
  // As the server reads a sum without one.
  const sums = retentionMeasure === UNSPECIFIED && events[1]?.aggregation === AggregationType.SUM
  return sums ? PER_PERSON : undefined
}

// How many hours, days, weeks or months after the first each column stands for, the most telling first. The highest is
// how long the server follows a person.
const COLUMNS: Partial<Record<Granularity, number[]>> = {
  [Granularity.HOUR]: [0, 48, 1, 24, 6, 12, 3, 2, 36, 18, 4, 8, 5, 7],
  [Granularity.DAY]: [0, 90, 7, 30, 1, 60, 3, 14, 2, 21, 45, 6, 5, 4],
  [Granularity.WEEK]: [0, 52, 4, 12, 1, 26, 2, 8, 39, 3, 16, 6, 5, 7],
  [Granularity.MONTH]: [0, 24, 1, 6, 12, 3, 2, 18, 9, 4, 5, 8, 7],
}

/** The columns of a table whose longest row has this many values. */
export const totalsColumns = (granularity: Granularity, count: number) =>
  (COLUMNS[granularity] ?? [0]).filter(n => n === 0 || n < count).toSorted((a, b) => a - b)

/**
 * How much room each column needs beside the names to be printed: paper has no scrollbar, so a column needs its own and that
 * of the columns that say more. `widths` has what each of them takes. Without the last one, which always stays: it counts
 * all that came before it.
 */
export const roomNeeded = (granularity: Granularity, widths: ReadonlyMap<number, number>) => {
  const last = Math.max(...widths.keys())
  const needed = new Map<number, number>()
  let room = widths.get(last) ?? 0
  for (const n of COLUMNS[granularity] ?? []) {
    const width = widths.get(n)
    if (n === last || width === undefined) continue
    room += width
    needed.set(n, room)
  }
  return needed
}

// Whole sentences, since a language can decline the limit in them.
const HINTS: Partial<Record<Granularity, MessageDescriptor>> = {
  [Granularity.HOUR]: msg`People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most 48 hours after the start.`,
  [Granularity.DAY]: msg`People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most 90 days after the start.`,
  [Granularity.WEEK]: msg`People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most 52 weeks after the start.`,
  [Granularity.MONTH]: msg`People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most 24 months after the start.`,
}

/** Who is in the chart, and for how long they count. A tile's editor doesn't know the granularity it is drawn in. */
export const totalsHint = (granularity = Granularity.UNSPECIFIED) => {
  const limited = HINTS[granularity]
  if (limited) return i18n._(limited)
  return t`People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now.`
}

/** What stands in front of its events, in their order. */
export const totalsRowNames = () => [
  t({ context: 'the event that comes first', message: 'First' }),
  t({ context: 'the event that comes after it', message: 'Then' }),
]

/** What a retention still lacks to be added up: one of its events, or the property. */
export const totalsMissing = (spec: InsightQuerySpec | undefined) => {
  if (!spec || !totalsMeasure(spec)) return undefined
  const chosen = spec.events.filter(({ event }) => event?.kind || event?.filters.length)
  if (chosen.length < 2) return 'events'
  const { aggregation, aggregationProperty } = chosen[1]
  return isIncompleteNumericAggregation(aggregation, aggregationProperty) ? 'property' : undefined
}

const MONEY = /^(amount|price|revenue|total|subtotal|value|tax|shipping|discount|fee|cost|refund)(s|es)?$/
const NO_MONEY = /^(quantity|qty|count|number|item|unit|percent|percentage|rate|index)(s|es)?$/

/**
 * Whether a property holds money, by the last word of its name. `undefined` where that doesn't say. The answer's
 * currency can't tell: it is the event's, and a purchase in dollars has a quantity too.
 */
export const holdsMoney = (property: string) => {
  const last =
    property
      .match(/[A-Z]?[a-z]+|[A-Z]+/g)
      ?.at(-1)
      ?.toLowerCase() ?? ''
  if (MONEY.test(last)) return true
  return NO_MONEY.test(last) ? false : undefined
}

const SHADES = 7

const middle = (ascending: number[]) => {
  const half = ascending.length / 2
  return (ascending[Math.ceil(half) - 1] + ascending[Math.floor(half)]) / 2
}

/**
 * The value that takes the darkest shade: the highest, or three times the middle row's highest where that is less. A
 * sum has no top, so one large order would otherwise leave every other row in the palest. Rows that brought nothing
 * don't count for the middle.
 */
export const shadeTop = (rows: number[][]) => {
  const best = rows.map(row => Math.max(...row)).filter(value => value > 0)
  if (best.length === 0) return 0
  best.sort((a, b) => a - b)
  return Math.min(best[best.length - 1], 3 * middle(best))
}

/** The step of the theme's heat ramp for a value, from 1 to 7. */
export const shadeOf = (value: number, top: number) => {
  if (top <= 0 || value <= 0) return 1
  return 1 + Math.min(SHADES - 1, Math.floor((value / top) * SHADES))
}

// What adding up leaves over isn't a fall: 9.99 spent by each of three people comes to 9.990000000000002 a person.
const NOISE = 1e-9

/** Whether a total is lower somewhere than in the column before it. */
export const totalsFall = (totals: number[][]) =>
  totals.some(row => row.some((value, i) => i > 0 && row[i - 1] - value > NOISE * Math.max(1, Math.abs(value))))

const CURRENCY = 'currency'

/** The event in one currency. The server reads a code in either case, and a filter goes by the letter. */
export const onlyCurrency = (entry: EventFilterEntry, code: string): EventFilterEntry => ({
  ...entry,
  filters: [
    ...entry.filters.filter(({ property }) => property !== CURRENCY),
    createFilter(CURRENCY, propertySource(CURRENCY), FilterOperator.IN, [code, code.toLowerCase()]),
  ],
})
