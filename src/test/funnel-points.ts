import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { sum } from 'd3-array'
import {
  FunnelResultSchema,
  type FunnelSeriesSchema,
  Granularity,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { NameOf } from '@/lib/saved-events'
import { tsToDate } from '@/lib/timestamp'
import { civilToInstant } from '@/lib/timezone'
import { overTimeOf } from '@/pages/routegen/insights/funnel-points'
import { answeredRange } from '@/pages/routegen/insights/helpers'
import type { Counted } from '@/pages/routegen/insights/still-counting'

export const KINDS = ['app_open', 'purchase']

/** So many midnights in a row, in a project's zone. */
export const daysFrom = (first: string, count: number, timeZone = 'UTC') => {
  const [year, month, day] = first.split('-').map(Number)
  const midnight = { hour: 0, minute: 0, second: 0, ms: 0 }
  return Array.from({ length: count }, (_, i) => civilToInstant({ year, month, day: day + i, ...midnight }, timeZone))
}

export const repeat = (count: number, bucket: string) => Array.from({ length: count }, () => bucket).join(' ')

type Said = {
  // In hours.
  limit?: number
  kinds?: string[]
  // What the funnel itself has, where that isn't what its buckets come to: "250/78", each person once.
  once?: string
  // The step that splits it, where that isn't the first, and how many started and never got there.
  splitStep?: number
  never?: number
}

/**
 * What a server answers to a funnel over time. The text of each part has one entry for each start: "300/90" for 300 who
 * started then and 90 of them who finished, with a + where more of them still can, and "-" for a bucket that nobody
 * started in.
 */
export const pointsAnswer = (
  parts: Record<string, string>,
  starts: readonly Date[],
  { limit = 7 * 24, kinds = KINDS, once, splitStep = 1, never }: Said = {},
) => {
  const stepsOf = (totalOf: (step: number) => number) =>
    kinds.map((eventKind, i) => ({ eventKind, total: totalOf(i + 1) }))
  const series = Object.entries(parts).map(([country, buckets]): MessageInitShape<typeof FunnelSeriesSchema> => {
    const points = buckets.split(' ').flatMap((bucket, i) => {
      const [, started, converted, more] = bucket.match(/^(\d+)\/(\d+)(\+?)$/) ?? []
      if (started === undefined) return []
      const [startedCount, convertedCount] = [BigInt(started), BigInt(converted)]
      return [{ time: timestampFromDate(starts[i]), startedCount, convertedCount, stillCounting: more === '+' }]
    })
    const [started, converted] = once?.split('/').map(Number) ?? [
      sum(points, point => Number(point.startedCount)),
      sum(points, point => Number(point.convertedCount)),
    ]
    return {
      breakdown: country ? { $country: country } : {},
      // Everybody in a part got to the step that splits it.
      steps: stepsOf(step => (step <= splitStep ? started : converted)),
      points,
    }
  })
  if (never !== undefined) {
    series.push({ beforeBreakdownStep: true, steps: stepsOf(step => (step < splitStep ? never : 0)) })
  }
  return create(FunnelResultSchema, {
    conversionWindow: { seconds: BigInt(limit * 3600) },
    breakdownStep: splitStep > 1 ? splitStep : 0,
    series,
  })
}

const [HOUR_MS, DAY_MS] = [3_600_000, 86_400_000]

/**
 * What a server answers to a funnel by day, in UTC: with a limit that fits the dates where nobody picked one, and a
 * point for each day if it is asked for them. Of 300 who start on a day 90 finish, or 60 so far.
 */
export const answerByDay = ({ spec, timeRange }: QueryRequest) => {
  const [from, to] = [timeRange?.from, timeRange?.to].map(time => tsToDate(time)?.getTime() ?? Number.NaN)
  const fitted = to - from < 14 * DAY_MS - HOUR_MS ? DAY_MS : 7 * DAY_MS
  const limitMs = spec?.conversionWindow ? Number(spec.conversionWindow.seconds) * 1000 : fitted
  const starts = daysFrom(new Date(from).toISOString().slice(0, 10), Math.ceil((to - from) / DAY_MS))
  const isOpen = (start: Date) => start.getTime() + DAY_MS + limitMs > Date.now()
  const days = starts.map(start => (isOpen(start) ? '300/60+' : '300/90')).join(' ')
  const parts: Record<string, string> = spec?.breakdowns.length ? { DE: days, IN: days } : { '': days }
  const kinds = spec?.events.map(({ event }) => event?.kind ?? '')
  const splitStep = spec?.breakdownStep || 1
  const value = pointsAnswer(parts, starts, { limit: limitMs / HOUR_MS, kinds, splitStep })
  if (!spec?.includePoints) {
    value.conversionWindow = undefined
    for (const series of value.series) series.points = []
  }
  return create(QueryResponseSchema, { result: { case: 'funnel', value } })
}

type Asked = Said & { granularity?: Granularity; timeZone?: string; counted?: Counted; nameOf?: NameOf }

/** The same as the chart takes it. Buckets without parts are those of everybody. */
export const overTimeFrom = (
  parts: Record<string, string> | string,
  starts: readonly Date[],
  {
    granularity = Granularity.DAY,
    timeZone = 'UTC',
    counted,
    kinds = KINDS,
    nameOf = kind => kind,
    ...said
  }: Asked = {},
) => {
  const result = pointsAnswer(typeof parts === 'string' ? { '': parts } : parts, starts, { ...said, kinds })
  const range = counted && answeredRange(counted.range, counted.at)
  const overTime = overTimeOf(result, { kinds, nameOf, granularity, timeZone, range, counted })
  if (!overTime) throw new Error('no answer over time')
  return overTime
}
