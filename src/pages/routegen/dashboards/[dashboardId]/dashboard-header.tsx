import { type Atom, useAtomValue } from 'jotai'
import { CalendarRange, Clock, Copy, Edit3, MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Can } from '@/auth/can'
import { canAtom } from '@/auth/permissions'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { OptionChip } from '@/components/option-chip'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { granularityDisabledReason } from '@/lib/granularity'
import { NotesControl } from '../../insights/charts/notes-control'
import { BoardAnswerTime } from '../answer-age'
import { UNTITLED_DASHBOARD_NAME } from '../constants'
import type { DashboardMetaPatch } from '../draft-state'
import { InlineEditableText } from '../editor-shared'
import { tileDrawsNotes } from '../tile-settings'
import {
  DASHBOARD_DEFAULT_GRANULARITIES,
  DASHBOARD_DEFAULT_RANGE_OPTIONS,
  dashboardDefaultRangePreview,
  GLOBAL_DASHBOARD_GRANULARITIES,
} from './controls-helpers'
import { ShareControl } from './share-popover'

// Duplicate copies the dashboard as it is saved, so an edit in progress goes without it.
const DashboardMenu = ({
  onDuplicate,
  onRequestDelete,
  deleting,
}: {
  onDuplicate?: () => void
  onRequestDelete: () => void
  deleting: boolean
}) => {
  const can = useAtomValue(canAtom)
  const canDuplicate = onDuplicate && can('create', 'dashboard')
  const canDelete = can('delete', 'dashboard')
  if (!canDuplicate && !canDelete) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="More actions" />}>
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {canDuplicate ? (
          <DropdownMenuItem onClick={onDuplicate}>
            <Copy className="size-4" />
            Duplicate dashboard
          </DropdownMenuItem>
        ) : null}
        {canDelete ? (
          <DropdownMenuItem variant="destructive" onClick={onRequestDelete} disabled={deleting}>
            <Trash2 className="size-4" />
            Delete dashboard
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export const DashboardHeader = ({
  dashboard,
  editing,
  meta,
  autoFocusName,
  onPatchMeta,
  globalTimeRange,
  globalGranularity,
  onTimeRangeChange,
  onGranularityChange,
  answerTimes,
  onRefresh,
  canEdit,
  onEdit,
  onDuplicate,
  onRequestDelete,
  deleting,
  shareId,
  sharing,
  onTogglePublic,
  filters,
  editActions,
  saved,
}: {
  dashboard: Dashboard
  editing: boolean
  meta: Dashboard | null
  autoFocusName: boolean
  onPatchMeta: (patch: DashboardMetaPatch) => void
  globalTimeRange: TimeRange | undefined
  globalGranularity: Granularity
  onTimeRangeChange: (range: TimeRange | undefined) => void
  onGranularityChange: (granularity: Granularity) => void
  answerTimes: Atom<ReadonlyMap<string, number>>
  onRefresh: () => void
  canEdit: boolean
  onEdit: () => void
  onDuplicate: () => void
  onRequestDelete: () => void
  deleting: boolean
  shareId: string
  sharing: boolean
  onTogglePublic: (next: boolean) => void
  filters?: ReactNode
  // The edit bar takes the view actions' place while editing; Saved leads them for a moment after a save.
  editActions?: ReactNode
  saved?: ReactNode
}) => (
  <div className="space-y-4">
    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0 flex-1 break-words">
        {editing ? (
          <InlineEditableText
            value={meta?.displayName ?? ''}
            onChange={next => onPatchMeta({ displayName: next })}
            placeholder={UNTITLED_DASHBOARD_NAME}
            autoFocus={autoFocusName}
            className="min-h-12 flex-1 text-3xl tracking-tight outline-hidden"
          />
        ) : (
          <h1 className="min-h-12 text-3xl tracking-tight">{dashboard.displayName || UNTITLED_DASHBOARD_NAME}</h1>
        )}
      </div>
      {/* Beside the name, the actions wrap where they would leave it less than 14.25rem. */}
      <div className="shrink-0 md:max-w-[calc(100%-15rem)] md:pt-1.5">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {editing ? (
            editActions
          ) : (
            <>
              {saved}
              <div className="flex items-center gap-1 print:hidden">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={onRefresh}
                  aria-label="Refresh dashboard"
                  className="text-muted-foreground"
                >
                  <RefreshCw className="size-4" />
                </Button>
                <BoardAnswerTime times={answerTimes} />
              </div>
              <Can action="update" resource="dashboard">
                <ShareControl shareId={shareId} sharing={sharing} onTogglePublic={onTogglePublic} />
              </Can>
              {canEdit ? (
                <Button size="sm" variant="outline" onClick={onEdit}>
                  <Edit3 className="size-3" />
                  Edit
                </Button>
              ) : null}
            </>
          )}
          {dashboard.id ? (
            <DashboardMenu
              onDuplicate={editing ? undefined : onDuplicate}
              onRequestDelete={onRequestDelete}
              deleting={deleting}
            />
          ) : null}
        </div>
      </div>
    </div>
    {editing ? (
      <InlineEditableText
        value={meta?.description ?? ''}
        onChange={next => onPatchMeta({ description: next })}
        placeholder="Add a short description for what this dashboard tracks"
        multiline
        className="-mt-2 min-h-6 max-w-5xl break-words text-sm text-muted-foreground outline-hidden"
      />
    ) : dashboard.description ? (
      <p className="-mt-2 max-w-5xl break-words text-sm text-muted-foreground">{dashboard.description}</p>
    ) : null}
    <div className="flex flex-wrap items-center gap-2">
      {editing ? (
        // In edit mode these controls set the dashboard's saved defaults (the range and
        // granularity it opens at) rather than the ephemeral per-view override.
        <>
          <OptionChip
            label="default range"
            icon={CalendarRange}
            options={DASHBOARD_DEFAULT_RANGE_OPTIONS}
            value={meta?.defaultTimeRange ?? TimeRangePreset.UNSPECIFIED}
            onChange={value => onPatchMeta({ defaultTimeRange: value })}
            stableWidth
          />
          <OptionChip
            label="default granularity"
            icon={Clock}
            options={DASHBOARD_DEFAULT_GRANULARITIES}
            value={meta?.defaultGranularity ?? Granularity.UNSPECIFIED}
            onChange={value => onPatchMeta({ defaultGranularity: value })}
            isOptionDisabled={value =>
              granularityDisabledReason(value, dashboardDefaultRangePreview(meta?.defaultTimeRange))
            }
            stableWidth
          />
        </>
      ) : (
        <>
          <DateRangePicker value={globalTimeRange} onChange={onTimeRangeChange} allowUnset unsetLabel="Default range" />
          <OptionChip
            label="granularity"
            icon={Clock}
            options={GLOBAL_DASHBOARD_GRANULARITIES}
            value={globalGranularity}
            onChange={onGranularityChange}
            isOptionDisabled={v => granularityDisabledReason(v, globalTimeRange)}
          />
          {dashboard.tiles.some(tileDrawsNotes) ? <NotesControl /> : null}
        </>
      )}
      {filters ? (
        <>
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          {filters}
        </>
      ) : null}
    </div>
  </div>
)
