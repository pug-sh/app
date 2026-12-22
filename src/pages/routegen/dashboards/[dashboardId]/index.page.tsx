import { create } from '@bufbuild/protobuf'
import { atom, useAtomValue, useSetAtom } from 'jotai'
import { LayoutGrid } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackEvent, trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { type Dashboard, DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { customerIdAtom } from '@/auth/jwt.atoms'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { filterViolation } from '@/components/event-filters/filter-validation'
import Page from '@/components/layout/page'
import LoadingSpinner from '@/components/loading-spinner'
import NoProject from '@/components/no-project'
import { activeProjectAtom } from '@/data/workspace.atoms'
import {
  readPropFiltersParam,
  readTimeGranularityQueryParams,
  writePropFiltersParam,
  writeTimeGranularityQueryParams,
} from '@/hooks/use-filter-query-params'
import { isDashboardTimeRangePreset, refreshTimeRange, resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { autoGranularity, clampGranularity, clampRange, resolveTileGranularity } from '@/lib/granularity'
import { useProjectNavigate } from '@/lib/project-path'
import { useRouteParams } from '@/lib/route-params'
import { toastRPCError } from '@/lib/rpc-error'
import { NotesPrint } from '../../insights/charts/notes-print'
import { newDashboardDraftKey, UNTITLED_DASHBOARD_NAME } from '../constants'
import { deleteDashboardAtom, fetchDashboardAtom, setDashboardVisibilityAtom } from '../dashboard.atoms'
import { DashboardFilterBar } from '../dashboard-filter-bar'
import { type DashboardDeleteTarget } from '../delete-confirmation'
import { EditBar, SavedMark } from '../edit-bar'
import { PageZoomContext } from '../insight-tile-content'
import { withAnswerTime } from '../stored-answers'
import { DashboardEmptyState } from '../tiles'
import { useDuplicateDashboard } from '../use-duplicate-dashboard'
import { DashboardCanvas } from './dashboard-canvas'
import { DashboardHeader } from './dashboard-header'
import { useDashboardEditor } from './use-dashboard-editor'

// "Auto" derives from the range; an explicit saved pick is clamped to that range's cap. The two
// helpers use deliberately different ladders, so this must not collapse into one call.
const resolveDefaultGranularity = (dashboard: Dashboard, range: TimeRange) => {
  if (dashboard.defaultGranularity === Granularity.UNSPECIFIED) return autoGranularity(range)
  return clampGranularity(dashboard.defaultGranularity, range)
}

export const DashboardDetail = ({ fresh = false }: { fresh?: boolean }) => {
  const params = useRouteParams<{ dashboardId: string }>()
  const project = useAtomValue(activeProjectAtom)
  const customerId = useAtomValue(customerIdAtom)
  const dashboardId = fresh ? (project ? newDashboardDraftKey(project.id, customerId) : undefined) : params.dashboardId
  const fetchDashboard = useSetAtom(fetchDashboardAtom)
  const deleteDashboard = useSetAtom(deleteDashboardAtom)
  const setVisibility = useSetAtom(setDashboardVisibilityAtom)
  const duplicateDashboard = useDuplicateDashboard()
  const navigate = useProjectNavigate()

  // Global time and granularity controls, mirrored to the URL query string, all but the dashboard's own range (below).
  const initialGlobalOverrides = useMemo(() => readTimeGranularityQueryParams(), [])
  const [globalTimeRange, setGlobalTimeRange] = useState<TimeRange | undefined>(() => initialGlobalOverrides.timeRange)
  const [globalGranularity, setGlobalGranularity] = useState(() => {
    if (initialGlobalOverrides.granularity !== undefined) return initialGlobalOverrides.granularity
    return autoGranularity(initialGlobalOverrides.timeRange)
  })

  // Whether the range is the dashboard's own. That one stays out of the URL: as times, a reload the next day would ask
  // for yesterday's window, which no stored answer matches.
  const [ownRange, setOwnRange] = useState(false)

  useEffect(() => {
    writeTimeGranularityQueryParams({
      timeRange: ownRange ? undefined : globalTimeRange,
      granularity: globalGranularity,
    })
  }, [globalGranularity, globalTimeRange, ownRange])

  // Dashboard data
  // The fields the change count compares, set as a fetched one has them: the editor spreads its draft, which drops a
  // field left unset, and the count then reads it as edited.
  const [dashboard, setDashboard] = useState<Dashboard | null>(() =>
    fresh
      ? create(DashboardSchema, {
          displayName: UNTITLED_DASHBOARD_NAME,
          description: '',
          defaultTimeRange: TimeRangePreset.UNSPECIFIED,
          defaultGranularity: Granularity.UNSPECIFIED,
        })
      : null,
  )
  const [loading, setLoading] = useState(false)
  const [editBarAnchor, setEditBarAnchor] = useState<HTMLDivElement | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Seed the global range/granularity from the dashboard's saved default the first time it
  // loads, but only when the user didn't arrive with an explicit range in the URL (a
  // shared/bookmarked link wins), and only once per dashboard (so it never clobbers a pick
  // made afterward, including after a save). With no saved default the controls stay empty
  // and each tile falls back to its own range.
  const seededDashboardIdRef = useRef<string | null>(null)
  const seedGlobalControls = useCallback(
    (loaded: Dashboard) => {
      if (seededDashboardIdRef.current === loaded.id) return
      seededDashboardIdRef.current = loaded.id
      if (initialGlobalOverrides.timeRange || !isDashboardTimeRangePreset(loaded.defaultTimeRange)) return
      const range = resolveDashboardTimeRangePreset(loaded.defaultTimeRange)
      setGlobalTimeRange(range)
      setOwnRange(true)
      // Keep a URL granularity if present, clamped to the range's cap: it was picked for the range the dashboard had
      // then. Else honor the saved default granularity, else derive it from the range ("Auto").
      const urlGranularity = initialGlobalOverrides.granularity
      if (urlGranularity === undefined) setGlobalGranularity(resolveDefaultGranularity(loaded, range))
      else setGlobalGranularity(clampGranularity(urlGranularity, range))
    },
    [initialGlobalOverrides],
  )

  const loadDashboard = useCallback(async () => {
    if (!dashboardId || fresh) return
    setLoading(true)
    setError(null)
    try {
      const nextDashboard = await fetchDashboard(dashboardId)
      // Batched with setDashboard: seeding after the tiles mounted made every tile query twice.
      if (nextDashboard) seedGlobalControls(nextDashboard)
      setDashboard(nextDashboard)
    } catch (err) {
      console.error('fetchDashboard failed:', err)
      reportError(err)
      setError('Failed to load dashboard')
      setDashboard(null)
    } finally {
      setLoading(false)
    }
  }, [dashboardId, fresh, fetchDashboard, seedGlobalControls])

  useEffect(() => {
    if (project) loadDashboard()
  }, [loadDashboard, project])

  // page_view can't say which dashboard was opened (sanitizeUrl masks the id out of $url), so the id
  // rides as a property. The ref keeps a refetch or a save from sending it again.
  const trackedViewRef = useRef<string | null>(null)
  useEffect(() => {
    if (fresh || !dashboard || trackedViewRef.current === dashboard.id) return
    trackedViewRef.current = dashboard.id
    trackEvent('dashboard_viewed', { dashboardId: dashboard.id })
  }, [fresh, dashboard])

  // Global filters, mirrored to the URL query string.
  const [restoredFilters] = useState(() => {
    const { filters, dropped } = readPropFiltersParam()
    const violations = filters.map(filterViolation)
    return {
      filters: filters.filter((_, i) => !violations[i]),
      dropped,
      refused: filters.flatMap((filter, i) => (violations[i] ? [`${filter.property}: ${violations[i]}`] : [])),
    }
  })
  const [globalFilters, setGlobalFilters] = useState(restoredFilters.filters)
  useEffect(() => {
    const { dropped, refused } = restoredFilters
    if (dropped + refused.length > 0) {
      toast.warning('Could not restore some dashboard filters from URL', {
        id: 'dashboard-filter-parse-warning',
        description: refused.join('. ') || undefined,
      })
    }
  }, [restoredFilters])
  useEffect(() => {
    writePropFiltersParam(globalFilters)
  }, [globalFilters])
  const handleGlobalFiltersChange = (filters: ActiveFilter[]) => {
    // An emptied in chip is a removal; any other filter that can't run is refused, keeping the one it replaced.
    const next = filters.filter(filter => filter.kind !== 'multi' || filter.values.length > 0)
    for (const filter of next) {
      const violation = filterViolation(filter)
      if (violation) {
        toast.error(`Could not apply the ${filter.property} filter`, { description: violation })
        return
      }
    }
    if (next.length > globalFilters.length) {
      trackFeature({ featureId: 'dashboard.filters', featureName: 'Dashboard filters' })
    }
    setGlobalFilters(next)
  }

  // Clearing the range restores the dashboard's saved default. The seed above only runs once
  // per id, so without this tiles drop to the hardcoded 7-day fallback and never come back.
  const handleGlobalTimeRangeChange = useCallback(
    (range: TimeRange | undefined) => {
      if (!range && dashboard && isDashboardTimeRangePreset(dashboard.defaultTimeRange)) {
        const restored = resolveDashboardTimeRangePreset(dashboard.defaultTimeRange)
        setGlobalTimeRange(restored)
        setOwnRange(true)
        setGlobalGranularity(resolveDefaultGranularity(dashboard, restored))
        return
      }
      const clamped = clampRange(range)
      setGlobalTimeRange(clamped)
      setOwnRange(false)
      setGlobalGranularity(g => clampGranularity(g, clamped))
    },
    [dashboard],
  )

  // Each tile reports the time of its oldest answer to an atom of the page's own, so an answer re-renders the header's
  // line rather than every tile.
  const [refreshes, setRefreshes] = useState(0)
  const [answerTimes] = useState(() => atom<ReadonlyMap<string, number>>(new Map()))
  const setAnswerTimes = useSetAtom(answerTimes)
  const reportAnswer = useCallback(
    (tileId: string, computedAt: Date | undefined) =>
      setAnswerTimes(times => withAnswerTime(times, tileId, computedAt)),
    [setAnswerTimes],
  )
  const refreshedRange = useCallback(() => {
    // The own range has no preset label to resolve again, so resolve the saved default: an edit may have changed it.
    if (ownRange && dashboard) return resolveDashboardTimeRangePreset(dashboard.defaultTimeRange)
    return refreshTimeRange(globalTimeRange)
  }, [ownRange, dashboard, globalTimeRange])
  const storedAnswers = useMemo(() => {
    const refreshed = () => {
      const range = refreshedRange()
      return { range, granularity: resolveTileGranularity(clampGranularity(globalGranularity, range), range) }
    }
    return { refreshes, report: reportAnswer, refreshed }
  }, [refreshes, reportAnswer, refreshedRange, globalGranularity])
  const handleRefresh = () => {
    trackFeature({ featureId: 'dashboard.refresh', featureName: 'Refresh dashboard' })
    const range = refreshedRange()
    setGlobalTimeRange(range)
    setGlobalGranularity(granularity => clampGranularity(granularity, range))
    setRefreshes(count => count + 1)
  }

  // Resolve "Auto" to a concrete granularity before handing it to tiles; otherwise tiles fall back
  // to their own saved granularity against the global range, which may exceed its cap.
  const tileGranularityOverride = resolveTileGranularity(globalGranularity, globalTimeRange)

  // Edit/draft state machine (selection, tile mutations, save/discard/resume).
  const editor = useDashboardEditor({
    dashboardId,
    dashboard,
    setDashboard,
    fresh,
    onDiscardFresh: () => navigate('/dashboards', { replace: true }),
  })
  useEffect(() => {
    if (fresh && dashboard?.id) navigate(`/dashboards/${dashboard.id}`, { replace: true })
  }, [fresh, dashboard, navigate])

  // Sharing flow (view-mode only; operates on the saved dashboard, not the draft).
  const [sharing, setSharing] = useState(false)

  const handleTogglePublic = useCallback(
    async (next: boolean) => {
      if (!dashboard) return
      setSharing(true)
      try {
        setDashboard(await setVisibility({ dashboard, isPublic: next }))
      } catch (err) {
        toastRPCError(err, 'Failed to update sharing')
      } finally {
        setSharing(false)
      }
    },
    [dashboard, setVisibility],
  )

  // Delete flow
  const [deleteTarget, setDeleteTarget] = useState<DashboardDeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)

  const requestDeleteDashboard = useCallback(() => {
    if (!dashboard) return
    setDeleteTarget({
      type: 'dashboard',
      dashboardId: dashboard.id,
      displayName: dashboard.displayName || UNTITLED_DASHBOARD_NAME,
    })
  }, [dashboard])

  const handleConfirmDelete = useCallback(async () => {
    if (!dashboard || !deleteTarget) return
    setDeleting(true)
    try {
      await deleteDashboard(deleteTarget.dashboardId)
      setDeleteTarget(null)
      navigate('/dashboards', { replace: true })
    } catch (err) {
      toastRPCError(err, 'Failed to delete dashboard')
      setDeleting(false)
    }
  }, [dashboard, deleteDashboard, deleteTarget, navigate])

  if (!project) return <NoProject title="Dashboards" icon={LayoutGrid} />

  if (loading) {
    return (
      <Page title="Dashboards" description="Loading dashboard">
        <LoadingSpinner />
      </Page>
    )
  }

  if (error) {
    return (
      <Page title="Dashboards" description="Dashboard unavailable">
        <DashboardEmptyState title={error} description="Try reloading this dashboard." />
      </Page>
    )
  }

  if (!dashboard) {
    return (
      <Page title="Dashboards" description="Dashboard unavailable">
        <DashboardEmptyState title="Dashboard not found" description="This dashboard may have been removed." />
      </Page>
    )
  }

  const tiles = editor.effectiveDashboard?.tiles ?? []
  const editBarProps = {
    dirtyCount: editor.dirtyCount,
    saving: editor.saving,
    canSave: editor.canSave,
    onSave: editor.handleSave,
    onDiscard: editor.handleDiscard,
    lastChange: editor.lastChange,
    canUndo: editor.canUndo,
    canRedo: editor.canRedo,
    onUndo: editor.undo,
    onRedo: editor.redo,
    onAdd: editor.openPicker,
    shortcutsOpen: editor.shortcutsOpen,
    onShortcutsOpenChange: editor.setShortcutsOpen,
  }
  const header = (
    <DashboardHeader
      dashboard={dashboard}
      editing={editor.mode === 'edit'}
      meta={editor.effectiveDashboard}
      autoFocusName={editor.autoFocusName}
      onPatchMeta={editor.patchDraftMeta}
      globalTimeRange={globalTimeRange}
      globalGranularity={globalGranularity}
      onTimeRangeChange={handleGlobalTimeRangeChange}
      onGranularityChange={setGlobalGranularity}
      answerTimes={answerTimes}
      onRefresh={handleRefresh}
      canEdit={editor.canEdit && editor.resumeBanner === 'none'}
      onEdit={() => editor.enterEditMode()}
      onDuplicate={() => duplicateDashboard(dashboard)}
      onRequestDelete={requestDeleteDashboard}
      deleting={deleting}
      shareId={dashboard.shareId}
      sharing={sharing}
      onTogglePublic={handleTogglePublic}
      editActions={
        <div ref={setEditBarAnchor} className="min-w-0">
          <EditBar variant="inline" {...editBarProps} />
        </div>
      }
      saved={editor.savedAt ? <SavedMark key={editor.savedAt} /> : null}
      filters={
        tiles.some(tile => tile.content.case === 'insight') ? (
          <DashboardFilterBar tiles={tiles} filters={globalFilters} onChange={handleGlobalFiltersChange} />
        ) : null
      }
    />
  )

  // Without a range each tile draws one of its own, and no one of those is the page's to change. While the dashboard is
  // edited, the header doesn't have the picker that leads back out.
  const zoomPage = globalTimeRange && editor.mode === 'view' ? handleGlobalTimeRangeChange : undefined

  return (
    <Page title={dashboard.displayName} description={dashboard.description} header={header}>
      <PageZoomContext value={zoomPage}>
        <DashboardCanvas
          editor={editor}
          editBarAnchor={editBarAnchor}
          globalTimeRange={globalTimeRange}
          tileGranularityOverride={tileGranularityOverride}
          globalFilters={globalFilters}
          storedAnswers={storedAnswers}
          deleteTarget={deleteTarget}
          deleting={deleting}
          onCancelDelete={() => setDeleteTarget(null)}
          onConfirmDelete={handleConfirmDelete}
        />
      </PageZoomContext>
      <NotesPrint />
    </Page>
  )
}

const DashboardDetailRoute = () => {
  const { dashboardId } = useRouteParams<{ dashboardId: string }>()
  return <DashboardDetail key={dashboardId} />
}

export default DashboardDetailRoute
