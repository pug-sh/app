import { plural } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo } from 'react'
import { type Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { emptyValueLabel } from '@/lib/property-values'
import type { CompareTo } from '../dashboards/compare-query'
import { StatTile } from './stat-tile'
import { filterValues, SCREEN_NAME_PROPERTY } from './traffic-filters'
import {
  buildTrafficStatQuery,
  formatTrafficStatValue,
  getTrafficStat,
  type NavEvent,
  type NavKind,
  type TrafficStatId,
  trafficStatIndex,
  trafficStatLabel,
} from './traffic-queries'

// The visits in the tiles beside it are measured whole, so a page that is picked is in this one's name. Without it, the
// number would read as all the pages that those visits saw. Not a component: the tile has to hold a string as its only
// text, or a page that a browser translates keeps the one before.
const pageviewsLabel = (kind: NavKind, filters: readonly ActiveFilter[]) => {
  const isWeb = kind === 'page_view'
  const property = isWeb ? '$pathname' : SCREEN_NAME_PROPERTY
  const pages = filterValues(filters, property)
  const count = pages.length
  if (count === 0) return trafficStatLabel('pageviews', kind)
  if (count > 1) {
    return isWeb
      ? plural(count, { one: 'Views of # page', other: 'Views of # pages' })
      : plural(count, { one: 'Views of # screen', other: 'Views of # screens' })
  }
  // A link can hold an empty one.
  const name = pages[0] || emptyValueLabel(property)
  const page = (
    <span translate="no" title={name}>
      {name}
    </span>
  )
  return (
    <span>
      <Trans>Views of {page}</Trans>
    </span>
  )
}

export const TrafficStatTile = ({
  statId,
  nav,
  selected,
  onSelect,
  range,
  granularity,
  filters,
  compareTo,
}: {
  statId: TrafficStatId
  nav: NavEvent
  selected: boolean
  onSelect: (id: TrafficStatId) => void
  range: TimeRange
  granularity: Granularity
  filters: readonly ActiveFilter[]
  compareTo: CompareTo
}) => {
  const stat = getTrafficStat(statId)
  const scalarQuery = useMemo(
    () => buildTrafficStatQuery(nav.name, statId, InsightType.SEGMENTATION, filters),
    [nav, statId, filters],
  )
  const trendQuery = useMemo(
    () => buildTrafficStatQuery(nav.name, statId, InsightType.TRENDS, filters),
    [nav, statId, filters],
  )

  return (
    <StatTile
      index={trafficStatIndex(statId)}
      label={statId === 'pageviews' ? pageviewsLabel(nav.kind, filters) : trafficStatLabel(statId, nav.kind)}
      scalarQuery={scalarQuery}
      trendQuery={trendQuery}
      formatValue={value => formatTrafficStatValue(statId, value)}
      lowerIsBetter={stat.lowerIsBetter}
      selected={selected}
      onSelect={() => onSelect(statId)}
      range={range}
      granularity={granularity}
      queryKeyPrefix={`overview-traffic-stat-${statId}`}
      compareTo={compareTo}
    />
  )
}
