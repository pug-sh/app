import { create } from '@bufbuild/protobuf'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { EventsLink } from '@/components/events-link'
import ProjectLink from '@/components/project-link'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { defaultRange } from '@/lib/date-presets'
import { autoGranularity } from '@/lib/granularity'
import { chartEntry, tileLinks } from '@/lib/insights-link'
import { cn } from '@/lib/utils'
import { notesByGoal } from '../notes/sort-goal'

const GOAL_LINK = cn('flex h-6 items-center text-link underline-offset-4 hover:underline')

// Everyone who did it, by day. Goals and ideas count visitors without cookies, too, and charts leave them out by
// themselves.
export const peopleChart = (event: EventFilter) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event, aggregation: AggregationType.UNIQUE_USERS }],
    includeCookieless: true,
  })

// Whether a goal or an idea leads anywhere. What only bots do doesn't: neither counts bots, and those pages would show
// only them.
export const hasLinks = (event: EventFilter) => !specReadsBotOnlyData(peopleChart(event))

// Where an open goal leads: to everyone who did it, over the days that it counts, and to the notes that brought people
// to it.
export const GoalLinks = ({
  id,
  event,
  noted,
  explained,
}: {
  id: string
  event: EventFilter
  noted: boolean
  // Whether its row already says why it counts fewer.
  explained: boolean
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const range = defaultRange()
  const { insights, events } = tileLinks(peopleChart(event), { range, granularity: autoGranularity(range), timeZone })

  return (
    <>
      <div className="flex flex-wrap gap-x-4 text-xs">
        {insights && (
          <ProjectLink
            href={insights}
            state={chartEntry()}
            className={GOAL_LINK}
            onClick={() => trackFeature({ featureId: 'goals.open_insights', featureName: 'Open goal in Insights' })}
          >
            <Trans>Open in Insights</Trans>
          </ProjectLink>
        )}
        {events && (
          <EventsLink
            to={events}
            className={GOAL_LINK}
            onClick={() => trackFeature({ featureId: 'goals.see_events', featureName: 'See goal events' })}
          >
            <Trans>See events</Trans>
          </EventsLink>
        )}
        {noted && (
          <ProjectLink
            href={notesByGoal(id)}
            className={GOAL_LINK}
            onClick={() => trackFeature({ featureId: 'goals.see_notes', featureName: 'See goal notes' })}
          >
            <Trans>See notes</Trans>
          </ProjectLink>
        )}
      </div>
      {!explained && (
        <p className="mt-1 text-xs text-muted-foreground">
          <Trans>
            Insights and Events show everyone who did it, while a goal counts only those who did it within a day of
            arriving.
          </Trans>
        </p>
      )}
    </>
  )
}
