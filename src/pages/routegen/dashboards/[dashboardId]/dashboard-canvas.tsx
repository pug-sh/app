import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { useCallback, useEffect, useRef } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { bringIntoView } from '../bring-into-view'
import { DashboardDeleteConfirmation, type DashboardDeleteTarget } from '../delete-confirmation'
import { DashboardGrid } from '../grid'
import type { StoredAnswers } from '../stored-answers'
import { InlineTemplatePicker } from '../template-picker'
import { TileConfigPanel } from '../tile-config-panel'
import { DashboardEmptyState } from '../tiles'
import { EmptyBoard } from './empty-board'
import { IncomingTiles, useIncomingTiles } from './incoming-tiles'
import { ResumeBanner } from './resume-banner'
import type { useDashboardEditor } from './use-dashboard-editor'

export const DashboardCanvas = ({
  editor,
  globalTimeRange,
  tileGranularityOverride,
  byDay,
  globalFilters,
  storedAnswers,
  deleteTarget,
  deleting,
  onCancelDelete,
  onConfirmDelete,
}: {
  editor: ReturnType<typeof useDashboardEditor>
  globalTimeRange: TimeRange | undefined
  tileGranularityOverride: Granularity | undefined
  byDay: boolean
  globalFilters: readonly ActiveFilter[]
  storedAnswers: StoredAnswers
  deleteTarget: DashboardDeleteTarget | null
  deleting: boolean
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) => {
  const {
    mode,
    handleDiscard,
    resumeBanner,
    resumeDrops,
    storedDraft,
    resumeEditing,
    effectiveDashboard,
    findingStep,
    selectedTileId,
    selectedTile,
    highlightTileId,
    showPicker,
    setShowPicker,
    pickerPresses,
    openPicker,
    insertAt,
    openInsertAt,
    closeInsert,
    handleLayoutsChange,
    selectTile,
    deselectTile,
    handlePatchTile,
    duplicateTile,
    handleSelectTemplate,
    patchSelectedTile,
    removeTile,
    removeSelectedTile,
    duplicateSelectedTile,
    setTileWidth,
    templateContext,
    rewinds,
    enterEditMode,
    canEdit,
    saving,
  } = editor
  const { asked, setAsked, addAsked, reading, readFile } = useIncomingTiles(editor)

  const tileCount = effectiveDashboard?.tiles.length ?? 0
  // The Edit button is gone while the banner offers earlier edits.
  const offersEdit = canEdit && resumeBanner === 'none'
  const editTile = useCallback((tileId: string) => enterEditMode({ tileId }), [enterEditMode])

  // At every press of Add tile, since the list can be open already and far below, as on an empty dashboard.
  const pickerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pickerPresses === 0) return
    // After the grid's 200ms move, which a tile's settings start as they close.
    const timer = window.setTimeout(() => {
      if (pickerRef.current) bringIntoView(pickerRef.current, 'start')
    }, 220)
    return () => window.clearTimeout(timer)
  }, [pickerPresses])

  return (
    <div className="space-y-6">
      {resumeBanner !== 'none' && storedDraft ? (
        <ResumeBanner
          kind={resumeBanner}
          drops={resumeDrops}
          startedAt={storedDraft.startedAt}
          onDiscard={handleDiscard}
          onResume={resumeEditing}
        />
      ) : null}

      {deleteTarget ? (
        <DashboardDeleteConfirmation
          target={deleteTarget}
          deleting={deleting}
          onCancel={onCancelDelete}
          onConfirm={onConfirmDelete}
        />
      ) : null}

      {asked ? (
        <IncomingTiles
          asked={asked}
          onChange={setAsked}
          saving={saving}
          onAdd={addAsked}
          onCancel={() => setAsked(null)}
        />
      ) : null}

      {mode === 'view' && tileCount === 0 ? (
        <DashboardEmptyState
          title={t`No tiles yet`}
          description={offersEdit ? t`Click Edit to start adding tiles.` : undefined}
        />
      ) : (
        <div className="space-y-4">
          {tileCount > 0 ? (
            <DashboardGrid
              tiles={effectiveDashboard?.tiles ?? []}
              findingStep={findingStep}
              mode={mode}
              selectedTileId={selectedTileId}
              highlightTileId={highlightTileId}
              globalTimeRange={globalTimeRange}
              globalGranularity={tileGranularityOverride}
              byDay={byDay}
              globalFilters={globalFilters}
              storedAnswers={storedAnswers}
              onLayoutsChange={handleLayoutsChange}
              onSelectTile={mode === 'edit' ? selectTile : undefined}
              onPatchTile={mode === 'edit' ? handlePatchTile : undefined}
              onDuplicateTile={mode === 'edit' ? duplicateTile : undefined}
              onRemoveTile={mode === 'edit' ? removeTile : undefined}
              onEditTile={mode === 'view' && offersEdit ? editTile : undefined}
              settingsTileId={mode === 'edit' ? selectedTileId : null}
              insertAt={mode === 'edit' ? insertAt : null}
              onInsertAt={mode === 'edit' ? openInsertAt : undefined}
              renderInsert={() => (
                <InlineTemplatePicker
                  onSelect={handleSelectTemplate}
                  onCancel={closeInsert}
                  context={templateContext}
                />
              )}
              renderSettings={anchor =>
                selectedTile ? (
                  <TileConfigPanel
                    // Remounts on undo and redo, so the Data column seeds again from the tile restored.
                    key={`${selectedTile.id}:${rewinds}`}
                    tile={selectedTile}
                    anchor={anchor}
                    // Its own, also while the chart is by day: an average that is picked here is one of its weeks.
                    granularity={tileGranularityOverride}
                    onClose={deselectTile}
                    onPatch={patchSelectedTile}
                    onWidth={w => setTileWidth(selectedTile.id, w)}
                    onDelete={removeSelectedTile}
                    onDuplicate={duplicateSelectedTile}
                  />
                ) : null
              }
            />
          ) : null}
          {mode === 'edit' ? (
            tileCount === 0 ? (
              <EmptyBoard editor={editor} pickerRef={pickerRef} reading={reading} onFile={readFile} />
            ) : showPicker ? (
              <InlineTemplatePicker
                ref={pickerRef}
                onSelect={handleSelectTemplate}
                onCancel={() => setShowPicker(false)}
                context={templateContext}
              />
            ) : (
              <button
                type="button"
                onClick={openPicker}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-primary/40 border-dashed py-6 text-link text-sm transition-colors hover:bg-primary/5"
              >
                <Plus className="size-4" />
                <Trans>Add tile</Trans>
              </button>
            )
          ) : null}
        </div>
      )}
    </div>
  )
}
