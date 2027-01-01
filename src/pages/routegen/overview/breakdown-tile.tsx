import { Trans } from '@lingui/react/macro'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { DashboardInsightContent } from '../dashboards/insight-tile-content'
import { buildBreakdownQuery } from './analytics-queries'
import { OverviewTileShell } from './overview-tile-shell'
import { OverviewTileMenu } from './tile-menu'

type Props = {
  title: string
  // The event to count (usually the project's primary kind).
  eventKind: string
  // Auto-property key to break the event down by, e.g. '$os' or '$utmSource'.
  // Passed literally rather than resolved from schema.autoPropertyKeys: that rollup
  // is sparse and omits many keys events actually carry, whereas the Query RPC reads
  // raw events and always honors the breakdown. Forcing the key here is what keeps the
  // tile from silently disappearing. The activity map does the same for $country.
  breakdownProperty: string
  range: TimeRange
  granularity: Granularity | undefined
  queryKeyPrefix: string
  viewMode?: DashboardTileViewMode
}

const BreakdownTile = ({
  title,
  eventKind,
  breakdownProperty,
  queryKeyPrefix,
  viewMode = DashboardTileViewMode.BAR_STACKED,
  range,
  granularity,
}: Props) => {
  const query = buildBreakdownQuery(eventKind, breakdownProperty)
  const event = <span translate="no">{eventKind}</span>
  const property = <span translate="no">{breakdownProperty}</span>

  return (
    <OverviewTileShell
      title={title}
      footer={
        <Trans>
          via {event}, broken down by {property}
        </Trans>
      }
      menu={
        <OverviewTileMenu title={title} query={query} range={range} granularity={granularity} viewMode={viewMode} />
      }
      contentClassName="flex flex-col"
      className="h-[480px]"
    >
      <div className="min-h-0 flex-1">
        <DashboardInsightContent
          query={query}
          defaultTimeRange={undefined}
          timeRangeOverride={range}
          granularityOverride={granularity}
          viewMode={viewMode}
          queryKeyPrefix={queryKeyPrefix}
          compact
          lightMetrics
        />
      </div>
    </OverviewTileShell>
  )
}

export default BreakdownTile
