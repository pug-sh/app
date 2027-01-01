import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Flag, MoreHorizontal } from 'lucide-react'
import { useMemo } from 'react'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import ProjectLink from '@/components/project-link'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { chartEvent, partLinks } from '@/lib/insights-link'
import { hasSavedEvent } from '@/lib/saved-events'
import { SeeEventsItem, SeePeopleItem } from '../dashboards/tile-links'
import { countGoalLink, useGoalLink } from '../goals/use-goal-link'
import { TestItem } from '../ideas/test-item'
import { countSeeEvents, countSeePeople } from './charts/part-links'

// To the chart's one event as a goal. The menu draws this as it opens, so only then are the goals asked for, and nobody
// can use it until they are known.
const GoalItem = ({ spec }: { spec: InsightQuerySpec }) => {
  const goal = useGoalLink(useMemo(() => chartEvent(spec), [spec]))
  if (goal === undefined) return null
  const isGoal = !!goal?.isGoal
  return (
    <DropdownMenuItem
      disabled={!goal}
      render={<ProjectLink href={goal?.href ?? '/goals'} />}
      onClick={() => countGoalLink('insights', isGoal)}
    >
      <Flag className="size-4" />
      {isGoal ? <Trans>See goal</Trans> : <Trans>Set as goal</Trans>}
    </DropdownMenuItem>
  )
}

// Where the page's chart leads as a whole, by the query and window of the answer on screen. It has its room from the
// start, or the buttons before it would move once there is an answer.
export const ChartMenu = ({
  spec,
  range,
}: {
  spec: InsightQuerySpec | undefined
  range: { from: Date; to: Date } | undefined
}) => {
  const { events: saved } = useSavedEvents(hasSavedEvent(spec))
  const { events, people } = spec && range ? partLinks(spec, range, {}, saved) : {}
  return (
    <div className="size-7 print:hidden">
      {spec && (events || people) ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label={t`More actions`} />}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-44">
            {events ? <SeeEventsItem to={events} onClick={() => countSeeEvents('chart')} /> : null}
            {people ? <SeePeopleItem to={people} onClick={() => countSeePeople('chart')} /> : null}
            <GoalItem spec={spec} />
            <TestItem spec={spec} place="insights" />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
