import { t } from '@lingui/core/macro'
import { MoreHorizontal } from 'lucide-react'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { partLinks } from '@/lib/insights-link'
import { SeeEventsItem, SeePeopleItem } from '../dashboards/tile-links'
import { countSeeEvents, countSeePeople } from './charts/part-links'

// Where the page's chart leads as a whole, by the query and window of the answer on screen. It has its room from the
// start, or the buttons before it would move once there is an answer.
export const ChartMenu = ({
  spec,
  range,
}: {
  spec: InsightQuerySpec | undefined
  range: { from: Date; to: Date } | undefined
}) => {
  const { events, people } = spec && range ? partLinks(spec, range) : {}
  return (
    <div className="size-7 print:hidden">
      {events || people ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={t`More actions`} />}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            {events ? <SeeEventsItem to={events} onClick={() => countSeeEvents('chart')} /> : null}
            {people ? <SeePeopleItem to={people} onClick={() => countSeePeople('chart')} /> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
