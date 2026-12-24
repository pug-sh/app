import { Route } from 'lucide-react'
import { type Dispatch, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { GetFilterSchemaResponse } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { writePropFiltersParam } from '@/hooks/use-filter-query-params'
import { CRAWLER_REQUEST_EVENT, STATUS_CODE_PROPERTY } from '@/lib/crawlers'
import { autoGranularity } from '@/lib/granularity'
import { chartHref } from '@/lib/insights-link'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import type { CompareTo } from '../dashboards/compare-query'
import { CrawlerSection } from './crawler-section'
import { DeferredTile } from './deferred-tile'
import type { GlobalOverrides } from './global-overrides'
import { BreakdownsHeader } from './overview-section-header'
import { TrafficBreakdownPanel } from './traffic-breakdown-panel'
import { TrafficChartTile } from './traffic-chart-tile'
import { TrafficFilterBar } from './traffic-filter-bar'
import {
  readTrafficFilters,
  removeFilter as removeFilterValue,
  toggleFilter,
  toggleSingleFilter,
} from './traffic-filters'
import { TrafficMapPanel } from './traffic-map-panel'
import { trafficPanels } from './traffic-panels'
import {
  buildTrafficStatQuery,
  getTrafficStat,
  type NavEvent,
  resolveNavEvent,
  type TrafficStatId,
  trafficStatIndex,
} from './traffic-queries'
import { TrafficStatStrip } from './traffic-stat-strip'
import { resolveOverviewDefaultRange } from './url-state'

type Props = GlobalOverrides & {
  schema: GetFilterSchemaResponse
  selectedStat: TrafficStatId
  onSelectStat: (id: TrafficStatId) => void
  compareTo: CompareTo
}

const TrafficAnalyticsMode = ({ schema, ...props }: Props) => {
  const nav = useMemo(() => resolveNavEvent(schema.events), [schema.events])
  // AI products link to a website, so their visits are page views even where app screens outnumber them.
  const pageView = useMemo(() => resolveNavEvent(schema.events, ['page_view']), [schema.events])
  const hasCrawlerRequests = schema.events.some(event => event.name === CRAWLER_REQUEST_EVENT)
  const reportsStatusCodes = schema.autoPropertyKeys.some(key => key.name === STATUS_CODE_PROPERTY)

  // Above the empty state, not inside the view: the write-back rewrites `pf` from what was restored,
  // so a link this view can't honour is warned about and cleaned up on either branch.
  const restored = useMemo(() => readTrafficFilters(), [])
  useEffect(() => {
    if (restored.parseWarning) toast.warning(restored.parseWarning, { id: 'traffic-filter-parse-warning' })
  }, [restored])

  const [filters, setFilters] = useState<ActiveFilter[]>(restored.filters)
  useEffect(() => {
    writePropFiltersParam(filters)
  }, [filters])

  // An app has no server for crawlers to read, so only a website gets the setup hint.
  const crawlers = (hasCrawlerRequests || nav?.kind === 'page_view') && (
    <CrawlerSection
      hasRequests={hasCrawlerRequests}
      reportsStatusCodes={reportsStatusCodes}
      navName={pageView?.name}
      globalTimeRange={props.globalTimeRange}
      globalGranularity={props.globalGranularity}
      compareTo={props.compareTo}
    />
  )

  if (!nav) {
    return (
      <div className="flex flex-col gap-9">
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Route className="mb-4 size-10 opacity-15" />
          <p className="mb-1 text-sm font-medium">Traffic analytics needs navigation events</p>
          <p className="max-w-sm text-[13px] text-muted-foreground">
            This project has no <span className="font-mono">page_view</span> or{' '}
            <span className="font-mono">screen_view</span> events yet. Send them with the web SDK or a mobile SDK, or
            switch to Product analytics for an event-based overview.
          </p>
        </div>
        {crawlers}
      </div>
    )
  }

  return <TrafficAnalyticsView nav={nav} filters={filters} setFilters={setFilters} crawlers={crawlers} {...props} />
}

const TrafficAnalyticsView = ({
  nav,
  filters,
  setFilters,
  selectedStat,
  onSelectStat,
  globalTimeRange,
  globalGranularity,
  compareTo,
  crawlers,
}: Omit<Props, 'schema'> & {
  nav: NavEvent
  filters: ActiveFilter[]
  setFilters: Dispatch<SetStateAction<ActiveFilter[]>>
  crawlers: ReactNode
}) => {
  const panels = trafficPanels(nav.kind)

  // One window + granularity for the whole view so every panel agrees.
  const range = useMemo(() => globalTimeRange ?? resolveOverviewDefaultRange(), [globalTimeRange])
  const granularity = globalGranularity ?? autoGranularity(range)

  const addFilter = useCallback(
    (property: string, value: string) => {
      // Id predates the rename from web to traffic; renaming it would end the shipped series and restart it
      // at zero with no backfill.
      trackFeature({ featureId: 'overview.web.filter', featureName: 'Filter traffic analytics' })
      setFilters(prev =>
        property === COUNTRY_PROPERTY ? toggleSingleFilter(prev, property, value) : toggleFilter(prev, property, value),
      )
    },
    [setFilters],
  )
  const removeFilter = useCallback(
    (property: string, value: string) => setFilters(prev => removeFilterValue(prev, property, value)),
    [setFilters],
  )
  const clearFilters = useCallback(() => setFilters([]), [setFilters])

  // Events aren't a cross-filter dimension (the whole view is navigation-scoped), so an event row opens
  // the event's own chart rather than filtering here: its total, as the list counts it.
  const eventHref = useCallback(
    (kind: string) => {
      const { spec } = buildTrafficStatQuery(kind, 'pageviews', InsightType.TRENDS, filters)
      return spec && chartHref(spec, range, granularity)
    },
    [filters, range, granularity],
  )

  const chartQuery = useMemo(
    () => buildTrafficStatQuery(nav.name, selectedStat, InsightType.TRENDS, filters),
    [nav, selectedStat, filters],
  )

  const statLabel = getTrafficStat(selectedStat).label[nav.kind]

  const panelProps = { nav, range, granularity, filters, onAddFilter: addFilter }

  return (
    <div className="flex flex-col gap-9">
      {/* The filter bar sticks while this parent is on screen, so it holds the panels the filters narrow
          and ends before the crawler section, which they don't. */}
      <div className="flex flex-col gap-3.5">
        <TrafficFilterBar filters={filters} onRemove={removeFilter} onClear={clearFilters} />

        <div className="flex flex-col gap-9">
          <section className="flex flex-col gap-3.5">
            <TrafficStatStrip
              nav={nav}
              selectedStat={selectedStat}
              onSelectStat={onSelectStat}
              range={range}
              granularity={granularity}
              filters={filters}
              compareTo={compareTo}
            />

            <TrafficChartTile
              tileIndex={trafficStatIndex(selectedStat)}
              statId={selectedStat}
              statLabel={statLabel}
              navName={nav.name}
              query={chartQuery}
              range={range}
              granularity={granularity}
              queryKeyPrefix={`overview-traffic-chart-${selectedStat}`}
              compareTo={compareTo}
            />
          </section>

          <section className="flex flex-col gap-4">
            <BreakdownsHeader />
            <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
              <TrafficBreakdownPanel
                config={panels.destinations}
                queryKeyPrefix="overview-traffic-destinations"
                {...panelProps}
              />
              <TrafficBreakdownPanel
                config={panels.sources}
                queryKeyPrefix="overview-traffic-sources"
                {...panelProps}
              />
              <DeferredTile title="Map" className="h-auto w-full aspect-[1.2] max-h-[720px] min-h-[420px]">
                <TrafficMapPanel footer={panels.mapFooter} queryKeyPrefix="overview-traffic-map" {...panelProps} />
              </DeferredTile>
              <DeferredTile title={panels.locations.title} className="min-h-[420px]">
                <TrafficBreakdownPanel
                  config={panels.locations}
                  queryKeyPrefix="overview-traffic-locations"
                  {...panelProps}
                />
              </DeferredTile>
              <DeferredTile title={panels.devices.title} className="min-h-[420px]">
                <TrafficBreakdownPanel
                  config={panels.devices}
                  queryKeyPrefix="overview-traffic-devices"
                  {...panelProps}
                />
              </DeferredTile>
              <DeferredTile title={panels.events.title} className="min-h-[420px]">
                <TrafficBreakdownPanel
                  config={panels.events}
                  queryKeyPrefix="overview-traffic-events"
                  eventHref={eventHref}
                  {...panelProps}
                />
              </DeferredTile>
            </div>
          </section>
        </div>
      </div>

      {crawlers}
    </div>
  )
}

export default TrafficAnalyticsMode
