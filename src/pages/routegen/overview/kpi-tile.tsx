import { create } from '@bufbuild/protobuf'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import type { CompareTo } from '../dashboards/compare-query'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import type { GlobalOverrides } from './global-overrides'

type Props = GlobalOverrides & {
  title: string
  via: string
  query: QueryRequest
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

const KpiTile = ({ title, via, query, globalTimeRange, globalGranularity, queryKeyPrefix, compareTo }: Props) => (
  <div className={cn('flex min-h-0 flex-col overflow-hidden rounded-lg px-4 py-3', TILE_SURFACE)}>
    <h3 className="truncate font-sans text-sm font-normal text-muted-foreground">{title}</h3>
    <div className="mt-1 min-h-0">
      <DashboardInsightContent
        tile={KPI_TILE}
        query={query}
        defaultTimeRange={TimeRangePreset.LAST_30_DAYS}
        timeRangeOverride={globalTimeRange}
        granularityOverride={globalGranularity}
        queryKeyPrefix={queryKeyPrefix}
        compareTo={compareTo}
        kpiMetadata={via}
        lightMetrics
      />
    </div>
  </div>
)

export default KpiTile
