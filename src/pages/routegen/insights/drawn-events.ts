import {
  type FunnelResult,
  type InsightQuerySpec,
  type QueryResponse,
  type RetentionResult,
  UserFlowNode_Role,
  type UserFlowResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { eventNames } from '../dashboards/names'
import { pickedEvent } from './user-flow'

const inFunnel = ({ events }: InsightQuerySpec, { series, stepEvents }: FunnelResult) => [
  ...series.flatMap(({ steps }) => steps.filter(({ total }) => total > 0).map(({ eventKind }) => eventKind)),
  // Counted once per property, an event without it is in no step.
  ...stepEvents.flatMap(({ eventCount }, step) => (eventCount > 0n ? [events[step]?.event?.kind] : [])),
]

const inRetention = ({ events, retentionSpend }: InsightQuerySpec, result: RetentionResult) => {
  const cohorts = result.series.flatMap(({ cohorts }) => cohorts)
  const [first, second] = events.map(({ event }) => event?.kind)
  const isBack = cohorts.some(
    ({ points, values, convertedPersonCounts }) =>
      points.some(({ value }) => value !== 0) ||
      values.some(value => value !== 0) ||
      convertedPersonCounts.some(count => count > 0n),
  )
  // Amounts of 0, and events without one, add nothing to a row. The answer still tells of them.
  const isCounted = result.currencyCodes.length > 0 || result.skippedEventCount > 0n
  const isSpent = cohorts.some(({ spend }) => spend !== 0) || result.skippedSpendEventCount > 0n
  return [
    cohorts.some(({ cohortSize }) => cohortSize > 0) && first,
    (isBack || isCounted) && second,
    isSpent && retentionSpend?.event?.kind,
  ]
}

// Whoever did the event is counted, also if they did nothing after it. Without one, a flow is about its steps alone.
const inUserFlow = (spec: InsightQuerySpec, { nodes, links, total, arrived }: UserFlowResult) => {
  const event = pickedEvent(spec.userFlow)
  if (!event) return links.length > 0 ? eventNames(spec) : []
  return [
    total > 0n && event.kind,
    arrived > 0n && spec.userFlow?.before?.kind,
    nodes.some(({ role }) => role === UserFlowNode_Role.UNSPECIFIED) && spec.userFlow?.scope?.kind,
  ]
}

const hasAnything = (result: QueryResponse['result']) => {
  switch (result.case) {
    case 'trends':
      return result.value.series.length > 0 || result.value.nestedTotals.length > 0
    case 'topK':
      return result.value.rows.length > 0
    case 'howOften':
      return result.value.ranges.length > 0
    case 'weekdayHour':
      return result.value.hours.some(({ value }) => value !== 0)
    default:
      // Nothing is missing from an answer that can't be read here.
      return true
  }
}

const inAnswer = (spec: InsightQuerySpec, result: QueryResponse['result']) => {
  if (result.case === 'funnel') return inFunnel(spec, result.value)
  if (result.case === 'retention') return inRetention(spec, result.value)
  if (result.case === 'userFlow') return inUserFlow(spec, result.value)
  if (result.case === 'trends' && spec.events.length > 1) return result.value.series.map(({ eventKind }) => eventKind)
  return hasAnything(result) ? eventNames(spec) : []
}

/** The events of a query that its answer has something of. */
export const drawnEvents = (spec: InsightQuerySpec | undefined, result: QueryResponse['result']) => {
  if (!spec) return []
  const drawn = new Set(inAnswer(spec, result))
  return eventNames(spec).filter(name => drawn.has(name))
}
