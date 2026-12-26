import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { EventsLink } from '@/components/events-link'
import ProjectLink from '@/components/project-link'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { defaultRange } from '@/lib/date-presets'
import { autoGranularity } from '@/lib/granularity'
import { chartEntry, tileLinks } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { hasLinks, peopleChart } from '../goals/goal-links'

const LINK = cn('flex h-6 items-center text-xs text-link underline-offset-4 hover:underline')

// Where an opened idea leads: to everyone who did it, over the time that its test looked at.
export const IdeaLinks = ({ event, test }: { event: EventFilter; test: Idea['test'] }) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const from = tsToDate(test?.firstArrivalTime)
  const range = from ? { from, to: new Date() } : defaultRange()
  if (!hasLinks(event)) return null
  const { insights, events, people } = tileLinks(peopleChart(event), {
    range,
    granularity: autoGranularity(range),
    timeZone,
  })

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
