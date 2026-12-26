import { useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { useCan } from '@/auth/can'
import { canBeGoal, ideaHref } from '@/lib/goal-link'

type Place = 'events' | 'profile' | 'session' | 'insights' | 'dashboard'

/** Counts a use of such a link, by the page it is on. */
export const countIdeaLink = (place: Place) =>
  trackFeature({ featureId: `${place}.test_event`, featureName: 'Test an event' })

/** The sentence of a new idea with an event in it. Undefined where no idea can be about that, or this person writes none. */
export const useIdeaLink = (event: EventFilter | undefined) => {
  const canWrite = useCan()('create', 'idea')
  return useMemo(() => (canWrite && event && canBeGoal(event) ? ideaHref(event) : undefined), [canWrite, event])
}
