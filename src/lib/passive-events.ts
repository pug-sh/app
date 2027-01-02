import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'

// A passive event can come while the person isn't there: a push, a renewal, the list of tools that an assistant asked
// for. Only the server tells which are. It knows its standard events by their kind, and a project's own by the
// `$passive` they were sent with.

/** What the numbers of a session count. It shows a passive event that came in meanwhile, and counts it in none. */
export const activeOf = (events: ActivityEvent[]) => events.filter(event => !event.passive)

/** What a session's times and its device go by: passive events only where there is nothing else. */
export const datedOf = (events: ActivityEvent[]) => {
  const active = activeOf(events)
  return active.length > 0 ? active : events
}

/** An event as a row lists it that says "passive": without the mark that says the same. */
export const withoutPassiveMark = (event: ActivityEvent) => {
  if (!event.passive || !event.autoProperties) return event
  const { $passive: _, ...autoProperties } = event.autoProperties
  return { ...event, autoProperties }
}
