import { t } from '@lingui/core/macro'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { buildFunnelQuery } from './analytics-queries'
import { ViaEvent } from './overview-tile-shell'
import { type Bindings, composeFunnelSteps } from './tile-bindings'
import { OverviewTileMenu } from './tile-menu'

type Props = {
  bindings: Bindings
  range: TimeRange
  granularity: Granularity | undefined
}

const FunnelTile = ({ bindings, range, granularity }: Props) => {
  const steps = composeFunnelSteps(bindings)
  if (steps.length < 2) return null

  const query = buildFunnelQuery(steps)
  const title = t`Auto funnel`

  return (
    <div className={cn('group/tile flex h-[480px] min-h-0 flex-col rounded-lg p-4', TILE_SURFACE)}>
      <div className="@container mb-3 flex shrink-0 items-start justify-between gap-1">
        <h3 className="truncate text-lg tracking-[-0.01em]">{title}</h3>
        <OverviewTileMenu title={title} query={query} range={range} granularity={granularity} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <DashboardInsightContent
          query={query}
          defaultTimeRange={undefined}
          timeRangeOverride={range}
          granularityOverride={granularity}
          viewMode={DashboardTileViewMode.UNSPECIFIED}
          queryKeyPrefix="overview-funnel"
          compact
          lightMetrics
        />
      </div>
      <p className="mt-2 shrink-0 text-xs text-faint">
        <ViaEvent event={steps.join(' → ')} />
      </p>
    </div>
  )
}

export default FunnelTile
