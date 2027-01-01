import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { DataPointSchema, Granularity, type TrendSeries } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import { isWholeBucket } from './analysis'
import type { ChartComparison } from './charts/common'
import { drawTrendComparison, drawTrends } from './formula-series'
import { aggregationReadsAsZero, bucketStarts, collapseValues, SERIES_COLLAPSE } from './helpers'
import { periodsDiffer, type RealOrChance } from './real-or-chance'

// A chart's one figure against the earlier period's: by how many percent, and what that is worth where it can be said.
export type PeriodChange = { percent: number; word?: RealOrChance }

// `coveredRange` is what an answer covers. `fillRange` is the same, but missing where an empty bucket reads as no 0.
type Prior = Parameters<typeof drawTrendComparison>[0] & { coveredRange?: TimeRange }
type Current = Parameters<typeof drawTrendComparison>[1] & {
  series: readonly TrendSeries[]
  coveredRange: TimeRange | undefined
}

// The starts of the buckets that a range holds from end to end. They go by the answer's own where it has any: a server
// older than the app starts its weeks on Sunday.
const wholeBuckets = (series: readonly TrendSeries[], range: TimeRange, granularity: Granularity, timeZone: string) => {
  const own = series.flatMap(({ points }) => points.flatMap(({ time }) => (time ? [timestampMs(time)] : [])))
  const first = floorToZoneBucket(range.from, granularity, timeZone).getTime()
  const starts = bucketStarts(own.length > 0 ? own : [first], granularity, timeZone, range)
  return starts.map(ms => new Date(ms)).filter(start => isWholeBucket(start, granularity, timeZone, range))
}

type Drawing = ReturnType<typeof drawTrends>

// Each bucket's own value, NaN for one without.
const valuesOf = ({ tableData }: Drawing) => tableData.map(({ values }) => values[0])

const figureOf = (drawing: Drawing) => {
  const [total] = drawing.totals
  // The server's own total is over the whole range, today included. That is fine for a rate, which doesn't grow with
  // the day, and both ranges are equally long.
  if (total !== undefined) return total
  const collapse = SERIES_COLLAPSE[drawing.aggregations[0]]
  const values = valuesOf(drawing).filter(value => !Number.isNaN(value))
  // The averages of buckets don't make their period's.
  return collapse === 'avg' || values.length === 0 ? Number.NaN : collapseValues(values, collapse)
}

/**
 * Over whole buckets, as many of each period: the current one ends partway through its last, and the earlier one can
 * start a bucket sooner. With those in, a count that never changes would seem to fall.
 */
const changeSince = (prior: Prior, current: Current): PeriodChange | undefined => {
  const { draw, granularity, timeZone } = current
  const earlierRange = prior.coveredRange ?? prior.fillRange
  const periods = [current, { ...prior, coveredRange: earlierRange }].map(({ series, coveredRange }) => ({
    series,
    starts: coveredRange ? wholeBuckets(series, coveredRange, granularity, timeZone) : [],
  }))
  const count = Math.min(...periods.map(({ starts }) => starts.length))
  if (count === 0) return undefined

  const [now, before] = periods.map(({ series, starts }) => {
    const from = starts[starts.length - count]
    const last = starts[starts.length - 1]
    const to = nextZoneBucket(last, granularity, timeZone) ?? last
    const within = series.map(entry => {
      const points = entry.points.filter(({ time }) => time && timestampDate(time) >= from && timestampDate(time) < to)
      // A count without any is 0 in every bucket, and it takes one point to have buckets at all.
      if (points.length === 0 && aggregationReadsAsZero(draw.aggregationFor(entry))) {
        points.push(create(DataPointSchema, { time: timestampFromDate(from), value: 0 }))
      }
      return { ...entry, points }
    })
    return drawTrends(within, draw, granularity, timeZone, { from, to })
  })

  const earlier = figureOf(before)
  const percent = (100 * (figureOf(now) - earlier)) / Math.abs(earlier)
  if (!Number.isFinite(percent)) return undefined
  // Printed as 0.0%.
  if (Math.abs(percent) < 0.05) return { percent: 0 }
  if (granularity !== Granularity.DAY) return { percent }
  return { percent, word: periodsDiffer(valuesOf(now), valuesOf(before), percent > 0) }
}

/** The earlier period as a dashed line, with the change since. */
export const compareWithPrior = (prior: Prior, current: Current): ChartComparison | undefined => {
  const line = drawTrendComparison(prior, current)
  return line && { ...line, change: changeSince(prior, current) }
}
