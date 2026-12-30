import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Bot } from 'lucide-react'
import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { type Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { DomainFavicon } from '@/components/domain-favicon'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { CRAWLER_CATEGORY_PROPERTY, CRAWLER_REQUEST_EVENT, STATUS_CODE_PROPERTY } from '@/lib/crawlers'
import { compactNumber } from '@/lib/format'
import { autoGranularity } from '@/lib/granularity'
import { sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { cn } from '@/lib/utils'
import type { CompareTo } from '../dashboards/compare-query'
import { isOthersBreakdown, othersLabel } from '../insights/helpers'
import {
  buildAiVisitsBreakdownQuery,
  buildAiVisitsQuery,
  buildCrawlerPagesQuery,
  buildCrawlerProblemsQuery,
  buildCrawlerPurposeQuery,
  CRAWLER_PURPOSES,
  type CrawlerPurpose,
} from './crawler-queries'
import { CrawlerTable } from './crawler-table'
import { DeferredTile } from './deferred-tile'
import type { GlobalOverrides } from './global-overrides'
import OverviewSectionHeader from './overview-section-header'
import { OverviewTileShell } from './overview-tile-shell'
import { StatTile } from './stat-tile'
import { OverviewTileMenu } from './tile-menu'
import { type RankedRow, rankSessionBreakdown, topKToRankedRows } from './traffic-breakdown'
import { PanelBody, TabStrip } from './traffic-breakdown-panel'
import { TrafficChartTile } from './traffic-chart-tile'
import { TrafficFilterBar } from './traffic-filter-bar'
import { filtersExcept, hasFilter, removeFilter, toggleFilter } from './traffic-filters'
import { TrafficRankedList } from './traffic-ranked-list'
import { resolveOverviewDefaultRange } from './url-state'
import { useTrafficQuery } from './use-traffic-query'

const SETUP_DOCS_URL = 'https://docs.pug.sh/crawlers/'

const CRAWLERS_SDK = '@pug-sh/crawlers'

const PURPOSE_DESCRIPTIONS: Record<CrawlerPurpose, MessageDescriptor> = {
  answers: msg`Fetched live because someone asked an AI product`,
  search: msg`Builds a search index that results and AI answers draw on`,
  training: msg`Collects pages to train models`,
  seo: msg`Crawls for an SEO tool`,
}

const AI_VISITS = 'aiVisits'
const AI_VISITS_LABEL = msg`Visits from AI`

type TileId = CrawlerPurpose | typeof AI_VISITS

// The purposes in their order, then the visits.
const tileIndex = (id: TileId) => (id === AI_VISITS ? CRAWLER_PURPOSES.length : CRAWLER_PURPOSES.indexOf(id))

const purposeLabel = (purpose: CrawlerPurpose) => propertyValueLabel(CRAWLER_CATEGORY_PROPERTY, purpose)

type Period = { range: TimeRange; granularity: Granularity }

const PurposeTile = ({
  purpose,
  selected,
  onSelect,
  filters,
  range,
  granularity,
  compareTo,
}: Period & {
  purpose: CrawlerPurpose
  selected: boolean
  onSelect: (id: TileId) => void
  filters: readonly ActiveFilter[]
  compareTo: CompareTo
}) => {
  const scalarQuery = useMemo(
    () => buildCrawlerPurposeQuery(purpose, InsightType.SEGMENTATION, filters),
    [purpose, filters],
  )
  const trendQuery = useMemo(() => buildCrawlerPurposeQuery(purpose, InsightType.TRENDS, filters), [purpose, filters])
  return (
    <StatTile
      index={tileIndex(purpose)}
      label={purposeLabel(purpose)}
      description={i18n._(PURPOSE_DESCRIPTIONS[purpose])}
      scalarQuery={scalarQuery}
      trendQuery={trendQuery}
      formatValue={compactNumber}
      selected={selected}
      onSelect={() => onSelect(purpose)}
      range={range}
      granularity={granularity}
      queryKeyPrefix={`overview-crawlers-stat-${purpose}`}
      compareTo={compareTo}
    />
  )
}

// People, not crawlers, so the section's crawler filters don't apply.
const AiVisitsTile = ({
  navName,
  selected,
  onSelect,
  range,
  granularity,
  compareTo,
}: Period & { navName: string; selected: boolean; onSelect: (id: TileId) => void; compareTo: CompareTo }) => {
  const scalarQuery = useMemo(() => buildAiVisitsQuery(navName, InsightType.SEGMENTATION), [navName])
  const trendQuery = useMemo(() => buildAiVisitsQuery(navName, InsightType.TRENDS), [navName])
  return (
    <StatTile
      index={tileIndex(AI_VISITS)}
      label={i18n._(AI_VISITS_LABEL)}
      description={t`Visits sent by ChatGPT, Perplexity, Claude, Gemini and other AI products`}
      scalarQuery={scalarQuery}
      trendQuery={trendQuery}
      formatValue={compactNumber}
      selected={selected}
      onSelect={() => onSelect(AI_VISITS)}
      range={range}
      granularity={granularity}
      queryKeyPrefix="overview-crawlers-stat-ai-visits"
      compareTo={compareTo}
    />
  )
}

const PAGE_TABS = [
  { id: 'all', label: msg`All`, footer: msg`requests by page` },
  { id: 'answers', label: msg`Answered from`, footer: msg`pages AI answers fetched`, purpose: 'answers' },
  { id: 'training', label: msg`Trained on`, footer: msg`pages training crawlers took`, purpose: 'training' },
  { id: 'problems', label: msg`Problems`, footer: msg`error responses by page and status` },
] as const

// What a tab lists: the error responses, or the pages one kind of crawler came for.
const buildPageTabQuery = (tab: (typeof PAGE_TABS)[number], filters: readonly ActiveFilter[]) => {
  if (tab.id === 'problems') return buildCrawlerProblemsQuery(filters)
  return buildCrawlerPagesQuery('purpose' in tab ? tab.purpose : undefined, filters)
}

type PageRow = RankedRow & { status?: string }

const statusLeading = (row: PageRow) => (
  <span className="w-7 shrink-0 font-mono text-negative tabular-nums">{row.muted ? null : row.status}</span>
)

const sourceLeading = (row: RankedRow) =>
  row.muted ? <span className="size-4 shrink-0" /> : <DomainFavicon domain={row.label} />

const CrawlerPagesPanel = ({
  filters,
  reportsStatusCodes,
  onAddFilter,
  range,
  granularity,
}: Period & {
  filters: readonly ActiveFilter[]
  reportsStatusCodes: boolean
  onAddFilter: (property: string, value: string) => void
}) => {
  const [activeId, setActiveId] = useState<(typeof PAGE_TABS)[number]['id']>('all')
  const tab = PAGE_TABS.find(candidate => candidate.id === activeId) ?? PAGE_TABS[0]
  const problems = tab.id === 'problems'

  const queryFilters = useMemo(() => filtersExcept(filters, '$pathname'), [filters])
  const baseQuery = useMemo(() => buildPageTabQuery(tab, queryFilters), [tab, queryFilters])
  const pageQuery = useMemo(() => buildPageTabQuery(tab, filters), [tab, filters])
  const { result, fresh, error, retry } = useTrafficQuery(
    baseQuery,
    range,
    granularity,
    `overview-crawlers-pages-${tab.id}`,
  )

  // One page can fail with more than one status, so a problem row is keyed by both.
  const rows = useMemo<PageRow[] | null>(() => {
    if (result.case === undefined) return null
    const emptyLabel = emptyValueLabel('$pathname')
    if (result.case === 'topK') return topKToRankedRows(result.value.rows, emptyLabel)
    if (result.case !== 'trends') return []
    return result.value.series
      .map(series => {
        const path = series.breakdown.$pathname ?? ''
        const status = series.breakdown[STATUS_CODE_PROPERTY] ?? ''
        const value = series.points.reduce((sum, point) => sum + point.value, 0)
        const others = isOthersBreakdown(series.breakdown)
        const label = others ? othersLabel() : path || emptyLabel
        return { key: `${path}\u0000${status}`, label, value, muted: others || !path, status }
      })
      .sort((a, b) => b.value - a.value)
  }, [result])

  let body: ReactNode
  if (problems && !reportsStatusCodes) {
    body = (
      <p className="flex h-full items-center justify-center px-6 text-center text-xs text-muted-foreground">
        <Trans>
          No status codes reported, so errors can't be counted. A Next.js proxy runs before the page and never sees one.
        </Trans>
      </p>
    )
  } else {
    body = (
      <PanelBody error={error} retry={retry}>
        <TrafficRankedList
          rows={fresh || rows?.length ? rows : null}
          showShare={!problems}
          onRowClick={row => onAddFilter('$pathname', row.label)}
          isActive={row => hasFilter(filters, '$pathname', row.label)}
          renderLeading={problems ? statusLeading : undefined}
          dimensionLabel={t`Page`}
          metricControl={t`Requests`}
        />
      </PanelBody>
    )
  }

  const title = t`Pages`
  return (
    <OverviewTileShell
      title={title}
      footer={i18n._(tab.footer)}
      className="min-h-[420px]"
      meta={<TabStrip tabs={PAGE_TABS} activeId={tab.id} onSelect={setActiveId} />}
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
      <div className="absolute inset-0">{body}</div>
    </OverviewTileShell>
  )
}

const AI_VISIT_TABS = [
  { id: 'sources', label: msg`Sources`, property: '$referrerDomain', dimension: msg`Source` },
  { id: 'landing', label: msg`Landing pages`, property: '$pathname', dimension: msg`Page` },
] as const

const AiVisitsPanel = ({ navName, range, granularity }: Period & { navName: string }) => {
  const [activeId, setActiveId] = useState<(typeof AI_VISIT_TABS)[number]['id']>('sources')
  const tab = AI_VISIT_TABS.find(candidate => candidate.id === activeId) ?? AI_VISIT_TABS[0]
  const baseQuery = useMemo(() => buildAiVisitsBreakdownQuery(navName, tab.property), [navName, tab])
  const { result, fresh, error, retry } = useTrafficQuery(baseQuery, range, granularity, `overview-ai-visits-${tab.id}`)
  const rows = useMemo(() => {
    if (result.case === undefined) return null
    return result.case === 'trends' ? rankSessionBreakdown(result.value.series) : []
  }, [result])

  return (
    <OverviewTileShell
      title={i18n._(AI_VISITS_LABEL)}
      footer={t`visits by where they started`}
      className="min-h-[420px]"
      meta={<TabStrip tabs={AI_VISIT_TABS} activeId={tab.id} onSelect={setActiveId} />}
    >
      <div className="absolute inset-0">
        <PanelBody error={error} retry={retry}>
          <TrafficRankedList
            rows={fresh || rows?.length ? rows : null}
            renderLeading={tab.id === 'sources' ? sourceLeading : undefined}
            dimensionLabel={i18n._(tab.dimension)}
            metricControl={t`Visits`}
          />
        </PanelBody>
      </div>
    </OverviewTileShell>
  )
}

const CrawlerSetupHint = () => {
  const sdk = (
    <span translate="no" className="font-mono">
      {CRAWLERS_SDK}
    </span>
  )
  return (
    <div className="flex flex-col items-center justify-center py-10 text-center">
      <Bot className="mb-3 size-8 opacity-15" />
      <p className="mb-1 text-sm font-medium">
        <Trans>No crawler requests yet</Trans>
      </p>
      <p className="max-w-md text-[13px] text-muted-foreground">
        <Trans>
          Crawlers don't run JavaScript, so the web SDK never sees them. Add {sdk} to your server to see which AI
          products and search engines read your site.
        </Trans>
        {sentenceGap()}
        <a
          href={SETUP_DOCS_URL}
          target="_blank"
          rel="noreferrer"
          className="text-link hover:underline underline-offset-4"
        >
          <Trans>Set it up</Trans>
        </a>
      </p>
    </div>
  )
}

// Not cross-filtered with the traffic view: crawler requests have a page but no geo, device, referrer
// or UTM, so most of its filters would empty this section.
export const CrawlerSection = ({
  hasRequests,
  reportsStatusCodes,
  navName,
  globalTimeRange,
  globalGranularity,
  compareTo,
}: GlobalOverrides & { hasRequests: boolean; reportsStatusCodes: boolean; navName?: string; compareTo: CompareTo }) => {
  const range = useMemo(() => globalTimeRange ?? resolveOverviewDefaultRange(), [globalTimeRange])
  const granularity = globalGranularity ?? autoGranularity(range)

  const [filters, setFilters] = useState<ActiveFilter[]>([])
  const addFilter = useCallback((property: string, value: string) => {
    trackFeature({ featureId: 'overview.crawlers.filter', featureName: 'Filter crawlers' })
    setFilters(prev => toggleFilter(prev, property, value))
  }, [])
  const dropFilter = useCallback(
    (property: string, value: string) => setFilters(prev => removeFilter(prev, property, value)),
    [],
  )
  const clearFilters = useCallback(() => setFilters([]), [])

  const [selected, setSelected] = useState<TileId>('answers')
  const visitsNav = selected === AI_VISITS ? navName : undefined
  const chartPurpose = selected === AI_VISITS ? 'answers' : selected
  const visitsLabel = i18n._(AI_VISITS_LABEL)
  const chartLabel = visitsNav ? visitsLabel : purposeLabel(chartPurpose)
  const chartQuery = useMemo(() => {
    if (visitsNav) return buildAiVisitsQuery(visitsNav, InsightType.TRENDS)
    return buildCrawlerPurposeQuery(chartPurpose, InsightType.TRENDS, filters)
  }, [visitsNav, chartPurpose, filters])

  const period = { range, granularity }
  const description = [
    t`What AI products, search engines and SEO tools do with your site, as your server reports them, and the visits AI sends you.`,
    hasRequests && t`Click a crawler or a page to filter this section.`,
  ]

  return (
    <section data-lost-on-reload={filters.length > 0 || undefined} className="flex flex-col gap-4">
      <OverviewSectionHeader
        title={t`AI and search crawlers`}
        description={description.filter(Boolean).join(sentenceGap())}
      />
      {hasRequests ? (
        <>
          <TrafficFilterBar filters={filters} onRemove={dropFilter} onClear={clearFilters} />
          <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3', navName ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
            {CRAWLER_PURPOSES.map(purpose => (
              <DeferredTile key={purpose} title={purposeLabel(purpose)} className="h-[9.25rem]">
                <PurposeTile
                  purpose={purpose}
                  selected={!visitsNav && purpose === chartPurpose}
                  onSelect={setSelected}
                  filters={filters}
                  compareTo={compareTo}
                  {...period}
                />
              </DeferredTile>
            ))}
            {navName && (
              <DeferredTile title={visitsLabel} className="h-[9.25rem]">
                <AiVisitsTile
                  navName={navName}
                  selected={!!visitsNav}
                  onSelect={setSelected}
                  compareTo={compareTo}
                  {...period}
                />
              </DeferredTile>
            )}
          </div>
          <DeferredTile title={chartLabel} className="h-[420px]">
            <TrafficChartTile
              tileIndex={tileIndex(visitsNav ? AI_VISITS : chartPurpose)}
              statLabel={chartLabel}
              navName={visitsNav || CRAWLER_REQUEST_EVENT}
              query={chartQuery}
              queryKeyPrefix={`overview-crawlers-chart-${visitsNav ? AI_VISITS : chartPurpose}`}
              compareTo={compareTo}
              {...period}
            />
          </DeferredTile>
          {/* As tall as the table's tile before its rows arrive. */}
          <DeferredTile title={t`Who reads your site`} className="h-[254px]">
            <CrawlerTable
              filters={filters}
              reportsStatusCodes={reportsStatusCodes}
              onAddFilter={addFilter}
              {...period}
            />
          </DeferredTile>
          <div className={cn('grid grid-cols-1 gap-3.5', navName && 'lg:grid-cols-2')}>
            <DeferredTile title={t`Pages`} className="min-h-[420px]">
              <CrawlerPagesPanel
                filters={filters}
                reportsStatusCodes={reportsStatusCodes}
                onAddFilter={addFilter}
                {...period}
              />
            </DeferredTile>
            {navName && (
              <DeferredTile title={visitsLabel} className="min-h-[420px]">
                <AiVisitsPanel navName={navName} {...period} />
              </DeferredTile>
            )}
          </div>
        </>
      ) : (
        <CrawlerSetupHint />
      )}
    </section>
  )
}
