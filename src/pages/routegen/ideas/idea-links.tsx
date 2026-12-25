import { create } from '@bufbuild/protobuf'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { EventsLink } from '@/components/events-link'
import ProjectLink from '@/components/project-link'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { defaultRange } from '@/lib/date-presets'
import { autoGranularity } from '@/lib/granularity'
import { chartEntry, tileLinks } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'

const LINK = cn('flex h-6 items-center text-xs text-link underline-offset-4 hover:underline')

// Everyone who did it, by day. Visitors without cookies too, whom charts leave out by themselves.
const peopleChart = (event: EventFilter) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event, aggregation: AggregationType.UNIQUE_USERS }],
    includeCookieless: true,
  })

// Where an opened idea leads: to everyone who did it, over the time that its test looked at.
export const IdeaLinks = ({ event, test }: { event: EventFilter; test: Idea['test'] }) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const from = tsToDate(test?.firstArrivalTime)
  const range = from ? { from, to: new Date() } : defaultRange()
  const chart = peopleChart(event)
  // No idea counts bots, and what only they do would show nobody else.
  if (specReadsBotOnlyData(chart)) return null
  const { insights, events, people } = tileLinks(chart, { range, granularity: autoGranularity(range), timeZone })

  return (
    <>
      {insights && (
        <ProjectLink
          href={insights}
          state={chartEntry()}
          className={LINK}
          onClick={() => trackFeature({ featureId: 'ideas.open_insights', featureName: 'Open idea in Insights' })}
        >
          <Trans>Open in Insights</Trans>
        </ProjectLink>
      )}
      {events && (
        <EventsLink
          to={events}
          className={LINK}
          onClick={() => trackFeature({ featureId: 'ideas.see_events', featureName: 'See idea events' })}
        >
          <Trans>See events</Trans>
        </EventsLink>
      )}
      {people && (
        <ProjectLink
          href={people}
          state={chartEntry()}
          className={LINK}
          onClick={() => trackFeature({ featureId: 'ideas.see_people', featureName: 'See idea people' })}
        >
          <Trans>See people</Trans>
        </ProjectLink>
      )}
    </>
  )
}
