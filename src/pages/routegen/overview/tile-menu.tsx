import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { MoreHorizontal } from 'lucide-react'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { cn } from '@/lib/utils'
import { type CompareTo, drawsPrior } from '../dashboards/compare-query'
import { getInitialGranularity } from '../dashboards/query'
import { TileLinkItems } from '../dashboards/tile-links'
import { tileLook } from '../dashboards/tile-settings'
import { overviewLinks } from './overview-links'

// An Overview tile's `…` button, for a tile that is a `group/tile`. It is hidden by opacity alone, so its room is kept
// and nothing moves when it shows, and it sits a little past the tile's content, so its dots end where that does. On a
// narrow title line, which is a `@container`, it is slimmer and further out: the names of the number tiles only just fit.
// A tile that no page can ask for has none.
export const OverviewTileMenu = ({
  title,
  query,
  pageQuery,
  range,
  granularity = getInitialGranularity(query),
  viewMode = DashboardTileViewMode.LINE,
  compareTo = 'off',
  className,
}: {
  title: string
  query: QueryRequest
  // What the whole page asks, where the tile leaves out a filter of it.
  pageQuery?: QueryRequest
  range: TimeRange
  granularity: Granularity | undefined
  // How the tile draws it, where that isn't a plain line or the one way that its kind has.
  viewMode?: DashboardTileViewMode
  compareTo?: CompareTo
  className?: string
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const look = tileLook(query.spec, { viewMode })
  const comparePrior = drawsPrior(compareTo, viewMode, query.spec)
  const links = overviewLinks(query, { range, granularity, timeZone, look, comparePrior }, pageQuery)
  if (!links.insights && !links.events && !links.people) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t`Tile menu: ${title}`}
            className={cn(
              '-mr-2 opacity-0 transition-opacity group-hover/tile:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100 any-pointer-coarse:opacity-100 @max-[22rem]:-mr-3.5 @max-[22rem]:w-5 print:hidden',
              className,
            )}
          />
        }
      >
        <MoreHorizontal className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <TileLinkItems links={links} place="overview" />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
