import { type Timestamp, timestampMs } from '@bufbuild/protobuf/wkt'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { countedBy, type Saved } from '@/lib/saved-events'
import type { resultFor } from '../insights/helpers'
import { eventScopes } from './names'

type Answer = Pick<ReturnType<typeof resultFor>, 'spec' | 'coveredRange' | 'goesOn'> & { isNew?: boolean }
type Named = Pick<EventNameMeta, 'name' | 'lastSeenAt'>
// `lastSeenAt` is when the event last came in, or any of those that a saved one counts. A name doesn't say when one last
// passed a filter, so `countedAt` is when one last came in that is counted whatever it holds.
type Known = Named & { countedAt?: Timestamp }

/**
 * What the project's names tell of a chart's event, which is nothing of one that hasn't come in. A saved one is in as
 * soon as one of its events is.
 */
export const whatIsKnown = (name: string, known: readonly Named[], saved: Saved): Known | undefined => {
  const counted = countedBy({ kind: name, filters: [] }, saved)
  const namesOf = (events: typeof counted) => known.filter(each => events.some(({ kind }) => kind === each.name))
  const lastOf = (events: typeof counted) =>
    namesOf(events)
      .flatMap(({ lastSeenAt }) => lastSeenAt ?? [])
      .sort((a, b) => timestampMs(b) - timestampMs(a))
      .at(0)
  if (namesOf(counted).length === 0) return undefined
  const unfiltered = counted.filter(({ filters }) => filters.length === 0)
  return { name, lastSeenAt: lastOf(counted), countedAt: lastOf(unfiltered) }
}

// The events that an answer has something of as soon as they come in: no filter can leave them out, and in a funnel or
// a retention nothing has to happen before them.
const plainEvents = (spec: InsightQuerySpec) => {
  const isFiltered = spec.filterGroups.some(({ filters }) => filters.length > 0)
  const isInSteps = spec.insightType === InsightType.FUNNEL || spec.insightType === InsightType.RETENTION
  const first = spec.events[0]?.event
  // The server adds spend up by itself, whoever joined and whatever the chart is filtered by.
  const spend = spec.retentionSpend?.event
  // Beside another event, amounts that are all 0 look the same as none.
  const amounts = spec.events.length > 1 ? spec.events.filter(({ aggregationProperty }) => aggregationProperty) : []
  return eventScopes(spec)
    .filter(scope => scope === spend || (!isFiltered && (!isInSteps || scope === first)))
    .filter(scope => !amounts.some(({ event }) => event === scope))
    .filter(({ filters }) => filters.length === 0)
    .map(({ kind }) => kind)
}

/**
 * Whether an answer that has nothing of an event misses it, since the event came in after the answer was made. A tile
 * that waited for the event knows that it did, whenever it happened: a phone can send it late. One that was in before
 * can have stopped, so its last time has to be within the period. For any other that has to be after the answer, and
 * nothing else can have kept the event out.
 */
export const isMissed = (
  { name, lastSeenAt, countedAt }: Known,
  { spec, coveredRange, goesOn, isNew }: Answer,
  // The events that the tile said weren't in, those that it knew from before though the list of names lacked them, and
  // those that it was run again for.
  { awaited, wasIn, ranFor }: Record<'awaited' | 'wasIn' | 'ranFor', ReadonlySet<string>>,
) => {
  // Made for the event, and still without it, as where a wrong clock dates it years ahead. Another would lack it too.
  if (isNew && ranFor.has(name)) return false
  if (awaited.has(name)) return true
  if (!spec || !coveredRange || !lastSeenAt) return false
  if (wasIn.has(name)) return timestampMs(lastSeenAt) >= coveredRange.from.getTime()
  if (!goesOn || !countedAt || !plainEvents(spec).includes(name)) return false
  return timestampMs(countedAt) >= coveredRange.to.getTime()
}
