import { create, equals } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { reportError } from '@/analytics/sentry'
import {
  type Dashboard,
  DashboardSchema,
  type DashboardsServiceUpsertRequest,
  DashboardsServiceUpsertRequestSchema,
  type DashboardTile,
  type DashboardTileInput,
  GridPositionSchema,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { isDemoSessionAtom } from '@/auth/demo'
import { canAtom } from '@/auth/permissions'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { reasonMessage } from '@/lib/error-reasons'
import { i18n } from '@/lib/language'
import { maxItems } from '@/lib/query-limits'
import { errorReason, toastRPCError } from '@/lib/rpc-error'
import { fetchFilterSchemaAtom, filterSchemaAtom } from '../../events/filter-schema.atoms'
import { withStep } from '../../insights/breakdown-step'
import { untitledDashboard, untitledTile } from '../constants'
import { withFreeNames } from '../copied'
import { copyTileAtom } from '../copy.atoms'
import {
  createDashboardAtom,
  dashboardListAtom,
  fetchDashboardAtom,
  freeDashboardName,
  pendingEditDashboardIdAtom,
  upsertDashboardAtom,
} from '../dashboard.atoms'
import type { DashboardTemplate } from '../dashboard-templates'
import {
  appendDraftTiles,
  asksTheSame,
  cloneForDraft,
  countDashboardChanges,
  type DashboardMetaPatch,
  dashboardVersion,
  insertDraftTile,
  losesChange,
  patchDashboardMetadata,
  patchTile,
  removeDraftTile,
  replacesCopy,
  syncUnreadable,
} from '../draft-state'
import { clearDraftKey, draftAtomFamily, readStoredDraft, type StoredDraft } from '../draft-storage'
import { buildDuplicateTileInput } from '../duplicate-tile'
import type { LastChange } from '../edit-bar'
import type { DashboardLayouts, LayoutChange } from '../grid'
import { addPlacedTile, displayPositionToStored, drawnLayout, type Nudge, nudgeTile, resizeTile } from '../grid-layout'
import { buildTemplateContext, type TileTemplate } from '../templates'
import { isUnreadableTile } from '../tile-settings'
import { unsavableTile } from '../upsert-dashboard'
import { useEditorShortcuts } from '../use-editor-shortcuts'
import { useMissingSteps } from './use-missing-steps'

// Undo/redo history caps: bound the snapshot stack so a long edit session can't grow
// it without limit, and coalesce a burst of edits to the same target (e.g. typing a
// name, which fires per keystroke) within this window into a single undo step.
const HISTORY_LIMIT = 50
const HISTORY_COALESCE_MS = 500
const DELETED_TOAST = 'dashboard-tile-deleted'
const MAX_TILES = maxItems(DashboardsServiceUpsertRequestSchema.field.tiles) ?? Infinity
const NO_TILES: readonly DashboardTile[] = []

type Step = { draft: Dashboard; label: string }

// The draft as a step has it, but under the id a first save created, or the next Save creates another. The tiles the
// server can't read are as the latest answer has them, which another tab may have got.
const restored = (current: StoredDraft, step: Step): StoredDraft => ({
  ...current,
  draft: { ...syncUnreadable(step.draft, current.viewSnapshot), id: current.draft.id },
})

const countChanges = (stored: StoredDraft | null) =>
  stored ? countDashboardChanges(stored.viewSnapshot, stored.draft) : 0

const isNamed = ({ displayName }: Dashboard) => !!displayName.trim() && displayName !== untitledDashboard()

const tileName = (tile: DashboardTile | undefined) => tile?.displayName.trim() || untitledTile()

const describeTilePatch = (tile: DashboardTile | undefined, patch: Partial<DashboardTile>) => {
  if (patch.displayName !== undefined) {
    const newName = patch.displayName.trim() || untitledTile()
    return t`Renamed ${newName}`
  }
  const name = tileName(tile)
  if (patch.description !== undefined) return t`Edited the description of ${name}`
  return t`Edited ${name}`
}

const describeArrange = (kind: LayoutChange['kind'], tile: DashboardTile | undefined) => {
  const name = tileName(tile)
  return kind === 'move' ? t`Moved ${name}` : t`Resized ${name}`
}

const META_LABELS: Record<keyof DashboardMetaPatch, MessageDescriptor> = {
  displayName: msg`Renamed the dashboard`,
  description: msg`Edited the dashboard description`,
  defaultTimeRange: msg`Changed the default range`,
  defaultGranularity: msg`Changed the default granularity`,
}

// The dashboard edit state machine: holds the working draft (persisted to
// localStorage so it survives reloads), tracks selection/highlight UI state, and
// owns every tile/metadata mutation plus save/discard/resume. The page renders
// what this returns; it does not manage edit state itself.
export const useDashboardEditor = ({
  dashboardId,
  dashboard,
  setDashboard,
  fresh = false,
  onDiscardFresh,
}: {
  dashboardId: string | undefined
  dashboard: Dashboard | null
  setDashboard: (dashboard: Dashboard | null) => void
  // A dashboard not created yet: it opens in edit mode, its Save creates it, and its Discard leaves.
  fresh?: boolean
  onDiscardFresh?: () => void
}) => {
  const upsertDashboard = useSetAtom(upsertDashboardAtom)
  const createDashboard = useSetAtom(createDashboardAtom)
  const fetchDashboard = useSetAtom(fetchDashboardAtom)
  const copyTile = useSetAtom(copyTileAtom)
  // Editing needs dashboard:update, or the demo, whose viewer may edit to try it but never saves (UX-only; the server
  // re-checks). Every entry point checks it, auto-edit-on-open and resume-draft included.
  const canSave = useAtomValue(canAtom)('update', 'dashboard')
  const isDemo = useAtomValue(isDemoSessionAtom)
  const canEdit = canSave || isDemo
  const [mode, setMode] = useState<'view' | 'edit'>('view')
  const [saving, setSaving] = useState(false)
  const [showPicker, setShowPicker] = useState(false)
  const [pickerPresses, setPickerPresses] = useState(0)
  const [autoFocusName, setAutoFocusName] = useState(false)
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null)
  const [highlightTileId, setHighlightTileId] = useState<string | null>(null)
  const [insert, setInsert] = useState<{
    at: number
    drawnRows: ReadonlyMap<string, number>
    draft: Dashboard
  } | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const draftAtom = useMemo(() => draftAtomFamily(dashboardId ?? '__no-dashboard__'), [dashboardId])
  const [storedDraft, setStoredDraft] = useAtom(draftAtom)
  const [pendingEditId, setPendingEditId] = useAtom(pendingEditDashboardIdAtom)
  // Another tab's edit moves the rows the line was read off, and a new session starts without the strip.
  const openInsert = insert && insert.draft === storedDraft?.draft ? insert : null

  // Undo/redo over the working draft. The whole draft is a small, cloneable proto
  // message, so history is just a stack of snapshots; it lives in refs (no need to
  // survive reloads) with canUndo/canRedo mirrored to state for any UI. Every draft
  // mutation funnels through commitDraft below, so this is the single capture point.
  const pastRef = useRef<Step[]>([])
  const futureRef = useRef<Step[]>([])
  const coalesceRef = useRef<{ key: string; at: number } | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [lastChange, setLastChange] = useState<LastChange | null>(null)
  const [rewinds, setRewinds] = useState(0)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  // A save sends a snapshot and ends the session, so the draft takes no edit it would drop.
  const savingRef = useRef(false)

  const syncHistory = useCallback(() => {
    setCanUndo(pastRef.current.length > 0)
    setCanRedo(futureRef.current.length > 0)
  }, [])

  const resetHistory = useCallback(() => {
    pastRef.current = []
    futureRef.current = []
    coalesceRef.current = null
    setCanUndo(false)
    setCanRedo(false)
    setLastChange(null)
  }, [])

  // Apply a mutation to the working draft and record it for undo. A coalesceKey
  // collapses a rapid burst of edits to the same target (typing a title fires per
  // keystroke) into one step; an add, a delete, a duplicate and a drag pass
  // no key, so each is its own step. The snapshot push happens here in the event
  // handler, never inside the setStoredDraft updater, so StrictMode's
  // double-invoked updaters can't double-record. The draft is read from the store, so this and the callbacks built
  // on it keep their identity across edits, which lets the grid's memoized tiles skip a render.
  const store = useStore()
  const commitDraft = useCallback(
    (updater: (draft: Dashboard) => Dashboard, label: string, coalesceKey?: string) => {
      const current = store.get(draftAtom)
      if (!current || savingRef.current) return
      const next = updater(current.draft)
      if (equals(DashboardSchema, current.draft, next)) return
      const now = Date.now()
      const last = coalesceRef.current
      const coalesce =
        coalesceKey !== undefined && last !== null && last.key === coalesceKey && now - last.at < HISTORY_COALESCE_MS
      if (coalesce) {
        const top = pastRef.current.at(-1)
        if (top) top.label = label
      } else {
        pastRef.current.push({ draft: cloneForDraft(current.draft), label })
        if (pastRef.current.length > HISTORY_LIMIT) pastRef.current.shift()
        futureRef.current = []
      }
      coalesceRef.current = coalesceKey === undefined ? null : { key: coalesceKey, at: now }
      setStoredDraft({ ...current, draft: next })
      setInsert(null)
      setLastChange(prev => ({ label, undone: false, seq: coalesce && prev ? prev.seq : (prev?.seq ?? 0) + 1 }))
      syncHistory()
    },
    [store, draftAtom, setStoredDraft, syncHistory],
  )

  const undo = useCallback(() => {
    if (mode !== 'edit' || !storedDraft || savingRef.current || pastRef.current.length === 0) return
    const step = pastRef.current.pop()
    if (!step) return
    futureRef.current.push({ draft: cloneForDraft(storedDraft.draft), label: step.label })
    coalesceRef.current = null
    setStoredDraft(restored(storedDraft, step))
    setInsert(null)
    setLastChange(prev => ({ label: step.label, undone: true, seq: (prev?.seq ?? 0) + 1 }))
    setRewinds(count => count + 1)
    syncHistory()
  }, [mode, storedDraft, setStoredDraft, syncHistory])

  const redo = useCallback(() => {
    if (mode !== 'edit' || !storedDraft || savingRef.current || futureRef.current.length === 0) return
    const step = futureRef.current.pop()
    if (!step) return
    pastRef.current.push({ draft: cloneForDraft(storedDraft.draft), label: step.label })
    coalesceRef.current = null
    setStoredDraft(restored(storedDraft, step))
    setInsert(null)
    setLastChange(prev => ({ label: step.label, undone: false, seq: (prev?.seq ?? 0) + 1 }))
    setRewinds(count => count + 1)
    syncHistory()
  }, [mode, storedDraft, setStoredDraft, syncHistory])

  // Resolve the project's events so suggested templates can seed real,
  // project-specific events (and gate tiles like Revenue). Read once per edit:
  // only edit mode offers templates, and a tile's settings read the same schema.
  const activeProject = useAtomValue(activeProjectAtom)
  const fetchFilterSchema = useSetAtom(fetchFilterSchemaAtom)
  const filterSchema = useAtomValue(filterSchemaAtom)
  useEffect(() => {
    if (mode === 'edit' && activeProject) fetchFilterSchema()
  }, [mode, activeProject, fetchFilterSchema])
  const templateContext = useMemo(() => buildTemplateContext(filterSchema), [filterSchema])

  const patchDraftMeta = useCallback(
    (patch: DashboardMetaPatch) => {
      const keys = Object.keys(patch) as (keyof DashboardMetaPatch)[]
      const label = keys.length === 1 ? i18n._(META_LABELS[keys[0]]) : t`Edited the dashboard`
      commitDraft(draft => patchDashboardMetadata(draft, patch), label, `meta:${keys.join(',')}`)
    },
    [commitDraft],
  )

  // Another tab's change to the draft is in the storage before this tab hears of it. An edit begun meanwhile would
  // write over it, so the banner offers it at once.
  const offerWaitingEdits = useCallback(() => {
    const stored = dashboardId ? readStoredDraft(dashboardId) : null
    if (countChanges(stored) === 0) return false
    setStoredDraft(stored)
    return true
  }, [dashboardId, setStoredDraft])

  // Answers whether the edit has begun.
  const enterEditMode = useCallback(
    (opts?: { focusName?: boolean; tileId?: string }) => {
      if (!dashboard || !canEdit || offerWaitingEdits()) return false
      setStoredDraft({
        draft: cloneForDraft(dashboard),
        viewSnapshot: cloneForDraft(dashboard),
        startedAt: Date.now(),
      })
      resetHistory()
      setMode('edit')
      setSelectedTileId(opts?.tileId ?? null)
      setAutoFocusName(opts?.focusName ?? false)
      return true
    },
    [dashboard, canEdit, offerWaitingEdits, setStoredDraft, resetHistory],
  )

  const exitEditMode = useCallback(() => {
    if (!dashboardId) return
    setStoredDraft(null)
    clearDraftKey(dashboardId)
    setMode('view')
    setSelectedTileId(null)
    setInsert(null)
  }, [dashboardId, setStoredDraft])

  // An empty dashboard opened from the list records its id in pendingEditDashboardIdAtom;
  // once it has loaded here, open straight into edit mode with the name field focused.
  useEffect(() => {
    if (!dashboard || pendingEditId !== dashboard.id) return
    setPendingEditId(null)
    if (mode === 'view') enterEditMode({ focusName: true })
  }, [dashboard, pendingEditId, mode, enterEditMode, setPendingEditId])

  // A new dashboard picks up where its last visit left off, or starts with its name selected.
  const openedFresh = useRef(false)
  useEffect(() => {
    if (!fresh || openedFresh.current || !dashboard || !dashboardId || !canEdit) return
    openedFresh.current = true
    const stored = readStoredDraft(dashboardId)
    if (stored) {
      setStoredDraft(stored)
      resetHistory()
      setMode('edit')
    } else {
      enterEditMode({ focusName: true })
    }
  }, [fresh, dashboard, dashboardId, canEdit, setStoredDraft, resetHistory, enterEditMode])

  // Another tab saved or discarded the draft this one was editing.
  useEffect(() => {
    if (mode !== 'edit' || storedDraft) return
    setMode('view')
    setSelectedTileId(null)
    toast.info(t`This draft was saved or discarded in another tab`)
    if (fresh) onDiscardFresh?.()
  }, [mode, storedDraft, fresh, onDiscardFresh])

  const effectiveDashboard = mode === 'edit' && storedDraft ? storedDraft.draft : dashboard

  const dirtyCount = useMemo(() => countChanges(storedDraft), [storedDraft])

  // The draft stays, and the dashboard shows as it is saved, under a banner that says what Resume anyway goes over.
  const showConflict = useCallback(
    (message = t`This dashboard changed since you started editing. Your edits are kept.`) => {
      setMode('view')
      setSelectedTileId(null)
      setInsert(null)
      toast.error(message)
    },
    [],
  )

  // The edit can begin on the list's copy, before the read behind it finds a newer version. A save's own version can be
  // read before its answer lands, so this waits for the save.
  useEffect(() => {
    if (mode !== 'edit' || saving || !dashboard || !storedDraft) return
    if (dashboardVersion(dashboard) <= dashboardVersion(storedDraft.viewSnapshot)) return
    if (dirtyCount > 0) {
      showConflict()
      return
    }
    setStoredDraft({ ...storedDraft, draft: cloneForDraft(dashboard), viewSnapshot: cloneForDraft(dashboard) })
    resetHistory()
    setRewinds(count => count + 1)
  }, [mode, saving, dashboard, storedDraft, dirtyCount, showConflict, setStoredDraft, resetHistory])

  // The same version, from a server that reads other tiles than the one the draft began on. Not on a change of the draft:
  // another tab can show what another server read, and the two would rewrite their one draft in turn without end.
  useEffect(() => {
    const current = store.get(draftAtom)
    if (mode !== 'edit' || saving || !dashboard || !current) return
    if (dashboardVersion(dashboard) !== dashboardVersion(current.viewSnapshot)) return
    if (!replacesCopy(dashboard, current.viewSnapshot)) return
    if (losesChange(current, dashboard)) {
      showConflict(t`A chart you edited can't be shown right now. Your edits are kept.`)
      return
    }
    setStoredDraft({
      ...current,
      draft: syncUnreadable(current.draft, dashboard),
      viewSnapshot: cloneForDraft(dashboard),
    })
  }, [mode, saving, dashboard, store, draftAtom, showConflict, setStoredDraft])

  const handleSave = useCallback(async () => {
    if (!canSave) {
      toast.info(t`The demo doesn't keep changes`)
      return
    }
    if (!storedDraft || !dashboardId || savingRef.current) return
    if (!storedDraft.draft.displayName.trim()) {
      toast.error(t`Dashboard name is required`)
      return
    }
    const unsavable = unsavableTile(storedDraft.draft)
    if (unsavable) {
      toast.error(unsavable.error)
      setSelectedTileId(unsavable.tile.id)
      return
    }
    savingRef.current = true
    setSaving(true)
    // Another tab can discard this draft and start its own under the same key while this one saves.
    const replaced = () => {
      const stored = readStoredDraft(dashboardId)
      return !!stored && stored.startedAt !== storedDraft.startedAt
    }
    try {
      let draft = storedDraft.draft
      if (fresh && !draft.id) {
        const projectId = store.get(activeProjectAtom)?.id
        const created = await createDashboard({ displayName: draft.displayName, description: draft.description })
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
        if (!created) throw new Error('Create returned no dashboard')
        draft = { ...draft, id: created.id }
        // A retry after a failed upsert writes to this dashboard instead of creating another.
        if (!replaced()) setStoredDraft(prev => prev && { ...prev, draft: { ...prev.draft, id: created.id } })
        // Its tiles go with it, to the project it was made in; that project's draft keeps the id for its next Save.
        if (store.get(activeProjectAtom)?.id !== projectId) return
      }
      const response = await upsertDashboard(draft, storedDraft.viewSnapshot)
      setDashboard(response)
      if (!replaced()) {
        setStoredDraft(null)
        clearDraftKey(dashboardId)
      }
      setMode('view')
      setSelectedTileId(null)
      setInsert(null)
      setSavedAt(Date.now())
    } catch (err) {
      if (errorReason(err) !== 'DASHBOARD_CHANGED') {
        toastRPCError(err, t`Failed to save dashboard`)
        return
      }
      try {
        const latest = await fetchDashboard(dashboardId)
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
        if (!latest) throw new Error('Get returned no dashboard')
        setDashboard(latest)
        showConflict()
      } catch (fetchErr) {
        console.error('Failed to read the changed dashboard:', fetchErr)
        reportError(fetchErr)
        toast.error(t`This dashboard changed since you started editing. Reload it to see the change.`)
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }, [
    dashboardId,
    canSave,
    fresh,
    store,
    createDashboard,
    fetchDashboard,
    setDashboard,
    setStoredDraft,
    showConflict,
    storedDraft,
    upsertDashboard,
  ])

  const handleDiscard = useCallback(() => {
    exitEditMode()
    if (fresh) onDiscardFresh?.()
  }, [exitEditMode, fresh, onDiscardFresh])

  // A dashboard newer than the draft's viewSnapshot changed since, which is a conflict. One older than it is a copy, about
  // to be read again. An edit stores its draft at once, so one that a reload ended can hold no change: resumed, it would
  // only bring back the dashboard as it was then.
  const resumeBanner = useMemo<'none' | 'resume' | 'conflict'>(() => {
    if (fresh || !canEdit || mode !== 'view' || !dashboard || !storedDraft || dirtyCount === 0) return 'none'
    return dashboardVersion(dashboard) > dashboardVersion(storedDraft.viewSnapshot) ? 'conflict' : 'resume'
  }, [fresh, dashboard, canEdit, mode, storedDraft, dirtyCount])
  // Whether resuming drops an edit to a chart, which can't be saved where it can't be read.
  const resumeDrops = resumeBanner !== 'none' && !!dashboard && !!storedDraft && losesChange(storedDraft, dashboard)

  const resumeEditing = useCallback(() => {
    if (!storedDraft || !canEdit) return
    // Resuming past a conflict overwrites it: the draft is counted, and saved, against the dashboard as it is now. A
    // tile deleted since is added again, under a new id, but not an unreadable one, whose chart isn't here.
    if ((resumeBanner === 'conflict' || resumeDrops) && dashboard) {
      const live = new Set(dashboard.tiles.map(tile => tile.id))
      const tiles = syncUnreadable(storedDraft.draft, dashboard)
        .tiles.filter(tile => live.has(tile.id) || !isUnreadableTile(tile))
        .map(tile => (tile.id.startsWith('draft-') || live.has(tile.id) ? tile : { ...tile, id: `draft-${tile.id}` }))
      setStoredDraft({ ...storedDraft, draft: { ...storedDraft.draft, tiles }, viewSnapshot: cloneForDraft(dashboard) })
    }
    resetHistory()
    setMode('edit')
    setSelectedTileId(null)
  }, [storedDraft, canEdit, resumeBanner, resumeDrops, dashboard, setStoredDraft, resetHistory])

  const handleLayoutsChange = useCallback(
    (layouts: DashboardLayouts, change?: LayoutChange, coalesceKey?: string) => {
      if (mode !== 'edit') return
      const items = layouts.lg
      if (!items) return
      const tile = change && store.get(draftAtom)?.draft.tiles.find(t => t.id === change.tileId)
      const label = change ? describeArrange(change.kind, tile) : t`Arranged tiles`
      // Single uniform layout: write each item's geometry back as the tile's
      // canonical grid position. A drag's stop is one step; the arrows pass a key, so a burst of presses is one too.
      commitDraft(
        draft => {
          let next = draft
          for (const item of items) {
            const id = item.i as string
            if (!next.tiles.some(tile => tile.id === id)) continue
            next = patchTile(next, id, {
              position: create(GridPositionSchema, { x: item.x, y: item.y, w: item.w, h: item.h }),
            })
          }
          return next
        },
        label,
        coalesceKey,
      )
    },
    [mode, commitDraft, store, draftAtom],
  )

  // The arrow keys and the width presets, as a drag would leave the board.
  const arrangeTile = useCallback(
    (
      tileId: string,
      kind: LayoutChange['kind'],
      arrange: (drawn: ReturnType<typeof drawnLayout>) => typeof drawn | null,
    ) => {
      const draft = store.get(draftAtom)?.draft
      if (!draft) return
      const arranged = arrange(drawnLayout(draft.tiles))
      if (!arranged) return
      handleLayoutsChange(
        { lg: arranged.map(item => ({ ...item, ...displayPositionToStored(item) })) },
        { kind, tileId },
        `layout:${kind}:${tileId}`,
      )
    },
    [store, draftAtom, handleLayoutsChange],
  )

  const selectedTile = useMemo(() => {
    if (mode !== 'edit' || !storedDraft) return null
    return storedDraft.draft.tiles.find(tile => tile.id === selectedTileId) ?? null
  }, [mode, selectedTileId, storedDraft])

  // What a tile writes as it opens takes no step: Undo would take it back, and the panel, opened again, write it again.
  // It reaches every step with the same query too, or one restored after the panel has closed would bring the old tile
  // back. The others keep their own query, and the panel adds it to each once that is back. The bots that Pug adds after
  // an edit take none either, and reach no other.
  const patchSelectedTile = useCallback(
    (patch: Partial<DashboardTile>, opening = false, found = false) => {
      if (!selectedTileId) return
      if (opening || found) {
        const current = store.get(draftAtom)
        if (!current || savingRef.current) return
        const steps = opening ? [...pastRef.current, ...futureRef.current] : []
        for (const step of steps) {
          if (asksTheSame(selectedTileId, step.draft, current.draft))
            step.draft = patchTile(step.draft, selectedTileId, patch)
        }
        setStoredDraft({ ...current, draft: patchTile(current.draft, selectedTileId, patch) })
        return
      }
      const key = `tile:${selectedTileId}:${Object.keys(patch).join(',')}`
      const tile = store.get(draftAtom)?.draft.tiles.find(t => t.id === selectedTileId)
      commitDraft(draft => patchTile(draft, selectedTileId, patch), describeTilePatch(tile, patch), key)
    },
    [selectedTileId, commitDraft, store, draftAtom, setStoredDraft],
  )

  // A toast's Undo outlives the render it was made in.
  const undoRef = useRef(undo)
  useEffect(() => {
    undoRef.current = undo
  }, [undo])
  useEffect(() => {
    if (mode === 'edit') return
    toast.dismiss(DELETED_TOAST)
    setShortcutsOpen(false)
  }, [mode])

  // The draft as the last delete left it.
  const deletedRef = useRef<Dashboard | null>(null)
  // Nothing is gone until Save, so a delete asks nothing and offers its undo instead.
  const removeTile = useCallback(
    (tileId: string) => {
      const tile = store.get(draftAtom)?.draft.tiles.find(t => t.id === tileId)
      if (!tile) return
      const name = tileName(tile)
      const label = t`Deleted ${name}`
      commitDraft(draft => removeDraftTile(draft, tileId), label)
      const deleted = store.get(draftAtom)?.draft
      if (!deleted || deleted.tiles.some(t => t.id === tileId)) return
      deletedRef.current = deleted
      setSelectedTileId(current => (current === tileId ? null : current))
      toast.message(label, {
        id: DELETED_TOAST,
        action: {
          label: t`Undo`,
          // Only while the draft is still the one the delete left: Undo restores the whole draft, so it would also take
          // back a later edit, this tab's or another's.
          onClick: () => {
            if (store.get(draftAtom)?.draft === deletedRef.current) undoRef.current()
          },
        },
      })
    },
    [commitDraft, store, draftAtom],
  )

  // Nobody's edit, so Undo goes past it, and what waits on the draft as it was goes on with this one. The tile can have
  // changed since it was looked at, and then its step is looked for again.
  const writeStep = (tile: DashboardTile, spec: InsightQuerySpec, step: number) => {
    const current = store.get(draftAtom)
    if (!current?.draft.tiles.includes(tile)) return
    const value = create(InsightTileContentSchema, { spec: withStep(spec, step) })
    const draft = patchTile(current.draft, tile.id, { content: { case: 'insight', value } })
    setStoredDraft({ ...current, draft })
    setInsert(last => (last?.draft === current.draft ? { ...last, draft } : last))
    if (deletedRef.current === current.draft) deletedRef.current = draft
  }
  const findingStep = useMissingSteps(mode === 'edit' && storedDraft ? storedDraft.draft.tiles : NO_TILES, writeStep)

  const removeSelectedTile = useCallback(() => {
    if (selectedTileId) removeTile(selectedTileId)
  }, [selectedTileId, removeTile])

  const handlePatchTile = useCallback(
    (tileId: string, patch: Partial<DashboardTile>) => {
      const key = `tile:${tileId}:${Object.keys(patch).join(',')}`
      const tile = store.get(draftAtom)?.draft.tiles.find(t => t.id === tileId)
      commitDraft(draft => patchTile(draft, tileId, patch), describeTilePatch(tile, patch), key)
    },
    [commitDraft, store, draftAtom],
  )

  const deselectTile = useCallback(() => setSelectedTileId(null), [])

  const selectTile = useCallback((tileId: string) => {
    setSelectedTileId(tileId)
    setInsert(null)
  }, [])

  const openInsertAt = useCallback(
    (at: number, drawnRows: ReadonlyMap<string, number>) => {
      const draft = store.get(draftAtom)?.draft
      if (!draft) return
      setInsert({ at, drawnRows, draft })
      setSelectedTileId(null)
      setShowPicker(false)
    },
    [store, draftAtom],
  )

  const closeInsert = useCallback(() => setInsert(null), [])

  useEffect(() => {
    if (savedAt === null) return
    // The length of edit-bar.css's dashboard-saved-mark.
    const timer = window.setTimeout(() => setSavedAt(null), 2400)
    return () => window.clearTimeout(timer)
  }, [savedAt])

  const highlightTimerRef = useRef<number | null>(null)
  const highlightTile = useCallback((tileId: string) => {
    setHighlightTileId(tileId)
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = window.setTimeout(
      () => setHighlightTileId(current => (current === tileId ? null : current)),
      1200,
    )
  }, [])
  const focusNewTile = useCallback(
    (tileId: string) => {
      setSelectedTileId(tileId)
      highlightTile(tileId)
    },
    [highlightTile],
  )

  useEffect(
    () => () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current)
    },
    [],
  )

  const duplicateTile = useCallback(
    (tile: DashboardTile) => {
      const current = store.get(draftAtom)
      if (!current || isUnreadableTile(tile)) return
      const nextDraft = addPlacedTile(current.draft, buildDuplicateTileInput(tile), tile.id)
      const newId = nextDraft.tiles[nextDraft.tiles.length - 1]?.id
      const name = tileName(tile)
      commitDraft(() => nextDraft, t`Duplicated ${name}`)
      if (newId) focusNewTile(newId)
    },
    [commitDraft, focusNewTile, store, draftAtom],
  )

  const duplicateSelectedTile = useCallback(() => {
    if (selectedTile) duplicateTile(selectedTile)
  }, [duplicateTile, selectedTile])

  const copySelectedTile = useCallback(() => {
    if (selectedTile) void copyTile(selectedTile)
  }, [copyTile, selectedTile])

  const incomingBlockedReason = (count: number) => {
    // Starting to edit would drop the edits that are waiting.
    if (resumeBanner !== 'none' || (mode === 'view' && offerWaitingEdits())) {
      return t`Resume or discard your unsaved edits first.`
    }
    const tiles = (effectiveDashboard?.tiles.length ?? 0) + count
    return tiles > MAX_TILES ? reasonMessage('DASHBOARD_TILE_LIMIT') : undefined
  }

  // The draft that tiles from elsewhere go in, begun if need be, and those tiles under names it has free.
  const openDraftFor = (inputs: readonly DashboardTileInput[]) => {
    if (mode === 'view' && !enterEditMode()) return null
    const draft = store.get(draftAtom)?.draft
    if (!draft) return null
    const taken = draft.tiles.map(({ displayName }) => displayName)
    return { draft, tiles: withFreeNames(inputs, taken) }
  }

  // One tile goes beside the selected one and is selected, as a duplicate is. Several keep their arrangement, below the
  // rest.
  const pasteTiles = (inputs: readonly DashboardTileInput[]) => {
    const opened = openDraftFor(inputs)
    if (!opened) return
    const { draft, tiles } = opened
    const isOne = tiles.length === 1
    const nextDraft = isOne ? addPlacedTile(draft, tiles[0], selectedTileId) : appendDraftTiles(draft, tiles)
    const first = nextDraft.tiles[draft.tiles.length]
    const name = tileName(first)
    commitDraft(
      () => nextDraft,
      isOne ? t`Pasted ${name}` : plural(tiles.length, { one: 'Pasted # tile', other: 'Pasted # tiles' }),
    )
    if (isOne) {
      focusNewTile(first.id)
      return
    }
    setSelectedTileId(null)
    highlightTile(first.id)
  }

  // A whole dashboard, where a paste brings only tiles. What someone has filled in already stays, and so do a saved
  // dashboard's defaults: the server stores some where nobody picked any.
  const importDashboard = (source: DashboardsServiceUpsertRequest, inputs: readonly DashboardTileInput[]) => {
    const opened = openDraftFor(inputs)
    if (!opened) return
    const { draft, tiles } = opened
    const { displayName: name } = source
    const nextDraft = {
      ...appendDraftTiles(draft, tiles),
      displayName: isNamed(draft) ? draft.displayName : freeDashboardName(name, store.get(dashboardListAtom)),
      // A field someone emptied again can be left with a line break.
      description: draft.description?.trim() ? draft.description : source.description,
      defaultTimeRange: draft.defaultTimeRange || source.defaultTimeRange,
      defaultGranularity: draft.defaultGranularity || source.defaultGranularity,
    }
    commitDraft(() => nextDraft, t`Imported ${name}`)
    setShowPicker(false)
  }

  const nudgeSelectedTile = useCallback(
    (nudge: Nudge) => {
      if (selectedTileId) arrangeTile(selectedTileId, 'move', drawn => nudgeTile(drawn, selectedTileId, nudge))
    },
    [selectedTileId, arrangeTile],
  )

  const resizeSelectedTile = useCallback(
    (nudge: Nudge) => {
      if (!selectedTileId) return
      arrangeTile(selectedTileId, 'resize', drawn => {
        const tile = drawn.find(item => item.i === selectedTileId)
        if (!tile) return null
        if (nudge === 'left' || nudge === 'right')
          return resizeTile(drawn, selectedTileId, { w: tile.w + (nudge === 'right' ? 1 : -1) })
        return resizeTile(drawn, selectedTileId, { h: tile.h + (nudge === 'down' ? 1 : -1) })
      })
    },
    [selectedTileId, arrangeTile],
  )

  // A preset width, in the board's columns.
  const setTileWidth = useCallback(
    (tileId: string, w: number) => arrangeTile(tileId, 'resize', drawn => resizeTile(drawn, tileId, { w })),
    [arrangeTile],
  )

  // A tile added from the picker below the board goes beside the tile selected when it opened, or since.
  const addBesideRef = useRef<string | null>(null)

  const handleSelectTemplate = useCallback(
    (template: TileTemplate) => {
      if (!storedDraft) return
      const tileInput = template.build(templateContext)
      const nextDraft = openInsert
        ? insertDraftTile(storedDraft.draft, tileInput, openInsert.at, openInsert.drawnRows)
        : addPlacedTile(storedDraft.draft, tileInput, selectedTileId ?? addBesideRef.current)
      const newId = nextDraft.tiles[nextDraft.tiles.length - 1]?.id
      const name = tileName(nextDraft.tiles.at(-1))
      commitDraft(() => nextDraft, t`Added ${name}`)
      setShowPicker(false)
      setInsert(null)
      if (newId) focusNewTile(newId)
    },
    [commitDraft, focusNewTile, storedDraft, templateContext, openInsert, selectedTileId],
  )

  const handleSelectDashboardTemplate = useCallback(
    (template: DashboardTemplate) => {
      const name = i18n._(template.displayName)
      commitDraft(draft => {
        const filled = template.tiles(templateContext).reduce((board, tile) => addPlacedTile(board, tile), draft)
        return isNamed(draft) ? filled : { ...filled, displayName: name }
      }, t`Started from ${name}`)
      setShowPicker(false)
    },
    [commitDraft, templateContext],
  )

  const handleEscapeDeselect = useCallback(() => {
    // Esc closes the inline add-tile picker first if it's open; otherwise it
    // clears the current tile selection.
    if (showPicker || openInsert) {
      setShowPicker(false)
      setInsert(null)
      return
    }
    setSelectedTileId(null)
  }, [showPicker, openInsert])

  const openPicker = useCallback(() => {
    addBesideRef.current = selectedTileId
    setSelectedTileId(null)
    setShowPicker(true)
    setPickerPresses(presses => presses + 1)
    setInsert(null)
  }, [selectedTileId])

  const toggleShortcuts = useCallback(() => setShortcutsOpen(open => !open), [])

  useEditorShortcuts({
    active: mode === 'edit',
    dirty: dirtyCount > 0,
    onSave: handleSave,
    onDeselect: handleEscapeDeselect,
    onAdd: openPicker,
    onUndo: undo,
    onRedo: redo,
    selected: selectedTile !== null,
    onRemove: removeSelectedTile,
    onCopy: copySelectedTile,
    onDuplicate: duplicateSelectedTile,
    onNudge: nudgeSelectedTile,
    onResize: resizeSelectedTile,
    onToggleShortcuts: toggleShortcuts,
    onEdit: canEdit && resumeBanner === 'none' ? enterEditMode : undefined,
  })

  return {
    mode,
    canEdit,
    canSave,
    saving,
    // Of a new dashboard once it is saved, just before the page moves to it.
    createdId: fresh ? dashboard?.id : undefined,
    showPicker,
    setShowPicker,
    pickerPresses,
    autoFocusName,
    selectedTileId,
    selectedTile,
    highlightTileId,
    storedDraft,
    effectiveDashboard,
    findingStep,
    dirtyCount,
    resumeBanner,
    resumeDrops,
    patchDraftMeta,
    enterEditMode,
    handleSave,
    handleDiscard,
    resumeEditing,
    handleLayoutsChange,
    undo,
    redo,
    canUndo,
    canRedo,
    lastChange,
    selectTile,
    openPicker,
    insertAt: openInsert?.at ?? null,
    openInsertAt,
    closeInsert,
    savedAt,
    deselectTile,
    patchSelectedTile,
    removeTile,
    removeSelectedTile,
    handlePatchTile,
    duplicateTile,
    duplicateSelectedTile,
    incomingBlockedReason,
    pasteTiles,
    importDashboard,
    setTileWidth,
    handleSelectTemplate,
    handleSelectDashboardTemplate,
    templateContext,
    rewinds,
    shortcutsOpen,
    setShortcutsOpen,
  }
}
