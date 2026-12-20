import { Plus } from 'lucide-react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { DashboardDeleteConfirmation, type DashboardDeleteTarget } from '../delete-confirmation'
import { EditBar } from '../edit-bar'
import { DashboardGrid } from '../grid'
import { AiSetupLink, McpGuideLink } from '../mcp-guide-link'
import type { StoredAnswers } from '../stored-answers'
import { InlineTemplatePicker } from '../template-picker'
import { TileConfigPanel } from '../tile-config-panel'
import { DashboardEmptyState } from '../tiles'
import { ResumeBanner } from './resume-banner'
import type { useDashboardEditor } from './use-dashboard-editor'

const BuildWithAgentHint = () => (
  <>
    Or connect Claude or another AI assistant to Pug's MCP server and ask it to build this dashboard for you.{' '}
    <McpGuideLink>Setup guide</McpGuideLink>
  </>
)

export const DashboardCanvas = ({
  editor,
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
    handleSave,
    handleDiscard,
    resumeBanner,
    storedDraft,
    resumeEditing,
    effectiveDashboard,
    selectedTileId,
    selectedTile,
    highlightTileId,
    showPicker,
    setShowPicker,
    handleLayoutsChange,
    selectTile,
    deselectTile,
    handlePatchTile,
    duplicateTile,
    handleSelectTemplate,
    patchSelectedTile,
    patchSelectedTileSilent,
    removeSelectedTile,
    duplicateSelectedTile,
    templateContext,
  } = editor

  const tileCount = effectiveDashboard?.tiles.length ?? 0

  return (
    <div className="space-y-6">
      {mode === 'edit' ? (
        <EditBar dirtyCount={dirtyCount} saving={saving} onSave={handleSave} onDiscard={handleDiscard} />
      ) : null}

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
        <DashboardEmptyState title="No tiles yet" description="Click Edit to start adding tiles." />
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
              settingsTileId={mode === 'edit' ? selectedTileId : null}
              renderSettings={anchor =>
                selectedTile ? (
                  <TileConfigPanel
                    key={selectedTile.id}
                    tile={selectedTile}
                    anchor={anchor}
                    onClose={deselectTile}
                    onPatch={patchSelectedTile}
                    onPatchSpec={patchSelectedTileSilent}
                    onDelete={removeSelectedTile}
                    onDuplicate={duplicateSelectedTile}
                  />
                ) : null
              }
            />
          ) : null}
          {mode === 'edit' ? (
            tileCount === 0 ? (
              <InlineTemplatePicker
                onSelect={handleSelectTemplate}
                context={templateContext}
                hint={<BuildWithAgentHint />}
              />
            ) : showPicker ? (
              <InlineTemplatePicker
                onSelect={handleSelectTemplate}
                onCancel={() => setShowPicker(false)}
                context={templateContext}
              />
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setShowPicker(true)}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-primary/40 border-dashed py-6 text-link text-sm transition-colors hover:bg-primary/5"
                >
                  <Plus className="size-4" />
                  Add tile
                </button>
                <div className="flex justify-end">
                  <AiSetupLink />
                </div>
              </div>
            )
          ) : null}
        </div>
      )}
    </div>
  )
}
