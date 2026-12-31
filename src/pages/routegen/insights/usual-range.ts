import { t } from '@lingui/core/macro'
import { useMemo } from 'react'
import {
  Granularity,
  type InsightQuerySpec,
  InsightType,
  type QueryResponse,
  type TrendsUsualRange,
  type UsualRangePoint,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { tsToDate } from '@/lib/timestamp'
import type { Analysis } from './analysis'
import type { BandRange, ChartBand, ChartPoint } from './charts'
import type { ViewMode } from './constants'
import { bandOver } from './helpers'
import { wholeBuckets } from './trend'

/** What a query lacks to have a usual range, by the server's rule: it is said of one line. Null where it can. */
export const usualRangeNeeds = ({ insightType, session, events, breakdowns, formulas }: InsightQuerySpec) => {
  // A row of any event can be saved with a line for each kind.
  const isWhole = events.every(({ event, combineKinds }) => event?.kind || combineKinds) && breakdowns.length === 0
  if (formulas.length > 0) {
    const isOneLine = isWhole && formulas.length === 1 && events.every(({ hidden }) => hidden)
    return isOneLine ? null : t`Needs one formula, every event hidden and no breakdown`
  }
  const isOneLine = isWhole && insightType === InsightType.TRENDS && (session || events.length === 1)
  return isOneLine ? null : t`Needs one event and no breakdown`
}

const USUAL_BY: ReadonlySet<Granularity> = new Set([Granularity.HOUR, Granularity.DAY, Granularity.WEEK])
const drawsLine = (view: ViewMode) => view === 'line' || view === 'area'

/** Why a chart can't show its usual range, or null where it can. */
export const usualRangeBlockedReason = ({
  spec,
  view,
  granularity,
  rolling,
  runningTotal,
}: Pick<Analysis, 'rolling' | 'runningTotal'> & {
  spec: InsightQuerySpec | undefined
  view: ViewMode
  granularity: Granularity
}) => {
  if (!drawsLine(view)) return t`Needs a line or area chart`
  const needs = spec ? usualRangeNeeds(spec) : t`Needs one event and no breakdown`
  if (needs) return needs
  if (rolling || runningTotal) return t`Not with an average or a running total`
  return USUAL_BY.has(granularity) ? null : t`Only by hour, day or week`
}

/** What is usual for each bucket, by its start in ms. */
export const rangesByStart = (points: readonly UsualRangePoint[]): ReadonlyMap<number, BandRange> =>
  new Map(
    points.flatMap(({ time, low, high }) => {
      const start = tsToDate(time)
      return start ? [[start.getTime(), { low, high }] as const] : []
    }),
  )

/** The band of a chart, and what the line under it says of the band or of why there is none. */
export type ChartUsual = { band?: ChartBand; caption: string; hint?: string }

const bandHint = (granularity: Granularity) => {
  if (granularity === Granularity.HOUR) {
    return t`What the same hour on the days before leads you to expect, weekdays and weekends apart. About 9 in 10 hours fall inside.`
  }
  if (granularity === Granularity.WEEK) {
    return t`What the eight weeks before each week lead you to expect. About 9 in 10 weeks fall inside.`
  }
  return t`What the four weeks before each day lead you to expect, weekdays and weekends apart. About 9 in 10 days fall inside.`
}

/** `points` are the line's own values, NaN where it has none. The server gives a range only to whole buckets. */
export const chartUsual = (
  answer: TrendsUsualRange | undefined,
  points: readonly ChartPoint[],
  {
    granularity: picked,
    timeZone,
    range,
  }: { granularity: Granularity; timeZone: string; range: TimeRange | undefined },
): ChartUsual => {
  // A shared dashboard hands down an unset one until somebody picks, and the server draws days for it.
  const granularity = picked || Granularity.DAY
  if (!USUAL_BY.has(granularity)) return { caption: t`The usual range works by hour, day or week` }
  if (!answer) return { caption: t`This server can't work out the usual range yet` }
  if (answer.failed) return { caption: t`Couldn't work out the usual range` }

  const isWeekly = granularity === Granularity.WEEK
  const usual = rangesByStart(answer.points)
  const ranges = bandOver(points, usual)
  const whole = wholeBuckets(points, granularity, timeZone, range)
  if (!ranges) {
    if (whole.length < 2) return { caption: t`Pick a longer time to see the usual range` }
    return {
      caption: isWeekly
        ? t`No usual range yet: it takes 6 weeks of data`
        : t`No usual range yet: it takes 14 days of data`,
    }
  }

  const first = whole.filter(({ values }) => !Number.isNaN(values[0])).slice(0, 2)
  const startsLate = first.every(({ date }) => !usual.has(date.getTime()))
  let caption = t`Shaded band is the usual range`
  if (startsLate) {
    caption = isWeekly
      ? t`Shaded band is the usual range, after the first 6 weeks`
      : t`Shaded band is the usual range, after the first 14 days`
  }
  return { band: { label: t`Usual`, ranges }, caption, hint: bandHint(granularity) }
}

/**
 * The same of an answer, or undefined where its range isn't that of the line on screen. `answered` is the spec it came
 * from and `wanted` the one on screen, whose box can be unticked and whose formula can be rewritten since. Kept from
 * render to render, as the chart starts over with each new band.
 */
export const useChartUsual = ({
  answered,
  wanted,
  result,
  points,
  view,
  rolling,
  runningTotal,
  granularity,
  timeZone,
  range,
}: Pick<Analysis, 'rolling' | 'runningTotal'> & {
  answered: InsightQuerySpec | undefined
  wanted: InsightQuerySpec | undefined
  result: QueryResponse['result']
  points: readonly ChartPoint[]
  view: ViewMode
  granularity: Granularity
  timeZone: string
  range: TimeRange | undefined
}) => {
  const isOfLine =
    answered?.includeUsualRange &&
    wanted?.includeUsualRange &&
    answered.formulas[0]?.expression === wanted.formulas[0]?.expression
  const isDrawn = isOfLine && drawsLine(view) && !rolling && !runningTotal
  return useMemo(
    () =>
      isDrawn && result.case === 'trends'
        ? chartUsual(result.value.usualRange, points, { granularity, timeZone, range })
        : undefined,
    [isDrawn, result, points, granularity, timeZone, range],
  )
}
