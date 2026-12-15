import { useAtomValue } from 'jotai'
import { useCallback, useMemo, useState } from 'react'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { toHex } from '@/lib/color/oklch'
import { seriesColor } from '@/theme/data-palette'
import { type CompareTo, compareOffsetText, lineCompareTo } from '../dashboards/compare-query'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { COMPARE_CAPTION } from '../insights/content'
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

const compareCaption = (compareTo: Exclude<CompareTo, 'off'>) =>
  compareTo === 'prior' ? COMPARE_CAPTION.toLowerCase() : `dashed line is ${compareOffsetText(compareTo)} earlier`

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
  // The chart reports whether it drew the dashed series; the caption rides the shell's own footer
  // rather than stacking under the chart as a second faint line.
  const [drawnTo, setDrawnTo] = useState<CompareTo>()
  // The selected stat tile's blue: page_view's own colour is fitted duller than it on light.
  const chartOne = useAtomValue(compiledThemeAtom).tokens['chart-1']
  const color = useMemo(() => seriesColor(toHex(chartOne)), [chartOne])
  const lineTo = lineCompareTo(compareTo, granularity)
  const reportDrawn = useCallback((draws: boolean) => setDrawnTo(draws ? lineTo : undefined), [lineTo])
  // Matched to the setting: the chart reports a switched line gone a render later.
  const caption = lineTo !== 'off' && drawnTo === lineTo ? ` · ${compareCaption(lineTo)}` : ''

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
          onComparisonCaption={reportDrawn}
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
