import { Trans } from '@lingui/react/macro'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { OnwardLink } from '@/components/onward-link'
import { eventChartHref } from '@/lib/open-in-insights'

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
  place: 'events' | 'profile' | 'session'
}) => (
  <OnwardLink
    href={eventChartHref(event, { range, includeBots })}
    onClick={() => trackFeature({ featureId: `${place}.chart_event`, featureName: 'Chart an event' })}
  >
    <Trans>Chart it</Trans>
  </OnwardLink>
)
