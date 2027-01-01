import { create } from '@bufbuild/protobuf'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { CompareTo } from '../dashboards/compare-query'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { OverviewTileMenu } from './tile-menu'

type Props = {
  title: string
  via: string
  query: QueryRequest
  range: TimeRange
  granularity: Granularity | undefined
  queryKeyPrefix: string
  compareTo: CompareTo
}

// Overview KPIs aren't real dashboard tiles, but DashboardInsightContent's KPI
// path (big number, delta and sparkline) needs a tile. Hand it this shared,
// immutable render config; the page's compare setting drives the delta.
const KPI_TILE = create(DashboardTileSchema, {
  viewMode: DashboardTileViewMode.KPI,
  visualization: create(VisualizationOptionsSchema, { hideSparkline: true }),
})

const KpiTile = ({ title, via, query, range, granularity, queryKeyPrefix, compareTo }: Props) => (
  <div className={cn('group/tile flex min-h-0 flex-col overflow-hidden rounded-lg px-4 py-3', TILE_SURFACE)}>
    <div className="@container flex items-center justify-between">
      <h3 className="truncate font-sans text-sm font-normal text-muted-foreground">{title}</h3>
      {/* A little taller than the line, which keeps its height. */}
      <OverviewTileMenu
        title={title}
        query={query}
        range={range}
        granularity={granularity}
        viewMode={DashboardTileViewMode.KPI}
        compareTo={compareTo}
        className="-my-0.5"
      />
    </div>
    <div className="mt-1 min-h-0">
      <DashboardInsightContent
        tile={KPI_TILE}
        query={query}
        defaultTimeRange={undefined}
        timeRangeOverride={range}
        granularityOverride={granularity}
        queryKeyPrefix={queryKeyPrefix}
        compareTo={compareTo}
        kpiMetadata={via}
        lightMetrics
      />
    </div>
  </div>
)

export default KpiTile
