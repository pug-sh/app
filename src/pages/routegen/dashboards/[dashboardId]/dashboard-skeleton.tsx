import { t } from '@lingui/core/macro'
import Page from '@/components/layout/page'
import { SECTION_LABELS } from '@/components/layout/sections'
import { Skeleton } from '@/components/ui/skeleton'
import { i18n } from '@/lib/language'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'

const Bar = ({ className }: { className: string }) => <Skeleton className={cn('bg-muted-foreground/15', className)} />

const Tile = ({ className }: { className: string }) => (
  <div className={cn('rounded-lg p-4', TILE_SURFACE, className)}>
    <Bar className="h-5 w-28" />
  </div>
)

// A row of figures over a row of charts, as a typical dashboard has.
export const TilesSkeleton = () => (
  <div role="status" aria-label={t`Loading dashboard`} className="grid gap-4 md:grid-cols-12">
    <Tile className="h-40.5 md:col-span-3 md:h-36.5" />
    <Tile className="h-40.5 md:col-span-3 md:h-36.5" />
    <Tile className="h-40.5 md:col-span-3 md:h-36.5" />
    <Tile className="h-40.5 md:col-span-3 md:h-36.5" />
    <Tile className="h-81 md:col-span-6 md:h-77" />
    <Tile className="h-81 md:col-span-6 md:h-77" />
  </div>
)

// Laid out like DashboardHeader over its tiles, so a typical dashboard lands in place.
export const DashboardSkeleton = () => (
  <Page
    title={i18n._(SECTION_LABELS.dashboards)}
    header={
      <div className="space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:justify-between">
          <div className="h-12 pt-1">
            <Bar className="h-7 w-56" />
          </div>
          <Bar className="h-7 w-48 self-end md:mt-1.5 md:self-start" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Bar className="h-7 w-36" />
          <Bar className="h-7 w-34" />
          <Bar className="h-7 w-24" />
          <Bar className="h-7 w-16" />
        </div>
      </div>
    }
  >
    <TilesSkeleton />
  </Page>
)
