import { useLocationProperty } from 'wouter/use-browser-location'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { BREAKDOWN_RESPONSE_LIMIT, filterQuerySearch, INCLUDE_BOTS_PARAM } from '@/hooks/use-filter-query-params'
import { eventKinds } from '@/lib/chart-query-label'
import { autoGranularity, clampRange } from '@/lib/granularity'
import { limitViolation, QUERY_LIMITS } from '@/lib/query-limits'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import { parseSpec } from '@/pages/routegen/dashboards/query'
import { DAY_MS, HOUR_MS, noteSpan } from '@/pages/routegen/insights/charts/note-ranges'
import { eventEntryCap } from '@/pages/routegen/insights/constants'

const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP } = InsightType

// The insights page's URL query (`?<this>`) that draws a chart's query over a range.
export const insightsSearchFromSpec = (
  spec: InsightQuerySpec,
  range: { from: Date; to: Date },
  granularity: Granularity,
) => {
  const { eventEntries, topK, map, includeBots, ...state } = parseSpec(spec)
  const search = filterQuerySearch(new URL(window.location.origin), {
    ...state,
    eventFilters: eventEntries,
    topK: state.insightType === TOP_K ? topK : undefined,
    map: state.insightType === MAP ? map : undefined,
    timeRange: range,
    granularity,
  })
  const params = new URLSearchParams(search)
  if (includeBots) params.set(INCLUDE_BOTS_PARAM, '1')
  return params.toString()
}

const isEither = (operator: LogicalOperator, joined: unknown[]) => operator === LogicalOperator.OR && joined.length > 1

// Whether the insights page has controls for all of a chart's query. Where it hasn't, it would draw other numbers.
const drawnByInsights = (spec: InsightQuerySpec) => {
  const groups = spec.filterGroups.filter(({ filters }) => filters.length > 0)
  const anyOf = groups.some(({ operator, filters }) => isEither(operator, filters))
  if (spec.session || spec.conversionWindow || anyOf || isEither(spec.filterGroupsOperator, groups)) return false
  // It keeps as many split values as it always does.
  if (spec.breakdowns.length > 0 && spec.breakdownLimit !== BREAKDOWN_RESPONSE_LIMIT) return false
  const { eventEntries, propFilters } = parseSpec(spec)
  // It keeps only the first events its kind of chart takes.
  const eventCap = eventEntryCap(spec.insightType)
  if (eventCap !== undefined && eventEntries.length > eventCap) return false
  // It writes every group's filters as one, which takes only so many.
  const filterCap = QUERY_LIMITS.groupFilters
  if (filterCap !== undefined && propFilters.length > filterCap) return false
  if ([USER_FLOW, TOP_K, MAP].includes(spec.insightType)) return true
  // These have a row for each event, and none for every event at once.
  return [TRENDS, FUNNEL, RETENTION].includes(spec.insightType) && eventKinds(spec).length > 0
}

// The least that a note's chart has on either side of it, in buckets, and how long those are at most.
const BUCKETS_AROUND = 3
const BUCKET_MS: Partial<Record<Granularity, number>> = {
  [Granularity.HOUR]: HOUR_MS,
  [Granularity.DAY]: DAY_MS,
  [Granularity.WEEK]: 7 * DAY_MS,
  [Granularity.MONTH]: 31 * DAY_MS,
}

// The window that a note's chart opens with: whole buckets of the project's zone, with a tenth of a range's length on
// either side of it, or three buckets where those are longer. It ends with the bucket that has begun, unless the note
// is later still.
const windowAround = (note: Annotation, timeZone: string) => {
  const now = new Date()
  const { start, end } = noteSpan(note, now)
  const length = end.getTime() - start.getTime()
  // A range is over at its end, which can be the start of a bucket it has no part of.
  const last = length === 0 ? start.getTime() : end.getTime() - 1

  const widened = (by: number) => ({ from: new Date(start.getTime() - by), to: new Date(last + by) })
  const granularity = length === 0 ? Granularity.DAY : autoGranularity(widened(length / 10))
  const { from, to } = widened(Math.max(length / 10, BUCKETS_AROUND * (BUCKET_MS[granularity] ?? 0)))

  const until = Math.min(to.getTime(), Math.max(last, now.getTime()))
  const lastBucket = floorToZoneBucket(new Date(until), granularity, timeZone)
  const after = nextZoneBucket(lastBucket, granularity, timeZone) ?? lastBucket
  const whole = { from: floorToZoneBucket(from, granularity, timeZone), to: new Date(after.getTime() - 1) }
  return { range: clampRange(whole) ?? whole, granularity }
}

// The insights page with the chart that a note was written on, around the note. None for a note without a chart, or
// with one which that page can't draw.
export const noteChartHref = (note: Annotation, timeZone: string) => {
  const { chartQuery } = note
  if (!chartQuery) return undefined
  const { range, granularity } = windowAround(note, timeZone)
  return chartHref(chartQuery, range, granularity)
}

// The insights page drawing a chart's query, or none where that page would draw other numbers. Nor is there one for a
// chart over a limit, which runs nowhere: its tile says so by the same check.
export const chartHref = (spec: InsightQuerySpec, range: { from: Date; to: Date }, granularity: Granularity) => {
  if (!drawnByInsights(spec) || limitViolation(InsightQuerySpecSchema, spec)) return undefined
  return `/insights?${insightsSearchFromSpec(spec, range, granularity)}`
}

// The insights page reads its URL only as it mounts. So a link to a chart gives its entry in the history a key, and the
// page mounts anew when that changes: for a chart opened from the page itself, and for the way back.
export const chartEntry = () => ({ openedChart: Date.now() })
export const useOpenedChart = (): number | undefined => useLocationProperty(() => window.history.state?.openedChart)
