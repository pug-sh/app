import type { MessageDescriptor } from '@lingui/core'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { ArrowLeftRight } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, type Granularity, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { BrandIcon, UnknownBrowserIcon } from '@/components/brand-icon'
import { CountryFlag } from '@/components/country-flag'
import type { TimeRange } from '@/components/date-range-picker'
import { DomainFavicon } from '@/components/domain-favicon'
import { type ActiveFilter, propertySource } from '@/components/event-filters/filter-model'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BRAND_ICON_RESOLVERS, type BrandValueKind } from '@/lib/brand-icons'
import { i18n } from '@/lib/language'
import { COUNTRY_PROPERTY, emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { cn } from '@/lib/utils'
import { OverviewTileShell } from './overview-tile-shell'
import { OverviewTileMenu } from './tile-menu'
import { type RankedRow, rankSessionBreakdown, topKToRankedRows } from './traffic-breakdown'
import { filtersExcept, hasFilter } from './traffic-filters'
import {
  buildEventKindTopKQuery,
  buildSessionBreakdownQuery,
  buildTopKBreakdownQuery,
  type NavEvent,
  trafficStatLabel,
} from './traffic-queries'
import { TrafficRankedList } from './traffic-ranked-list'
import { useTrafficQuery } from './use-traffic-query'
import { utmSourceDomain } from './utm-source-domains'

/* oxlint-disable lingui/no-unlocalized-strings -- product names */
const OS_LABELS: Record<string, string> = {
  ios: 'iOS',
  android: 'Android',
  macos: 'macOS',
  tvos: 'tvOS',
  windows: 'Windows',
  linux: 'Linux',
  fuchsia: 'Fuchsia',
}
/* oxlint-enable lingui/no-unlocalized-strings */

// Plain data (no closures) so a panel's tab list stays a module constant.
export type BreakdownTab = { id: string; label: MessageDescriptor } & (
  | {
      source: 'property'
      property: string
      metric: AggregationType
      valueKind?: 'domain' | 'source' | 'country' | BrandValueKind
    }
  | { source: 'eventKind' }
  | {
      source: 'session'
      metric: SessionMetric.SESSIONS | SessionMetric.ENTRY | SessionMetric.EXIT
      property: string
      // No coded value such as $country: a session row carries its display label, and no country is stored by its name.
      valueKind?: 'domain' | 'source'
    }
)

export type BreakdownPanelConfig = {
  title: MessageDescriptor
  footer: MessageDescriptor
  tabs: readonly BreakdownTab[]
}

// What a tab's rows filter on, or undefined for event-kind rows (not cross-filterable). Where a tab counts visits, a click
// picks those, so that the view is then about as many as the row says. That holds beside a filter by a page too: a server
// that knows visits measures each one with that page as a whole, so Entry has it under the page it really began on.
const tabFilter = (tab: BreakdownTab, { kind, name }: NavEvent, lacksVisits: boolean) => {
  if (tab.source === 'eventKind') return undefined
  const { property } = tab
  // The server knows visits by these two names alone, whatever a project calls its page views.
  if (tab.source === 'property' || name !== kind || lacksVisits) return { property, source: propertySource(property) }
  const isExit = tab.metric === SessionMetric.EXIT
  return { property, source: isExit ? PropertySource.SESSION_EXIT : PropertySource.SESSION_ENTRY }
}

const buildTabQuery = (
  navEvent: string,
  tab: BreakdownTab,
  filters: readonly ActiveFilter[],
  propertyMetric?: AggregationType,
) => {
  if (tab.source === 'property') {
    return buildTopKBreakdownQuery(navEvent, tab.property, propertyMetric ?? tab.metric, filters)
  }
  if (tab.source === 'eventKind') return buildEventKindTopKQuery(filters)
  return buildSessionBreakdownQuery(navEvent, tab.metric, tab.property, filters)
}

// Labels come from the stat row's table so a mobile project reads "Users / Screen views" here too.
const propertyMetrics = (kind: NavEvent['kind']) => [
  {
    metric: AggregationType.UNIQUE_USERS,
    label: trafficStatLabel('users', kind),
    show: kind === 'page_view' ? t`Show visitors` : t`Show users`,
  },
  {
    metric: AggregationType.TOTAL,
    label: trafficStatLabel('pageviews', kind),
    show: kind === 'page_view' ? t`Show pageviews` : t`Show screen views`,
  },
]

type MetricOption = ReturnType<typeof propertyMetrics>[number]

// The column header names what the column measures, so it swaps in place instead of opening a menu
// over the rows it re-ranks. `uppercase` is explicit: a <button> doesn't inherit text-transform, so
// without it this is the one header cell rendering in sentence case.
const MetricToggle = ({
  value,
  options,
  onChange,
}: {
  value: AggregationType
  options: readonly MetricOption[]
  onChange: (metric: AggregationType) => void
}) => {
  const index = Math.max(
    options.findIndex(option => option.metric === value),
    0,
  )
  const next = options[(index + 1) % options.length]
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => onChange(next.metric)}
            // Negative margins keep the label flush with the numbers below and the row height steady
            // across tabs, while the hover pill still reads as a control.
            className="-my-0.5 -mr-1 inline-flex items-center gap-1 rounded px-1 py-0.5 uppercase transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <ArrowLeftRight className="size-3 opacity-70" />
            {options[index].label}
          </button>
        }
      />
      <TooltipContent className="text-xs">{next.show}</TooltipContent>
    </Tooltip>
  )
}

const trackEventOpen = () =>
  trackFeature({ featureId: 'overview.event_open_insights', featureName: 'Open event in Insights' })

// The tabs close up on a narrow tile, or its title wouldn't fit beside them and the menu.
export const TabStrip = <Id extends string>({
  tabs,
  activeId,
  onSelect,
}: {
  tabs: readonly { id: Id; label: MessageDescriptor }[]
  activeId: Id
  onSelect: (id: Id) => void
}) => (
  <div className="flex shrink-0 items-center gap-0.5 @max-[22rem]:gap-0">
    {tabs.map(tab => (
      <button
        key={tab.id}
        type="button"
        onClick={() => onSelect(tab.id)}
        className={cn(
          'rounded px-1.5 py-0.5 text-xs transition-colors @max-[22rem]:px-1',
          tab.id === activeId ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        {i18n._(tab.label)}
      </button>
    ))}
  </div>
)

export const PanelBody = ({
  error,
  retry,
  className,
  children,
}: {
  error: string | null
  retry: () => void
  className?: string
  children: ReactNode
}) => {
  if (error) {
    return (
      <div className={cn('flex h-full flex-col items-center justify-center gap-2 text-center', className)}>
        <p className="text-xs text-muted-foreground">{error}</p>
        <Button variant="outline" size="sm" onClick={retry}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    )
  }
  return children
}

// Fixed-width box so labels stay aligned whether or not a row resolves a glyph.
const GlyphSlot = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <span className={cn('inline-flex w-4 shrink-0 items-center justify-center', className)}>{children}</span>
)

export const TrafficBreakdownPanel = ({
  config,
  nav,
  range,
  granularity,
  queryKeyPrefix,
  filters,
  onAddFilter,
  eventHref,
  lacksVisits = false,
}: {
  config: BreakdownPanelConfig
  nav: NavEvent
  range: TimeRange
  granularity: Granularity
  queryKeyPrefix: string
  filters: readonly ActiveFilter[]
  onAddFilter: (property: string, value: string, source: PropertySource) => void
  // The chart an event's row opens, since events aren't cross-filterable.
  eventHref?: (kind: string) => string | undefined
  // Whether the server is from before filters by visits, so that a click picks what it always did.
  lacksVisits?: boolean
}) => {
  const [activeId, setActiveId] = useState(config.tabs[0].id)
  const tab = config.tabs.find(candidate => candidate.id === activeId) ?? config.tabs[0]
  const self = useMemo(() => tabFilter(tab, nav, lacksVisits), [tab, nav, lacksVisits])

  // Property tabs remember their own visitor/pageview choice (keyed by tab id); session and event-kind
  // tabs have a fixed metric, so the override never applies to them.
  const [metricByTab, setMetricByTab] = useState<Record<string, AggregationType>>({})
  const propertyMetric = tab.source === 'property' ? (metricByTab[tab.id] ?? tab.metric) : undefined

  // Apply page filters except this panel's own dimension, so every value of it stays visible and
  // togglable while the rest of the filter set still narrows the list.
  const queryFilters = useMemo(() => filtersExcept(filters, self?.property, self?.source), [filters, self])
  const baseQuery = useMemo(
    () => buildTabQuery(nav.name, tab, queryFilters, propertyMetric),
    [nav, tab, queryFilters, propertyMetric],
  )
  const pageQuery = useMemo(
    () => buildTabQuery(nav.name, tab, filters, propertyMetric),
    [nav, tab, filters, propertyMetric],
  )
  // The prefix names what the column means (tab and metric, not the filters), so filtering keeps the rows
  // on screen while a new tab or metric drops them.
  const { result, fresh, error, retry } = useTrafficQuery(
    baseQuery,
    range,
    granularity,
    `${queryKeyPrefix}-${nav.name}-${tab.id}-${propertyMetric ?? ''}`,
  )

  const rows = useMemo<RankedRow[] | null>(() => {
    // Nothing fetched yet for this column: an empty list would claim "No data" over a live query.
    if (result.case === undefined) return null
    if (tab.source === 'session') {
      return result.case === 'trends' ? rankSessionBreakdown(result.value.series) : []
    }
    return result.case === 'topK' ? topKToRankedRows(result.value.rows, emptyValueLabel(self?.property ?? '')) : []
  }, [tab.source, self, result])

  // Property rows cross-filter the view; event-kind rows open a chart (no filter, so no active state).
  const onRowClick = self ? (row: RankedRow) => onAddFilter(self.property, row.label, self.source) : undefined
  const rowHref = tab.source === 'eventKind' && eventHref ? (row: RankedRow) => eventHref(row.label) : undefined
  const isActive = self ? (row: RankedRow) => hasFilter(filters, self.property, row.label, self.source) : undefined

  // A `valueKind`-tagged tab leads each row with a glyph and, for countries, a friendlier label; the
  // raw value stays the filter/query key. Muted buckets and unresolved values fall back to a spacer.
  const valueKind = tab.source === 'eventKind' ? undefined : tab.valueKind
  let renderLeading: ((row: RankedRow) => ReactNode) | undefined
  let formatLabel: ((row: RankedRow) => string) | undefined
  if (valueKind === 'domain' || valueKind === 'source') {
    const toDomain = valueKind === 'source' ? utmSourceDomain : (value: string) => value
    renderLeading = row => {
      const domain = row.muted ? undefined : toDomain(row.label)
      return domain ? <DomainFavicon domain={domain} /> : <span className="size-4 shrink-0" />
    }
  } else if (valueKind === 'country') {
    // $country is an ISO alpha-2 code: flag from the code, name for the label. Flags are 4:3, so they
    // need a wider slot than the square glyphs to carry the same optical weight.
    renderLeading = row => (
      <GlyphSlot className="w-5">{row.muted ? null : <CountryFlag code={row.label} size={20} />}</GlyphSlot>
    )
    formatLabel = row => (row.muted ? row.label : propertyValueLabel(COUNTRY_PROPERTY, row.label))
  } else if (valueKind === 'browser' || valueKind === 'os' || valueKind === 'device') {
    const resolve = BRAND_ICON_RESOLVERS[valueKind]
    const unknownGlyph = valueKind === 'browser' ? <UnknownBrowserIcon size={16} /> : null
    renderLeading = row => (
      <GlyphSlot>
        {row.muted ? null : <BrandIcon name={resolve(row.label)} size={16} unknownGlyph={unknownGlyph} />}
      </GlyphSlot>
    )
    // Ingest only fills an auto-property that's absent, so the mobile SDKs' own lowercase $os
    // ("ios", "android") reaches us unnormalized while the UA parser's is title-cased.
    if (valueKind === 'os') formatLabel = row => (row.muted ? row.label : (OS_LABELS[row.label] ?? row.label))
  }

  let metricControl: ReactNode = t`Count`
  if (tab.source === 'property') {
    metricControl = (
      <MetricToggle
        value={propertyMetric ?? tab.metric}
        options={propertyMetrics(nav.kind)}
        onChange={metric => setMetricByTab(prev => ({ ...prev, [tab.id]: metric }))}
      />
    )
  } else if (tab.source === 'session') {
    metricControl = t`Sessions`
  }

  const title = i18n._(config.title)
  return (
    <OverviewTileShell
      title={title}
      footer={i18n._(config.footer)}
      // min-h, not fixed h: stretches to the row when the taller map shares it.
      className="min-h-[420px]"
      meta={config.tabs.length > 1 ? <TabStrip tabs={config.tabs} activeId={tab.id} onSelect={setActiveId} /> : null}
      menu={
        <OverviewTileMenu
          title={title}
          query={baseQuery}
          pageQuery={pageQuery}
          range={range}
          granularity={granularity}
        />
      }
    >
      {/* absolute so the list scrolls at the tile's height instead of the rows setting it */}
      <div className="absolute inset-0">
        <PanelBody error={error} retry={retry}>
          <TrafficRankedList
            rows={fresh || rows?.length ? rows : null}
            showShare
            onRowClick={onRowClick}
            rowHref={rowHref}
            onRowOpen={trackEventOpen}
            isActive={isActive}
            renderLeading={renderLeading}
            formatLabel={formatLabel}
            dimensionLabel={i18n._(tab.label)}
            metricControl={metricControl}
          />
        </PanelBody>
      </div>
    </OverviewTileShell>
  )
}
