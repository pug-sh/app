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
import { chartEntry, dayFrom, tileLinks } from '@/lib/insights-link'
import { tsToDate } from '@/lib/timestamp'
import { knownZone } from '@/lib/timezone'
import { cn } from '@/lib/utils'
import { hasLinks, peopleChart } from '../goals/goal-links'
import { isReturn } from './verdicts'

const LINK = cn('flex h-6 items-center text-xs text-link underline-offset-4 hover:underline')

// The end of the last day that a test looked at, which is the one before it. Only those can have come back who have
// their second week behind them, so for that it is two weeks earlier.
const lastDayOf = (tested: Date, isAboutReturn: boolean, timeZone: string) =>
  new Date(dayFrom(tested, isAboutReturn ? -14 : 0, timeZone).getTime() - 1)

// Where an opened idea leads: to everyone who did it, over the time that its test looked at.
export const IdeaLinks = ({ event, idea }: { event: EventFilter; idea: Idea }) => {
  const timeZone = knownZone(useAtomValue(activeProjectTimezoneAtom))
  const from = tsToDate(idea.test?.firstArrivalTime)
  const tested = tsToDate(idea.test?.testTime)
  const range = from && tested ? { from, to: lastDayOf(tested, isReturn(idea), timeZone) } : defaultRange()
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
