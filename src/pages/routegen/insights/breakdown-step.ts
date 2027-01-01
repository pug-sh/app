import { clearField, clone, create, equals } from '@bufbuild/protobuf'
import { useState } from 'react'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type FunnelResult,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import type { EventSchema } from '@/hooks/use-global-filter-schema'
import { ownNames, sentNames } from './once-per'

// A split funnel takes the values of its breakdowns from one of its steps. As in the query, steps are counted from 1.

// What the events of a step were sent with, or nothing while nobody knows.
type Sent = EventSchema | undefined
export type SchemaOf = (kind: string) => Sent

/**
 * Those of the properties that the events of a step were sent without. Undefined while nobody knows, as with an event that
 * hasn't come in yet, unless Pug knows it to have them all.
 */
export const lacking = (sent: Sent, properties: readonly string[]) => {
  if (!sent) return undefined
  const names = new Set([...sentNames(sent.autoPropertyKeys), ...ownNames(sent)])
  const missing = properties.filter(property => !names.has(property))
  return sent.unseen && missing.length > 0 ? undefined : missing
}

/**
 * The first step whose events were sent with all of the properties, or else with the most of them, which is step 1 where
 * none has any. Undefined while nobody knows of a single step.
 *
 * An event that hasn't come in yet can bring them. So where no other step has any, or only the last, which nothing comes
 * after, it is the first such event.
 */
export const firstStepWith = (steps: readonly Sent[], properties: readonly string[]) => {
  const lacks = steps.map(sent => lacking(sent, properties)?.length ?? Infinity)
  const least = Math.min(...lacks)
  const best = lacks.indexOf(least) + 1
  const unseen = steps.slice(0, -1).findIndex(sent => sent?.unseen) + 1
  if (unseen > 0 && (least >= properties.length || best === steps.length)) return unseen
  return least === Infinity ? undefined : best
}

// Whether one of them that is still being read can come first.
const isLooking = (steps: readonly Sent[], properties: readonly string[], loading: boolean) => {
  const unread = loading ? steps.indexOf(undefined) : -1
  return unread >= 0 && !steps.slice(0, unread).some(sent => lacking(sent, properties)?.length === 0)
}

// One that couldn't be read can have any property, as one that hasn't come in yet can bring it.
const UNREAD: EventSchema = Object.assign(create(GetFilterSchemaResponseSchema), { unseen: true })

/**
 * The step for a split that has none yet, which is one by the last (see useBreakdownStep). Undefined while it is looked
 * for, and the last where really no other has the properties.
 */
export const findStep = (steps: readonly Sent[], properties: readonly string[], loading: boolean) => {
  if (isLooking(steps, properties, loading)) return undefined
  const known = steps.map(sent => sent ?? UNREAD)
  return firstStepWith(known, properties)
}

/** What the step of a funnel's split is found by: the events of its steps, and its properties. */
export const splitOf = ({ events, breakdowns }: InsightQuerySpec) => ({
  kinds: events.map(({ event }) => event?.kind ?? ''),
  properties: breakdowns.map(({ property }) => property),
})

// The row of a step that isn't up to Pug, and whether somebody picked it.
type Picked = { id: string | undefined; byPerson: boolean }
const UP_TO_PUG: Picked = { id: undefined, byPerson: false }

/**
 * The step that an opened funnel is split by, among all of its events. One that names none was saved with step 1, which
 * nobody has picked.
 */
export const openedStep = (
  {
    insightType,
    breakdowns,
    breakdownStep = 1,
  }: {
    insightType?: InsightType
    breakdowns: readonly string[]
    breakdownStep?: number
  },
  events: readonly EventFilterEntry[],
): Picked => {
  if (insightType !== InsightType.FUNNEL || breakdowns.length === 0) return UP_TO_PUG
  return { id: events[breakdownStep - 1]?.id, byPerson: breakdownStep > 1 }
}

/**
 * The step that a funnel's split goes by. Until somebody picks one it is the first whose events have the property. A
 * picked one stays with its event, whichever are taken out before it, for as long as it isn't the last.
 *
 * While the events are still being read, and one of them could come first, it is the last step. No chart is drawn or saved
 * by that one, so nobody keeps a wrong step, and a chart that is opened with it looks again. A tile goes on with it, and
 * its dashboard looks for the step instead (see useMissingSteps).
 */
export const useBreakdownStep = ({
  rows,
  breakdowns,
  schemaOf,
  loading,
  opened,
  written,
}: {
  // The funnel's steps.
  rows: readonly EventFilterEntry[]
  breakdowns: readonly string[]
  schemaOf: SchemaOf
  // Whether those that `schemaOf` doesn't know are still being read. Once that has failed, they stay unknown.
  loading: boolean
  opened: Picked
  // The query of the tile that is being edited.
  written?: InsightQuerySpec
}) => {
  const [picked, setPicked] = useState(opened)
  const at = rows.findIndex(({ id }) => id === picked.id) + 1
  const stands = at === 1 || (at > 1 && at < rows.length)
  const kinds = rows.map(({ kind }) => kind)
  const sent = kinds.map(schemaOf)
  const found = isLooking(sent, breakdowns, loading) ? rows.length : (firstStepWith(sent, breakdowns) ?? at)
  // For as long as it is the split that the tile has, the chart goes by the tile's step, whichever that is.
  const isWritten =
    written?.insightType === InsightType.FUNNEL &&
    JSON.stringify(splitOf(written)) === JSON.stringify({ kinds, properties: breakdowns })
  let step = at
  if (!stands) step = isWritten ? written.breakdownStep : found

  return {
    // Undefined for step 1, which a query needn't name.
    breakdownStep: breakdowns.length > 0 && step > 1 ? step : undefined,
    isUpToPug: !stands,
    pickBreakdownStep: (next: number) => setPicked({ id: rows[next - 1]?.id, byPerson: true }),
    // For other breakdowns than before. The step that somebody picked stays if its events have them.
    onSplit: (next: readonly string[]) => {
      const lacks = picked.byPerson && lacking(sent[at - 1], next)
      if (!picked.byPerson || (lacks && lacks.length > 0)) setPicked(UP_TO_PUG)
    },
  }
}

/** The query split by another step. The first isn't named, as in one that never had another. */
export const withStep = (spec: InsightQuerySpec, step = 1) => {
  const next = clone(InsightQuerySpecSchema, spec)
  if (step > 1) next.breakdownStep = step
  else clearField(next, InsightQuerySpecSchema.field.breakdownStep)
  return next
}

/** Whether two queries differ in the step of their split, and in nothing else. */
export const onlyStepDiffers = (one: InsightQuerySpec, other: InsightQuerySpec) =>
  one.breakdownStep !== other.breakdownStep && equals(InsightQuerySpecSchema, withStep(one), withStep(other))

/** Whether a server from before there was the choice answered. It goes by step 1, whatever it is asked. */
export const ignoresStep = (spec: InsightQuerySpec | undefined, { breakdownStep }: FunnelResult) =>
  (spec?.breakdownStep ?? 0) > 1 && breakdownStep !== spec?.breakdownStep
