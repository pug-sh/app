import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import type { ReactNode } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import PendingFigure from '@/components/pending-figure'
import { Skeleton } from '@/components/ui/skeleton'
import { themeStyleAtom } from '@/data/theme.atoms'
import { statTileFill, TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { statTileAt } from '@/theme/style'
import { activeUsersTitle, eventsPerUserTitle } from './analytics-queries'
import { ActivityHeader, BreakdownsHeader } from './overview-section-header'
import { OverviewTileShell } from './overview-tile-shell'
import { STAT_FIGURE } from './stat-tile'
import { readTrafficFilters } from './traffic-filters'
import { NAV_KINDS, TRAFFIC_STATS, type TrafficStatId, trafficStatLabel } from './traffic-queries'
import { TrafficStatGrid } from './traffic-stat-strip'
import type { OverviewMode } from './url-state'

const TILE = cn('flex flex-col rounded-lg', TILE_SURFACE)

const Bar = ({ className }: { className: string }) => <Skeleton className={cn('bg-muted-foreground/15', className)} />

const Chart = () => <Skeleton className="h-full bg-muted-foreground/8" />

// The footer's line comes with the schema.
const Tile = ({ title, className, children }: { title: string | null; className: string; children?: ReactNode }) => (
  <OverviewTileShell title={title ?? <Bar className="my-1 h-4 w-20" />} footer="&nbsp;" className={className}>
    {children}
  </OverviewTileShell>
)

// Whether this is a website or an app comes with the schema, so a name the two don't share is a grey bar until then.
const sharedLabel = (id: TrafficStatId) => {
  const [web, app] = NAV_KINDS.map(kind => trafficStatLabel(id, kind))
  return web === app ? web : null
}

const TrafficSkeleton = ({ stat }: { stat: TrafficStatId }) => {
  const style = useAtomValue(themeStyleAtom)
  return (
    <div className="flex flex-col gap-9">
      <div className="flex flex-col gap-3.5">
        {readTrafficFilters().filters.length > 0 && <Bar className="h-6.5 w-48" />}
        <TrafficStatGrid>
          {TRAFFIC_STATS.map(({ id }, index) => {
            const label = sharedLabel(id)
            return (
              <div
                key={id}
                className={cn(TILE, '@container h-[9.25rem] px-4 py-3')}
                style={statTileFill(statTileAt(style, index), id === stat)}
              >
                {label ? (
                  <span className="truncate text-sm font-medium text-muted-foreground">{label}</span>
                ) : (
                  <Bar className="my-1 h-3 w-20" />
                )}
                <span className={STAT_FIGURE}>
                  <PendingFigure />
                </span>
              </div>
            )
          })}
        </TrafficStatGrid>
        <Tile title={sharedLabel(stat)} className="h-[420px]">
          <Chart />
        </Tile>
      </div>
      <section className="flex flex-col gap-4">
        <BreakdownsHeader />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          <Tile title={null} className="h-[420px]" />
          <Tile title={t`Sources`} className="h-[420px]" />
        </div>
      </section>
    </div>
  )
}

const ProductSkeleton = ({ granularity }: { granularity: Granularity | undefined }) => {
  const titles = [activeUsersTitle(granularity), t`Event volume`, eventsPerUserTitle(granularity)]
  return (
    <section className="flex flex-col gap-4">
      <ActivityHeader />
      <div className="flex flex-col gap-3.5">
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
          {titles.map(title => (
            <div key={title} className={cn(TILE, 'h-[8.625rem] px-4 py-3')}>
              <h3 className="truncate font-sans text-sm font-normal text-muted-foreground">{title}</h3>
              <span className="mt-1 text-4xl">
                <PendingFigure />
              </span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-5">
          <Tile title={t`Activity by country`} className="h-[440px] lg:col-span-2">
            <Chart />
          </Tile>
          <Tile title={t`Active users trend`} className="h-[440px] lg:col-span-3">
            <Chart />
          </Tile>
        </div>
      </div>
    </section>
  )
}

// The first screen of either view, until the schema says which events there are to draw.
export const OverviewSkeleton = ({
  mode,
  stat,
  granularity,
}: {
  mode: OverviewMode
  stat: TrafficStatId
  granularity: Granularity | undefined
}) => (
  <div role="status" aria-label={t`Loading overview`}>
    {mode === 'traffic' ? <TrafficSkeleton stat={stat} /> : <ProductSkeleton granularity={granularity} />}
  </div>
)
