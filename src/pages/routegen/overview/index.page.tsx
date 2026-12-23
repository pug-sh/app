import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Clock, HistoryIcon, LayoutDashboard } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import Page from '@/components/layout/page'
import { SECTION_DESCRIPTIONS } from '@/components/layout/sections'
import NoProject from '@/components/no-project'
import { OptionChip } from '@/components/option-chip'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { readTimeGranularityQueryParams, writeTimeGranularityQueryParams } from '@/hooks/use-filter-query-params'
import { clampGranularity, clampRange, granularityDisabledReason, resolveTileGranularity } from '@/lib/granularity'
import type { CompareTo } from '../dashboards/compare-query'
import { PageZoomContext } from '../dashboards/insight-tile-content'
import { NotesControl } from '../insights/charts/notes-control'
import { NotesPrint } from '../insights/charts/notes-print'
import { GRANULARITIES } from '../insights/constants'
import AnalyticsMode from './analytics-mode'
import {
  fetchOverviewSchemaAtom,
  overviewModeAtom,
  overviewSchemaAtom,
  overviewSchemaErrorAtom,
} from './overview.atoms'
import { OverviewSkeleton } from './overview-skeleton'
import SetupMode from './setup-mode'
import TrafficAnalyticsMode from './traffic-analytics-mode'
import {
  type OverviewMode,
  readCompareTo,
  readTrafficStat,
  resolveOverviewDefaultRange,
  writeCompareParam,
  writeTrafficStatParam,
} from './url-state'

const GLOBAL_GRANULARITIES = [{ label: 'Auto', value: Granularity.UNSPECIFIED }, ...GRANULARITIES] as const

const MODE_OPTIONS = [
  { label: 'Traffic analytics', value: 'traffic' },
  { label: 'Product analytics', value: 'product' },
] as const satisfies readonly { label: string; value: OverviewMode }[]

const COMPARE_OPTIONS = [
  { label: 'Previous period', value: 'prior' },
  { label: '1 week ago', value: '1w' },
  { label: '4 weeks ago', value: '4w' },
  { label: '1 month ago', value: '1m' },
  { label: '1 year ago', value: '1y' },
  { label: 'Off', value: 'off' },
] as const satisfies readonly { label: string; value: CompareTo }[]

const Overview = () => {
  const project = useAtomValue(activeProjectAtom)
  const schema = useAtomValue(overviewSchemaAtom)
  const error = useAtomValue(overviewSchemaErrorAtom)
  const fetchSchema = useSetAtom(fetchOverviewSchemaAtom)

  const initialOverrides = useMemo(() => readTimeGranularityQueryParams(), [])
  const [mode, setMode] = useAtom(overviewModeAtom)
  const [trafficStat, setTrafficStat] = useState(() => readTrafficStat())
  // One setting for every dashed line and delta on the page, in both modes.
  const [compareTo, setCompareTo] = useState(() => readCompareTo())
  // Both modes land on the last 24 hours when no window is pinned. An untouched default stays out of
  // the URL (see rangeIsDefault below), so a reload and a mode toggle restore the same window instead
  // of dropping product to its tiles' own longer ranges only after a reload.
  const [globalTimeRange, setGlobalTimeRange] = useState<TimeRange | undefined>(
    () => initialOverrides.timeRange ?? resolveOverviewDefaultRange(),
  )
  // Stores only the user's explicit pick. UNSPECIFIED means "auto-derive from time range"
  // and the derivation happens at the consumption point below, so it stays in sync as the
  // user changes the time-range picker.
  const [globalGranularity, setGlobalGranularity] = useState<Granularity>(
    () => initialOverrides.granularity ?? Granularity.UNSPECIFIED,
  )
  // An untouched default stays out of the URL, the way the traffic stat does: pinning tf/tt would
  // freeze a rolling window into every shared link, and drop the preset name on reload.
  const [rangeIsDefault, setRangeIsDefault] = useState(() => !initialOverrides.timeRange)

  useEffect(() => {
    if (project) fetchSchema()
  }, [fetchSchema, project])

  useEffect(() => {
    writeTimeGranularityQueryParams({
      timeRange: rangeIsDefault ? undefined : globalTimeRange,
      granularity: globalGranularity,
    })
  }, [globalGranularity, globalTimeRange, rangeIsDefault])

  useEffect(() => {
    writeTrafficStatParam(mode, trafficStat)
  }, [mode, trafficStat])

  useEffect(() => {
    writeCompareParam(compareTo)
  }, [compareTo])

  // Both modes default to the last 24 hours, so a toggle just carries the current window over. The
  // one exception: entering traffic with the range explicitly unset re-pins the default, so the picker
  // reflects the 24h window the traffic panels fall back to rather than reading "Default range" over
  // live data. Product tolerates an unset window (its tiles have their own ranges), so it needs no fixup.
  const handleModeChange = (next: OverviewMode) => {
    setMode(next)
    if (next === 'traffic' && !globalTimeRange) {
      const defaultRange = resolveOverviewDefaultRange()
      setGlobalTimeRange(defaultRange)
      setRangeIsDefault(true)
      setGlobalGranularity(g => clampGranularity(g, defaultRange))
    }
  }

  // Keep range and granularity backend-valid: cap a range too wide for any granularity, then
  // bump an explicit granularity that no longer fits to the finest that still fits (Auto stays Auto).
  const handleGlobalTimeRangeChange = useCallback((range: TimeRange | undefined) => {
    const clamped = clampRange(range)
    setGlobalTimeRange(clamped)
    setRangeIsDefault(false)
    setGlobalGranularity(g => clampGranularity(g, clamped))
  }, [])

  // The window every traffic panel draws: the picked range, else the last 24 hours. Resolved here
  // rather than in each panel, so the panels and the notes on them read one window.
  const trafficRange = useMemo(() => globalTimeRange ?? resolveOverviewDefaultRange(), [globalTimeRange])

  if (!project) return <NoProject title="Overview" icon={LayoutDashboard} />

  const hasEvents = (schema?.events.length ?? 0) > 0
  const tileGranularityOverride = resolveTileGranularity(globalGranularity, globalTimeRange)
  // Without a range each product tile draws one of its own, and no one of those is the page's to change.
  const zoomPage = mode === 'traffic' || globalTimeRange ? handleGlobalTimeRangeChange : undefined

  // Traffic vs product analytics body, once the schema has loaded (the caller narrows it non-null).
  const renderAnalyticsBody = (loadedSchema: NonNullable<typeof schema>) =>
    mode === 'traffic' ? (
      <TrafficAnalyticsMode
        schema={loadedSchema}
        selectedStat={trafficStat}
        onSelectStat={setTrafficStat}
        globalTimeRange={trafficRange}
        globalGranularity={tileGranularityOverride}
        compareTo={compareTo}
      />
    ) : (
      <AnalyticsMode
        globalTimeRange={globalTimeRange}
        globalGranularity={tileGranularityOverride}
        compareTo={compareTo}
      />
    )

  const showsActions = !error && (!schema || hasEvents)
  const pageActions = showsActions ? (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <OptionChip label="view" options={MODE_OPTIONS} value={mode} onChange={handleModeChange} />
      <DateRangePicker
        value={globalTimeRange}
        onChange={handleGlobalTimeRangeChange}
        allowUnset
        unsetLabel="Default range"
      />
      <OptionChip
        label="granularity"
        icon={Clock}
        options={GLOBAL_GRANULARITIES}
        value={globalGranularity}
        onChange={setGlobalGranularity}
        isOptionDisabled={v => granularityDisabledReason(v, globalTimeRange)}
      />
      <OptionChip
        label="compare"
        icon={HistoryIcon}
        options={COMPARE_OPTIONS}
        value={compareTo}
        onChange={setCompareTo}
      />
      <NotesControl />
      <ProjectLink href="/dashboards" className="ml-1 text-xs text-link hover:underline underline-offset-4">
        Build your own →
      </ProjectLink>
    </div>
  ) : null

  // A null schema means there is none to draw yet, the last visit's or the server's. Don't reintroduce an in-flight
  // flag, which reads false on the first commit and flashes the setup screen over a project that has events.
  return (
    <Page title="Overview" description={SECTION_DESCRIPTIONS.overview} actions={pageActions}>
      {error ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <LayoutDashboard className="mb-4 size-10 opacity-15" />
          <p className="mb-1 text-sm font-medium">{error}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchSchema()}>
            Retry
          </Button>
        </div>
      ) : !schema ? (
        <OverviewSkeleton mode={mode} stat={trafficStat} granularity={tileGranularityOverride} />
      ) : hasEvents ? (
        // Each chart reads its notes over the window it draws (DashboardInsightContent), so product
        // tiles with no range read their own windows too.
        <PageZoomContext value={zoomPage}>{renderAnalyticsBody(schema)}</PageZoomContext>
      ) : (
        <SetupMode project={project} />
      )}
      <NotesPrint />
    </Page>
  )
}

export default Overview
