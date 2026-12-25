import { clone, create } from '@bufbuild/protobuf'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import {
  Granularity,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  type UsualRangePoint,
  type UsualRangeResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { alignRangeStart } from '@/lib/granularity'
import { toProtoTimeRange, tsToDate } from '@/lib/timestamp'
import { floorToZoneBucket } from '@/lib/timezone'
import type { BandRange } from '../insights/charts'
import { fmtInZone } from '../insights/charts/helpers'
import { formatTrafficStatValue, type TrafficStatId } from './traffic-queries'

// The server's rule. Last 24 hours starts on a whole hour, so it can take 25.
export const USUAL_MAX_MS = 25 * 3_600_000

export const USUAL_EXPLAINED =
  'Usual compares the same hours on similar days of the last 4 weeks: weekdays with weekdays, weekends with weekends. ' +
  'The number is the middle one. The band runs from the lowest to the highest, hour by hour. ' +
  'Where it can, it leaves out hours that were far busier or quieter than usual.'

// The chart's window, as far as now: a day picked in the calendar ends at 23:59:59.999, and sent as it is, it would
// compare today so far with whole days.
export const usualWindow = (range: TimeRange, granularity: Granularity, timeZone: string): TimeRange | undefined => {
  if (granularity !== Granularity.HOUR) return undefined
  const from = alignRangeStart(range, granularity, timeZone)
  const to = new Date(Math.min(range.to.getTime(), Date.now()))
  const length = to.getTime() - from.getTime()
  return length > 0 && length <= USUAL_MAX_MS ? { from, to } : undefined
}

export const usualRangeQuery = (chart: QueryRequest, window: TimeRange) => {
  const query = clone(QueryRequestSchema, chart)
  if (query.spec) query.spec.insightType = InsightType.USUAL_RANGE
  query.granularity = Granularity.HOUR
  query.timeRange = create(TimeRangeSchema, toProtoTimeRange(window))
  return query
}

export const usualHours = (points: readonly UsualRangePoint[]): ReadonlyMap<number, BandRange> =>
  new Map(
    points.flatMap(({ time, low, high }) => {
      const start = tsToDate(time)
      return start ? [[start.getTime(), { low, high }] as const] : []
    }),
  )

// Named only for the project's day so far: from any other start, "by 15:20" would read as since midnight.
const byClock = ({ from, to }: TimeRange, timeZone: string) => {
  // A day picked in the calendar ends 1 ms before the next one starts.
  const end = new Date(to.getTime() + 1)
  if (floorToZoneBucket(end, Granularity.DAY, timeZone).getTime() !== from.getTime()) return ''
  return ` by ${fmtInZone(end, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
}

export const usualSentence = (
  result: UsualRangeResult,
  stat: { id: TrafficStatId; label: string },
  window: TimeRange,
  timeZone: string,
) => {
  const usual = Math.round(Number(result.usualTotal.toPrecision(2)))
  // The server leaves it out where it can't say, and then it reads as 0.
  if (usual === 0) return undefined
  const plural = stat.label.toLowerCase()
  const counted = result.total === 1 ? plural.replace(/s$/, '') : plural
  const count = formatTrafficStatValue(stat.id, result.total)
  return `${count} ${counted}${byClock(window, timeZone)}, usually about ${formatTrafficStatValue(stat.id, usual)}`
}
