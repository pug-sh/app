import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { OnwardLink } from '@/components/onward-link'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { botOf } from '@/lib/auto-properties'
import { listedEvent, saysWhich } from '@/lib/listed-event'
import { eventChartHref, whoDidLink } from '@/lib/open-in-insights'
import { countGoalLink, useGoalLink } from '@/pages/routegen/goals/use-goal-link'
import { countIdeaLink, useIdeaLink } from '@/pages/routegen/ideas/use-idea-link'

type Place = 'events' | 'profile' | 'session' | 'replay'

const GoalAction = ({ listed, place }: { listed: EventFilter | undefined; place: Place }) => {
  const goal = useGoalLink(listed)
  const isGoal = !!goal?.isGoal
  return (
    <OnwardLink href={goal && goal.href} onClick={() => countGoalLink(place, isGoal)}>
      {isGoal ? <Trans>See goal</Trans> : <Trans>Set as goal</Trans>}
    </OnwardLink>
  )
}

const TestAction = ({ listed, place }: { listed: EventFilter | undefined; place: Place }) => {
  const href = useIdeaLink(listed)
  return (
    <OnwardLink href={href} onClick={() => countIdeaLink(place)}>
      <Trans>Test this</Trans>
    </OnwardLink>
  )
}

/** What an opened event leads to. A link added here stands wherever an event opens. */
export const EventActions = ({
  event,
  range,
  includeBots,
  place,
}: {
  event: ActivityEvent
  range: TimeRange | undefined
  // The page's bots switch. A person's pages have none.
  includeBots?: boolean
  place: Place
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const page = { range, includeBots }
  const people = whoDidLink(event, { ...page, timeZone })
  // Neither a goal nor an idea counts bots, and one on any page is about something other than the page of this event.
  const listed = useMemo(() => {
    const canLead = !botOf(event.autoProperties) && saysWhich(event)
    return canLead ? listedEvent(event) : undefined
  }, [event])
  return (
    <>
      <OnwardLink
        href={eventChartHref(event, page)}
        onClick={() => trackFeature({ featureId: `${place}.chart_event`, featureName: 'Chart an event' })}
      >
        <Trans>Chart it</Trans>
      </OnwardLink>
      <OnwardLink
        href={people?.href}
        includeBots={people?.includeBots}
        onClick={() => trackFeature({ featureId: `${place}.who_did`, featureName: 'See who did an event' })}
      >
        <Trans>Who did this</Trans>
      </OnwardLink>
      <GoalAction listed={listed} place={place} />
      <TestAction listed={listed} place={place} />
    </>
  )
}
