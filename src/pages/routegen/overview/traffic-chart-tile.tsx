import { useAtomValue } from 'jotai'
import { useCallback, useMemo, useState } from 'react'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { toHex } from '@/lib/color/oklch'
import { seriesColor } from '@/theme/data-palette'
import { type CompareTo, compareOffsetText, lineCompareTo, noDataText } from '../dashboards/compare-query'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { COMPARE_CAPTIONS, type CompareCaption } from '../insights/content'
import { OverviewTileShell } from './overview-tile-shell'

type Props = {
  statLabel: string
  navName: string
  query: QueryRequest
  range: TimeRange
  granularity: Granularity
  queryKeyPrefix: string
  compareTo: CompareTo
}

const compareText = (compareTo: Exclude<CompareTo, 'off'>, caption: CompareCaption) => {
  if (compareTo === 'prior') return COMPARE_CAPTIONS[caption].toLowerCase()
  return caption === 'empty' ? noDataText(compareTo) : `dashed line is ${compareOffsetText(compareTo)} earlier`
}

// Its own component so the compare caption's state flip re-renders this tile alone, held one level
// up it also re-rendered the six stat tiles, both breakdown panels and the MapLibre map beside it.
export const TrafficChartTile = ({
  statLabel,
  navName,
  query,
  range,
  granularity,
  queryKeyPrefix,
  compareTo,
}: Props) => {
  // The chart reports what its caption says, a line it drew or a window with no data; the caption rides
  // the shell's own footer rather than stacking under the chart as a second faint line.
  const [reported, setReported] = useState<{ request: object; caption: CompareCaption }>()
  // The selected stat tile's blue: page_view's own colour is fitted duller than it on light.
  const chartOne = useAtomValue(compiledThemeAtom).tokens['chart-1']
  const color = useMemo(() => seriesColor(toHex(chartOne)), [chartOne])
  const lineTo = lineCompareTo(compareTo, granularity)
  const request = useMemo(() => ({ query, range, granularity, lineTo }), [query, range, granularity, lineTo])
  const reportCaption = useCallback(
    (caption: CompareCaption | undefined) => setReported(caption && { request, caption }),
    [request],
  )
  // Matched to the request: the chart reports a replaced comparison gone a render later.
  const caption = lineTo !== 'off' && reported?.request === request ? ` · ${compareText(lineTo, reported.caption)}` : ''

  return (
    <OverviewTileShell
      title={statLabel}
      footer={`via ${navName}${caption}`}
      contentClassName="flex flex-col"
      className="h-[420px]"
    >
      <div className="min-h-0 flex-1">
        <DashboardInsightContent
          query={query}
          defaultTimeRange={undefined}
          timeRangeOverride={range}
          granularityOverride={granularity}
          viewMode={DashboardTileViewMode.AREA}
          queryKeyPrefix={queryKeyPrefix}
          compareTo={lineTo}
          onComparisonCaption={reportCaption}
          compact
          lightMetrics
          hideSummary
          seriesLabel={statLabel}
          seriesColor={color}
        />
      </div>
    </OverviewTileShell>
  )
}
