import type { PropertyKeyMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import type { FunnelResult, InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type EventSchema, withoutUnseen } from '@/hooks/use-global-filter-schema'
import { isQueryable } from '@/lib/query-limits'

// By its name alone. The capitals tell orderId from paid and grid.
export const looksLikeId = (name: string) =>
  /(^|[_.-])(id|uuid|guid)$/i.test(name) || /[a-z0-9](Id|ID|Uuid|UUID|Guid|GUID)$/.test(name)

// The server lists Pug's own for every event, with a count of 0 where no event of that kind has them.
export const sentNames = (keys: PropertyKeyMeta[]) =>
  keys.filter(({ name, count }) => count > 0n && isQueryable(name)).map(({ name }) => name)

/** The project's own that an event was sent with, or that Pug knows one to bring that hasn't come in yet. */
export const ownNames = ({ unseen, customPropertyKeys }: EventSchema) =>
  // Nothing is counted of what Pug knows beforehand.
  unseen ? customPropertyKeys.map(({ name }) => name).filter(isQueryable) : sentNames(customPropertyKeys)

const inEach = ([first = [], ...rest]: string[][]) => {
  const others = rest.map(names => new Set(names))
  return first.filter(name => others.every(names => names.has(name)))
}

/**
 * What the events of every step were sent with, the project's own named like an ID first. One that hasn't come in yet can
 * still bring whatever the others have, so it rules nothing out. While none has come in, it is what Pug knows of them.
 */
export const sharedProperties = (steps: EventSchema[]) => {
  const known = withoutUnseen(steps)
  const own = inEach(known.map(ownNames))
  const ids = own.filter(looksLikeId)
  return {
    own: [...ids, ...own.filter(name => !looksLikeId(name))],
    system: inEach(known.map(({ autoPropertyKeys }) => sentNames(autoPropertyKeys))),
    hasId: ids.length > 0,
  }
}

/** What a funnel counted once per, where that isn't a person. */
export type OncePer = {
  property: string
  /** Of each step: its events, and those of them without the property, which count for nothing. */
  steps: { events: number; skipped: number }[]
}

/** Rounded down: 100% would say that none of them has it. */
export const percentWithout = ({ events, skipped }: OncePer['steps'][number]) =>
  events > 0 ? Math.floor((skipped * 100) / events) : 0

export const oncePerOf = (result: FunnelResult | undefined): OncePer | undefined => {
  const property = result?.sameProperties[0]
  if (!result || !property) return undefined
  const steps = result.stepEvents.map(({ eventCount, skippedEventCount }) => ({
    events: Number(eventCount),
    skipped: Number(skippedEventCount),
  }))
  return { property, steps }
}

/** Whether a server from before there was the choice answered. It counts people, whatever it is asked. */
export const ignoresProperty = (spec: InsightQuerySpec | undefined, { sameProperties }: FunnelResult) =>
  !!spec?.sameProperties.length && sameProperties.length === 0

// From this share of a step's events on, the chart says that they are left out.
const WORTH_SAYING = 5

export type MissingId =
  { case: 'start' | 'later' | 'never'; step: number } | { case: 'some'; step: number; percent: number }

/**
 * Why the numbers of such a funnel are low, the first of these that fits: no event of the first step or of a later one
 * has the property, nobody gets to a step with the same value, or many events of a step lack it. A step without any
 * events is 0 for another reason.
 */
export const missingId = (
  { steps }: OncePer,
  series: readonly { readonly steps: readonly { readonly count: number }[]; readonly firstStep?: number }[],
): MissingId | undefined => {
  const lacking = steps.findIndex(({ events, skipped }) => events > 0 && skipped === events)
  if (lacking >= 0) return { case: lacking === 0 ? 'start' : 'later', step: lacking }

  // Whoever is in a part that has only later steps got past the ones before them.
  const isReached = (step: number) =>
    series.some(({ steps, firstStep = 1 }) => steps[Math.max(step + 1 - firstStep, 0)]?.count > 0)
  const unreached = steps.findIndex((_, step) => !isReached(step))
  if (unreached > 0 && steps[unreached].events > 0) return { case: 'never', step: unreached }

  const percents = steps.map(percentWithout)
  const percent = Math.max(...percents)
  return percent >= WORTH_SAYING ? { case: 'some', step: percents.indexOf(percent), percent } : undefined
}
