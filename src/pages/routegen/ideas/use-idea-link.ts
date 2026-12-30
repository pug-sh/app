import { useMemo } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import { useCan } from '@/auth/can'
import { canBeGoal, ideaHref } from '@/lib/goal-link'
import { isEveryViewOrClick } from '@/lib/listed-event'

type Place = 'events' | 'profile' | 'session' | 'replay' | 'insights' | 'dashboard'

/** Counts a use of such a link, by the page it is on. */
export const countIdeaLink = (place: Place) =>
  trackFeature({ featureId: `${place}.test_event`, featureName: 'Test an event' })

/**
 * The sentence of a new idea with an event in it. Undefined where no idea can be about that, where one could only find
 * that almost everybody does it, and for someone who writes none.
 */
export const useIdeaLink = (event: EventFilter | undefined) => {
  const canWrite = useCan()('create', 'idea')
  return useMemo(() => {
    const canTest = canWrite && event && canBeGoal(event) && !isEveryViewOrClick(event)
    return canTest ? ideaHref(event) : undefined
  }, [canWrite, event])
}
