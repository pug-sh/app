import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { ArrowRight } from 'lucide-react'
import type { Dashboard } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import HoverSwap from '@/components/hover-swap'
import ProjectLink from '@/components/project-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelative } from '@/hooks/use-relative-time'
import { formatLocal } from '@/lib/intl'
import { tsToDate } from '@/lib/timestamp'
import { tileCount, untitledDashboard } from './constants'
import { DashboardMenu } from './dashboard-menu'
import { DashboardDeleteConfirmation } from './delete-confirmation'
import { tilePosition } from './draft-state'
import { STORED_GRID_COLUMNS } from './grid-layout'
import { shareMark } from './share-mark'

// 2-digit day keeps every row's absolute time one width, so the labels line up.
const formatDashboardTime = (date: Date) =>
  formatLocal(date, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

// Relative time by default, absolute on hover (per the time-display convention).
export const TimeStat = ({ label, ts }: { label?: string; ts: Timestamp | undefined }) => {
  const date = tsToDate(ts)
  if (!date) return null
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums md:justify-end">
      {label && <span>{label}</span>}
      <HoverSwap primary={formatRelative(date)} secondary={formatDashboardTime(date)} />
    </span>
  )
}

// The top of the board, drawn small: a column and a row are about the same size on screen.
const OUTLINE_ROWS = (STORED_GRID_COLUMNS * 2) / 3

const LayoutOutline = ({ dashboard }: { dashboard: Dashboard }) => (
  <svg
    aria-hidden
    viewBox={`0 0 ${STORED_GRID_COLUMNS} ${OUTLINE_ROWS}`}
    className="mt-0.5 h-8 w-12 shrink-0 rounded-md bg-muted/60 p-1 text-muted-foreground/70 transition-colors group-hover:bg-muted group-hover:text-muted-foreground"
  >
    {dashboard.tiles.map(tile => {
      const { x, y, w, h } = tilePosition(tile)
      if (y >= OUTLINE_ROWS) return null
      return (
        <rect
          key={tile.id}
          x={x + 1}
          y={y + 1}
          width={Math.max(w - 2, 1)}
          height={Math.max(h - 2, 1)}
          rx={2}
          fill="currentColor"
          opacity={0.5}
        />
      )
    })}
  </svg>
)

// As tall as a row, while the list is on the way.
export const DashboardRowSkeleton = () => (
  <div className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
    <div className="flex items-start gap-3">
      <Skeleton className="mt-0.5 h-8 w-12 bg-muted-foreground/15" />
      <div>
        <Skeleton className="mt-1 h-3 w-36 bg-muted-foreground/15" />
        <Skeleton className="mt-2.5 mb-0.5 h-3 w-56 bg-muted-foreground/15" />
      </div>
    </div>
    <Skeleton className="my-1.5 h-3 w-48 bg-muted-foreground/15" />
  </div>
)

type DashboardListRowProps = {
  dashboard: Dashboard
  pendingDelete: boolean
  deleting: boolean
  onRequestDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
  onDuplicate: () => void
  onOpenEmpty: () => void
}

export const DashboardListRow = ({
  dashboard,
  pendingDelete,
  deleting,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onDuplicate,
  onOpenEmpty,
}: DashboardListRowProps) => {
  if (pendingDelete) {
    return (
      <div className="py-2 md:col-span-full">
        <DashboardDeleteConfirmation
          target={{ type: 'dashboard', dashboardId: dashboard.id, displayName: dashboard.displayName }}
          deleting={deleting}
          onCancel={onCancelDelete}
          onConfirm={onConfirmDelete}
        />
      </div>
    )
  }

  const createdAt = tsToDate(dashboard.createTime)
  const updatedAt = tsToDate(dashboard.updateTime)
  // Hide the redundant "Created" when it matches "Updated" (never edited).
  const showCreated = createdAt && (!updatedAt || createdAt.getTime() !== updatedAt.getTime())
  const { Icon, label } = shareMark(dashboard)

  return (
    <ProjectLink
      href={`/dashboards/${dashboard.id}`}
      onClick={() => {
        // An empty dashboard has nothing to view, so open it straight in edit mode.
        if (dashboard.tiles.length === 0) onOpenEmpty()
      }}
      className="group -mx-2 grid gap-3 rounded-lg px-2 py-4 transition-colors hover:bg-muted/40 md:col-span-full md:grid-cols-subgrid md:items-center md:gap-x-8"
    >
      <div className="flex min-w-0 items-start gap-3">
        <LayoutOutline dashboard={dashboard} />
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <p
              translate={dashboard.displayName ? 'no' : undefined}
              className="truncate text-sm font-medium text-foreground"
            >
              {dashboard.displayName || untitledDashboard()}
            </p>
            {dashboard.shareId ? (
              <Badge variant="secondary" className="shrink-0">
                <Icon />
                {label}
              </Badge>
            ) : null}
          </div>
          <p
            translate={dashboard.description ? 'no' : undefined}
            className="mt-1 max-w-2xl truncate text-xs text-muted-foreground"
          >
            {dashboard.description || t`No description yet`}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-muted-foreground text-xs md:contents">
        <span className="tabular-nums md:text-right">{tileCount(dashboard.tiles.length)}</span>
        <TimeStat label={t`Updated`} ts={dashboard.updateTime} />
        <span className="hidden lg:block">
          {showCreated ? <TimeStat label={t`Created`} ts={dashboard.createTime} /> : null}
        </span>
        <span className="ml-auto flex items-center justify-end gap-1">
          {/* The row is a link, and the menu is inside it for React, though not on the page. */}
          <span
            onClick={event => {
              event.preventDefault()
              event.stopPropagation()
            }}
          >
            <DashboardMenu
              dashboard={dashboard}
              trigger={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t`Dashboard menu`}
                  className="text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100 any-pointer-coarse:opacity-100 print:hidden"
                />
              }
              inRow
              onDuplicate={onDuplicate}
              onRequestDelete={onRequestDelete}
              deleting={deleting}
            />
          </span>
          <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
        </span>
      </div>
    </ProjectLink>
  )
}
