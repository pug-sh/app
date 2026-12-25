import { t } from '@lingui/core/macro'
import { useMemo } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ActivityMapView } from '@/components/activity-map-view'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import { useActivityMapData } from '../dashboards/activity-map-content'
import { OverviewTileShell } from './overview-tile-shell'
import { OverviewTileMenu } from './tile-menu'
import { filtersExcept, filterValues } from './traffic-filters'
import { buildCountryMapQuery, type NavEvent } from './traffic-queries'

// Clicking a country cross-filters the page; its own $country filter is excluded from the map query
// so every country stays visible and clickable.
export const TrafficMapPanel = ({
  nav,
  footer,
  range,
  granularity,
  filters,
  onAddFilter,
  queryKeyPrefix,
}: {
  nav: NavEvent
  footer: string
  range: TimeRange
  granularity: Granularity
  filters: readonly ActiveFilter[]
  onAddFilter: (property: string, value: string) => void
  queryKeyPrefix: string
}) => {
  const query = useMemo(() => buildCountryMapQuery(nav.name, filtersExcept(filters, COUNTRY_PROPERTY)), [nav, filters])
  const pageQuery = useMemo(() => buildCountryMapQuery(nav.name, filters), [nav, filters])
  const selectedCountries = useMemo(() => filterValues(filters, COUNTRY_PROPERTY), [filters])
  const { countries, loading, error, retry } = useActivityMapData({
    query,
    defaultTimeRange: undefined,
    timeRangeOverride: range,
    granularityOverride: granularity,
    queryKeyPrefix,
  })

  const title = t`Map`
  return (
    // Height follows width so the ~1.41:1 world frame fills the tile at any viewport; capped so
    // ultrawide gets margins rather than a 900px-tall tile.
    <OverviewTileShell
      title={title}
      footer={footer}
      menu={
        <OverviewTileMenu title={title} query={query} pageQuery={pageQuery} range={range} granularity={granularity} />
      }
      className="h-auto w-full aspect-[1.2] max-h-[720px] min-h-[420px]"
    >
      <ActivityMapView
        countries={countries}
        loading={loading}
        error={error}
        retry={retry}
        onCountrySelect={alpha2 => onAddFilter(COUNTRY_PROPERTY, alpha2)}
        selected={selectedCountries}
        className="absolute inset-0 min-h-0 overflow-hidden"
      />
    </OverviewTileShell>
  )
}
