import { t } from '@lingui/core/macro'
import { sum } from 'd3-array'
import { memo, useMemo } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { formatEvents } from '@/lib/billing'
import type { SeriesColor } from '@/lib/event-colors'
import { BarChart, type ChartPoint } from '../../insights/charts'
import type { OpenEnd } from '../../insights/still-counting'
import type { UsageBucket } from './usage-buckets'
import { periodLabels, type UsageGranularity, type UsageSeries } from './usage-helpers'

// By day no bar is paler. Said to the chart, so that those of a longer bucket grow in with the others: without a place of
// their own beforehand they stand there at once.
const NONE_OPEN: OpenEnd = { dates: [], from: Number.POSITIVE_INFINITY, to: new Date(0), endOf: () => new Date(0) }

/** The events of each project, stacked: a bar for each of `buckets`, or for each day without them. */
export const UsageChart = memo(function UsageChart({
  series: { names, points, openEnd },
  colors,
  granularity,
  buckets,
}: {
  series: UsageSeries
  colors: SeriesColor[]
  granularity: UsageGranularity
  buckets?: readonly UsageBucket[]
}) {
  const labels = useMemo(
    () => (buckets && granularity === 'period' ? periodLabels(buckets) : undefined),
    [buckets, granularity],
  )
  const hover = useMemo(
    () => ({
      rows: (index: number) => {
        // The box can still be over a bar of the answer before this one.
        const point: ChartPoint | undefined = points[index]
        if (!point || point.pending || names.length < 2) return []
        return [{ label: t`Total`, value: formatEvents(sum(point.values)) }]
      },
    }),
    [names, points],
  )
  return (
    <BarChart
      data={points}
      seriesNames={names}
      seriesColors={colors}
      granularity={buckets ? Granularity.MONTH : Granularity.DAY}
      timeZone="UTC"
      stacked
      end={openEnd ?? NONE_OPEN}
      hover={hover}
      dateLabels={labels}
      // With six projects or more the box reaches down to the date, which would lie over its total.
      className="h-70 w-full [&_[data-date-pill]]:z-40"
    />
  )
})
