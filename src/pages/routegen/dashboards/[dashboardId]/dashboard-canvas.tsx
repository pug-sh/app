import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Plus } from 'lucide-react'
import { useCallback } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { sentenceGap } from '@/lib/intl'
import { DashboardDeleteConfirmation, type DashboardDeleteTarget } from '../delete-confirmation'
import { FloatingEditBar } from '../edit-bar'
import { DashboardGrid } from '../grid'
import { McpGuideLink } from '../mcp-guide-link'
import type { StoredAnswers } from '../stored-answers'
import { DashboardTemplatePicker, InlineTemplatePicker } from '../template-picker'
import { TileConfigPanel } from '../tile-config-panel'
import { DashboardEmptyState } from '../tiles'
import { ResumeBanner } from './resume-banner'
import type { useDashboardEditor } from './use-dashboard-editor'

const scrollIntoViewOnMount = (node: HTMLDivElement | null) => {
  node?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

const BuildWithAgentHint = () => (
  <>
    <Trans>
      Or connect Claude or another AI assistant to Pug's MCP server and ask it to build this dashboard for you.
    </Trans>
    {sentenceGap()}
    <McpGuideLink>
      <Trans>Setup guide</Trans>
    </McpGuideLink>
  </>
)

export const DashboardCanvas = ({
  editor,
  editBarAnchor,
  globalTimeRange,
  tileGranularityOverride,
  globalFilters,
  storedAnswers,
  deleteTarget,
  deleting,
  onCancelDelete,
  onConfirmDelete,
}: {
  editor: ReturnType<typeof useDashboardEditor>
  editBarAnchor?: HTMLElement | null
  globalTimeRange: TimeRange | undefined
  tileGranularityOverride: Granularity | undefined
  globalFilters: readonly ActiveFilter[]
  storedAnswers: StoredAnswers
  deleteTarget: DashboardDeleteTarget | null
  deleting: boolean
  onCancelDelete: () => void
  onConfirmDelete: () => void
}) => {
  const {
    mode,
    dirtyCount,
    saving,
    canSave,
    handleSave,
    handleDiscard,
    undo,
    redo,
    canUndo,
    canRedo,
    lastChange,
    resumeBanner,
    storedDraft,
    resumeEditing,
    effectiveDashboard,
    selectedTileId,
    selectedTile,
    highlightTileId,
    showPicker,
    setShowPicker,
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
    handleSelectDashboardTemplate,
    patchSelectedTile,
    removeTile,
    removeSelectedTile,
    duplicateSelectedTile,
    setTileWidth,
    templateContext,
    rewinds,
    enterEditMode,
    canEdit,
    shortcutsOpen,
    setShortcutsOpen,
  } = editor

  const tileCount = effectiveDashboard?.tiles.length ?? 0
  const editTile = useCallback((tileId: string) => enterEditMode({ tileId }), [enterEditMode])

  return (
    <>
      {mode === 'edit' ? (
        <FloatingEditBar
          anchor={editBarAnchor}
          dirtyCount={dirtyCount}
          saving={saving}
          canSave={canSave}
          onSave={handleSave}
          onDiscard={handleDiscard}
          lastChange={lastChange}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onAdd={openPicker}
          shortcutsOpen={shortcutsOpen}
          onShortcutsOpenChange={setShortcutsOpen}
        />
      ) : null}
      <div className="space-y-6">
        {resumeBanner !== 'none' && storedDraft ? (
          <ResumeBanner
            kind={resumeBanner}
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

        {mode === 'view' && tileCount === 0 ? (
          <DashboardEmptyState title={t`No tiles yet`} description={t`Click Edit to start adding tiles.`} />
        ) : (
          <div className="space-y-4">
            {tileCount > 0 ? (
              <DashboardGrid
                tiles={effectiveDashboard?.tiles ?? []}
                mode={mode}
                selectedTileId={selectedTileId}
                highlightTileId={highlightTileId}
                globalTimeRange={globalTimeRange}
                globalGranularity={tileGranularityOverride}
                globalFilters={globalFilters}
                storedAnswers={storedAnswers}
                onLayoutsChange={handleLayoutsChange}
                onSelectTile={mode === 'edit' ? selectTile : undefined}
                onPatchTile={mode === 'edit' ? handlePatchTile : undefined}
                onDuplicateTile={mode === 'edit' ? duplicateTile : undefined}
                onRemoveTile={mode === 'edit' ? removeTile : undefined}
                onEditTile={mode === 'view' && canEdit && resumeBanner === 'none' ? editTile : undefined}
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
                <>
                  <DashboardTemplatePicker context={templateContext} onSelect={handleSelectDashboardTemplate} />
                  <InlineTemplatePicker
                    onSelect={handleSelectTemplate}
                    context={templateContext}
                    hint={<BuildWithAgentHint />}
                  />
                </>
              ) : showPicker ? (
                // Opened from the edit bar or a shortcut, it can be far below.
                <div ref={scrollIntoViewOnMount}>
                  <InlineTemplatePicker
                    onSelect={handleSelectTemplate}
                    onCancel={() => setShowPicker(false)}
                    context={templateContext}
                  />
                </div>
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
    </>
  )
}
