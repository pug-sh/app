import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { atom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { LayoutGrid } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackEvent, trackFeature } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  type Dashboard,
  DashboardSchema,
  type DashboardTile,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { customerIdAtom } from '@/auth/jwt.atoms'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { filterViolation } from '@/components/event-filters/filter-validation'
import { filterSubject } from '@/components/event-filters/visit-filters'
import Page from '@/components/layout/page'
import { SECTION_LABELS } from '@/components/layout/sections'
import NoProject from '@/components/no-project'
import { Button } from '@/components/ui/button'
import { forgetDashboard, recallDashboard, rememberDashboard } from '@/data/remembered'
import { activeProjectAtom } from '@/data/workspace.atoms'
import {
  readPropFiltersParam,
  readTimeGranularityQueryParams,
  writePropFiltersParam,
  writeTimeGranularityQueryParams,
} from '@/hooks/use-filter-query-params'
import { isDashboardTimeRangePreset, refreshTimeRange, resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { autoGranularity, clampGranularity, clampRange, isShortFor, resolveTileGranularity } from '@/lib/granularity'
import { i18n } from '@/lib/language'
import { useProjectNavigate } from '@/lib/project-path'
import { useRouteParams } from '@/lib/route-params'
import { toastRPCError } from '@/lib/rpc-error'
import { NotesPrint } from '../../insights/charts/notes-print'
import { keepsGranularity, tileGranularity } from '../board-granularity'
import { newDashboardDraftKey, untitledDashboard } from '../constants'
import {
  dashboardListAtom,
  deleteDashboardAtom,
  fetchDashboardAtom,
  type ShareChange,
  shareDashboardAtom,
} from '../dashboard.atoms'
import { DashboardFilterBar } from '../dashboard-filter-bar'
import { type DashboardDeleteTarget } from '../delete-confirmation'
import { replacesCopy } from '../draft-state'
import { EditBar, FloatingEditBar, SavedMark } from '../edit-bar'
import { PageZoomContext } from '../insight-tile-content'
import { withAnswerTime } from '../stored-answers'
import { DashboardEmptyState } from '../tiles'
import { useDuplicateDashboard } from '../use-duplicate-dashboard'
import { DashboardCanvas } from './dashboard-canvas'
import { DashboardHeader } from './dashboard-header'
import { DashboardSkeleton } from './dashboard-skeleton'
import { useDashboardEditor } from './use-dashboard-editor'

// "Auto" derives from the range; an explicit saved pick is clamped to that range's cap. The two
// helpers use deliberately different ladders, so this must not collapse into one call.
const resolveDefaultGranularity = (dashboard: Dashboard | null, range: TimeRange) => {
  if (!dashboard || dashboard.defaultGranularity === Granularity.UNSPECIFIED) return autoGranularity(range)
  return clampGranularity(dashboard.defaultGranularity, range)
}

// What the page draws, and by what. On a picked range that is too short for the dashboard's weeks or months, tiles go
// by day (`byDay`), but for those that keep them. A granularity that somebody picked (`isPicked`) holds for every tile,
// and only that one goes into the address: days would stay there for a longer range. One from the menu (`fromMenu`)
// always counts as picked. From an address, the dashboard's own does on a short range, where it makes a difference, and
// until the dashboard is read: an address had it once, whether anybody had picked it or not.
const controlsFor = (
  asked: {
    range: TimeRange | undefined
    own: boolean
    pickedGranularity: Granularity | undefined
    fromMenu: boolean
  },
  dashboard: Dashboard | null,
) => {
  const { range, own, pickedGranularity } = asked
  const ownGranularity = range ? resolveDefaultGranularity(dashboard, range) : Granularity.UNSPECIFIED
  // Clamped to the range's cap: it may have been picked for another. What comes out then, nobody picked.
  const picked = clampGranularity(pickedGranularity ?? Granularity.UNSPECIFIED, range)
  const fromMenu = asked.fromMenu && picked === pickedGranularity
  const short = !own && range !== undefined && isShortFor(ownGranularity, range)
  const counts = fromMenu || !dashboard || short || picked !== ownGranularity
  const isPicked = picked !== Granularity.UNSPECIFIED && counts
  const granularity = isPicked ? picked : ownGranularity
  return { range, own, pickedGranularity, fromMenu, granularity, isPicked, byDay: short && !isPicked }
}

// What a dashboard opens on. A picked range (from the URL, a shared or bookmarked link) wins over the saved default;
// with neither, the range stays empty and each tile draws the last 7 days.
const openingControls = (
  picked: { timeRange?: TimeRange; granularity?: Granularity; fromMenu?: boolean },
  dashboard: Dashboard | null,
) => {
  const { timeRange, granularity: pickedGranularity, fromMenu = false } = picked
  if (timeRange || !isDashboardTimeRangePreset(dashboard?.defaultTimeRange)) {
    return controlsFor({ range: timeRange, own: false, pickedGranularity, fromMenu }, dashboard)
  }
  const range = resolveDashboardTimeRangePreset(dashboard.defaultTimeRange)
  return controlsFor({ range, own: true, pickedGranularity, fromMenu }, dashboard)
}

export const DashboardDetail = ({ fresh = false }: { fresh?: boolean }) => {
  const params = useRouteParams<{ dashboardId: string }>()
  const project = useAtomValue(activeProjectAtom)
  const customerId = useAtomValue(customerIdAtom)
  const dashboardId = fresh ? (project ? newDashboardDraftKey(project.id, customerId) : undefined) : params.dashboardId
  const fetchDashboard = useSetAtom(fetchDashboardAtom)
  const deleteDashboard = useSetAtom(deleteDashboardAtom)
  const shareDashboard = useSetAtom(shareDashboardAtom)
  const duplicateDashboard = useDuplicateDashboard()
  const navigate = useProjectNavigate()

  // The list holds every dashboard whole, and until it is read this browser may hold the one last open. A dashboard is
  // drawn from that copy at once and read again behind. An empty copy waits for the read: a list read during a first save
  // can hold the dashboard from before its tiles.
  const store = useStore()
  const [copy] = useState(() => {
    if (fresh || !project || !dashboardId) return null
    const listed = store.get(dashboardListAtom)
    if (!listed) return recallDashboard(customerId, project.id, dashboardId)
    return listed.find(({ id, tiles }) => id === dashboardId && tiles.length > 0) ?? null
  })

  // Global time and granularity controls, mirrored to the URL query string. All but the dashboard's own range (`own`): as
  // times, a reload the next day would ask for yesterday's window, which no stored answer matches.
  const [controls, setControls] = useState(() => openingControls(readTimeGranularityQueryParams(), copy))
  const { range: globalTimeRange, granularity: globalGranularity, own: ownRange, isPicked, byDay } = controls

  useEffect(() => {
    writeTimeGranularityQueryParams({
      timeRange: ownRange ? undefined : globalTimeRange,
      granularity: isPicked ? globalGranularity : undefined,
    })
  }, [globalGranularity, globalTimeRange, ownRange, isPicked])

  // Dashboard data
  // The fields the change count compares, set as a fetched one has them: the editor spreads its draft, which drops a
  // field left unset, and the count then reads it as edited.
  const [dashboard, drawDashboard] = useState<Dashboard | null>(() =>
    fresh
      ? create(DashboardSchema, {
          displayName: untitledDashboard(),
          description: '',
          defaultTimeRange: TimeRangePreset.UNSPECIFIED,
          defaultGranularity: Granularity.UNSPECIFIED,
        })
      : copy,
  )
  const [loading, setLoading] = useState(!fresh)
  const [editBarAnchor, setEditBarAnchor] = useState<HTMLDivElement | null>(null)
  // What was drawn when a read failed, null for nothing, so a save or a share that replaces it ends the failure too.
  const [failedOver, setFailedOver] = useState<Dashboard | null>()
  const readFailed = failedOver === dashboard
  const [missing, setMissing] = useState(false)

  // What an answer is compared with: by the time it lands a save can have replaced the dashboard, drawn yet or not.
  const shownRef = useRef(dashboard)
  const setDashboard = useCallback((next: Dashboard | null) => {
    shownRef.current = next
    drawDashboard(next)
  }, [])

  const loadDashboard = useCallback(async () => {
    if (!dashboardId || fresh) return
    const before = shownRef.current
    setLoading(true)
    try {
      const nextDashboard = await fetchDashboard(dashboardId)
      setFailedOver(undefined)
      if (!nextDashboard) {
        setMissing(true)
        return
      }
      const drawn = shownRef.current
      if (drawn && !replacesCopy(nextDashboard, drawn)) return
      // Batched with setDashboard: set after the tiles mounted, they made every tile query twice.
      setControls(prev =>
        prev.range && !prev.own
          ? controlsFor(prev, nextDashboard)
          : openingControls({ granularity: prev.pickedGranularity, fromMenu: prev.fromMenu }, nextDashboard),
      )
      setDashboard(nextDashboard)
    } catch (err) {
      console.error('fetchDashboard failed:', err)
      reportError(err)
      if (err instanceof ConnectError && err.code === Code.NotFound) {
        setFailedOver(undefined)
        setMissing(true)
      } else {
        setFailedOver(before)
      }
    } finally {
      setLoading(false)
    }
  }, [dashboardId, fresh, fetchDashboard, setDashboard])

  useEffect(() => {
    if (project) loadDashboard()
  }, [loadDashboard, project])

  // What a reload opens on. As saved, never the draft, and not before the read has answered.
  const projectId = project?.id
  useEffect(() => {
    if (fresh || loading || !projectId) return
    if (missing) forgetDashboard()
    else if (dashboard) rememberDashboard(customerId, projectId, dashboard)
  }, [fresh, loading, projectId, customerId, missing, dashboard])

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
      refused: filters.flatMap((filter, i) => (violations[i] ? [`${filterSubject(filter)}: ${violations[i]}`] : [])),
    }
  })
  const [globalFilters, setGlobalFilters] = useState(restoredFilters.filters)
  useEffect(() => {
    const { dropped, refused } = restoredFilters
    if (dropped + refused.length > 0) {
      toast.warning(t`Could not restore some dashboard filters from URL`, {
        id: 'dashboard-filter-parse-warning',
        description: refused.join('. ') || undefined,
      })
    }
  }, [restoredFilters])
  useEffect(() => {
    writePropFiltersParam(globalFilters)
  }, [globalFilters])
  const handleGlobalFiltersChange = (filters: ActiveFilter[]) => {
    // An emptied in chip is a removal; any other malformed filter is refused, keeping the one it replaced.
    const next = filters.filter(filter => filter.kind !== 'multi' || filter.values.length > 0)
    for (const filter of next) {
      const violation = filterViolation(filter)
      if (violation) {
        const property = filterSubject(filter)
        toast.error(t`Could not apply the ${property} filter`, { description: violation })
        return
      }
    }
    if (next.length > globalFilters.length) {
      trackFeature({ featureId: 'dashboard.filters', featureName: 'Dashboard filters' })
    }
    setGlobalFilters(next)
  }

  // Clearing the range restores the dashboard's saved default, or tiles would drop to the last 7 days.
  const handleGlobalTimeRangeChange = useCallback(
    (range: TimeRange | undefined) => {
      if (!range && isDashboardTimeRangePreset(dashboard?.defaultTimeRange)) {
        setControls(openingControls({}, dashboard))
        return
      }
      const clamped = clampRange(range)
      setControls(prev => {
        const pickedGranularity = prev.isPicked ? prev.granularity : undefined
        return controlsFor({ range: clamped, own: false, pickedGranularity, fromMenu: prev.fromMenu }, dashboard)
      })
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
  const refreshedControls = useCallback(() => {
    // The own range has no preset label to resolve again, so resolve the saved default: an edit may have changed it.
    const range =
      controls.own && dashboard
        ? resolveDashboardTimeRangePreset(dashboard.defaultTimeRange)
        : refreshTimeRange(controls.range)
    return controlsFor({ ...controls, range }, dashboard)
  }, [controls, dashboard])
  const storedAnswers = useMemo(() => {
    const refreshed = (tile: DashboardTile) => {
      const next = refreshedControls()
      const granularity = resolveTileGranularity(next.granularity, next.range)
      return { range: next.range, granularity: tileGranularity(tile, { granularity, byDay: next.byDay }) }
    }
    return { refreshes, report: reportAnswer, refreshed }
  }, [refreshes, reportAnswer, refreshedControls])
  const handleRefresh = () => {
    trackFeature({ featureId: 'dashboard.refresh', featureName: 'Refresh dashboard' })
    setControls(refreshedControls())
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
  // Answers whether the change was made.
  const handleShare = useCallback(
    async (change: ShareChange) => {
      if (!dashboard) return false
      try {
        const shared = await shareDashboard({ id: dashboard.id, ...change })
        setDashboard(shared)
        // An older server drops a password without a word, and the link stays open to anyone.
        if (change.sharePassword && !shared.hasSharePassword) {
          toast.error(t`This server can't put a password on a link yet`)
          return false
        }
        return true
      } catch (err) {
        toastRPCError(err, t`Failed to update sharing`)
        return false
      }
    },
    [dashboard, shareDashboard, setDashboard],
  )

  // Delete flow
  const [deleteTarget, setDeleteTarget] = useState<DashboardDeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)

  const requestDeleteDashboard = useCallback(() => {
    if (!dashboard) return
    setDeleteTarget({
      type: 'dashboard',
      dashboardId: dashboard.id,
      displayName: dashboard.displayName || untitledDashboard(),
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
      toastRPCError(err, t`Failed to delete dashboard`)
      setDeleting(false)
    }
  }, [dashboard, deleteDashboard, deleteTarget, navigate])

  // A deleted dashboard goes, but not from under an edit, whose draft nothing else shows. One being deleted from here
  // leaves by its own navigation.
  useEffect(() => {
    if (missing && editor.mode === 'view' && !deleting) setDashboard(null)
  }, [missing, editor.mode, deleting, setDashboard])

  const section = i18n._(SECTION_LABELS.dashboards)
  if (!project) return <NoProject title={section} icon={LayoutGrid} />

  if (loading && !dashboard) return <DashboardSkeleton />

  if (readFailed && !dashboard) {
    return (
      <Page title={section} description={t`Dashboard unavailable`}>
        <DashboardEmptyState title={t`Failed to load dashboard`} description={t`Try reloading this dashboard.`} />
      </Page>
    )
  }

  if (!dashboard) {
    return (
      <Page title={section} description={t`Dashboard unavailable`}>
        <DashboardEmptyState title={t`Dashboard not found`} description={t`This dashboard may have been removed.`} />
      </Page>
    )
  }

  const tiles = editor.effectiveDashboard?.tiles ?? []
  const showsDays = byDay && tiles.some(tile => !keepsGranularity(tile))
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
      globalGranularity={showsDays ? Granularity.DAY : globalGranularity}
      onTimeRangeChange={handleGlobalTimeRangeChange}
      onGranularityChange={granularity =>
        setControls(prev => controlsFor({ ...prev, pickedGranularity: granularity, fromMenu: true }, dashboard))
      }
      answerTimes={answerTimes}
      onRefresh={handleRefresh}
      canEdit={editor.canEdit && editor.resumeBanner === 'none'}
      onEdit={() => editor.enterEditMode()}
      onDuplicate={() => duplicateDashboard(dashboard)}
      onRequestDelete={requestDeleteDashboard}
      deleting={deleting}
      onShare={handleShare}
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
    <>
      {editor.mode === 'edit' ? <FloatingEditBar anchor={editBarAnchor} {...editBarProps} /> : null}
      <Page title={dashboard.displayName} description={dashboard.description} header={header}>
        {missing && editor.mode === 'edit' ? (
          <p className="mb-4 text-muted-foreground text-sm">
            <Trans>This dashboard was deleted, so your edits can't be saved</Trans>
          </p>
        ) : null}
        {readFailed ? (
          <div className="mb-4 flex items-center gap-2 text-muted-foreground text-sm">
            <Trans>Failed to load the latest version of this dashboard</Trans>
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              focusableWhenDisabled
              className="aria-disabled:opacity-50 print:hidden"
              onClick={loadDashboard}
            >
              {loading ? t`Retrying…` : t`Retry`}
            </Button>
          </div>
        ) : null}
        <PageZoomContext value={zoomPage}>
          <DashboardCanvas
            editor={editor}
            globalTimeRange={globalTimeRange}
            tileGranularityOverride={tileGranularityOverride}
            byDay={byDay}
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
    </>
  )
}

const DashboardDetailRoute = () => {
  const { dashboardId } = useRouteParams<{ dashboardId: string }>()
  return <DashboardDetail key={dashboardId} />
}

export default DashboardDetailRoute
