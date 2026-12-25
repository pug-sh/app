import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ActivityMapView } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import { buildCountryMapQuery } from '../dashboards/activity-map'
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

  const title = t`Activity by country`
  const event = <span translate="no">{primary}</span>
  return (
    <OverviewTileShell
      title={title}
      footer={<Trans>via {event}, by country</Trans>}
      meta={
        countries.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {plural(countries.length, { one: '# country', other: '# countries' })}
          </span>
        ) : null
      }
      menu={<OverviewTileMenu title={title} query={query} range={range} granularity={granularity} />}
      className="h-full"
    >
      <ActivityMapView countries={countries} {...viewState} className="absolute inset-0 min-h-0 overflow-hidden" />
    </OverviewTileShell>
  )
}
