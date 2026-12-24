import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ActivityMapView } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import { activityMapFooter, buildCountryMapQuery } from '../dashboards/activity-map'
import { useActivityMapData } from '../dashboards/activity-map-content'
import { OverviewTileShell } from './overview-tile-shell'
import { OverviewTileMenu } from './tile-menu'

type Props = {
  primary: string
  range: TimeRange
  granularity: Granularity | undefined
}

export function ActivityMapTile({ primary, range, granularity }: Props) {
  const query = buildCountryMapQuery(primary)
  const { countries, ...viewState } = useActivityMapData({
    query,
    defaultTimeRange: undefined,
    timeRangeOverride: range,
    granularityOverride: granularity,
    queryKeyPrefix: 'overview-activity-map',
  })

  return (
    <OverviewTileShell
      title="Activity by country"
      footer={activityMapFooter(query)}
      meta={
        countries.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {countries.length} {countries.length === 1 ? 'country' : 'countries'}
          </span>
        ) : null
      }
      menu={<OverviewTileMenu title="Activity by country" query={query} range={range} granularity={granularity} />}
      className="h-full"
    >
      <ActivityMapView countries={countries} {...viewState} className="absolute inset-0 min-h-0 overflow-hidden" />
    </OverviewTileShell>
  )
}
