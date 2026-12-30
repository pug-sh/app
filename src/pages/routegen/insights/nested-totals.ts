import { t } from '@lingui/core/macro'
import {
  AggregationType,
  type InsightQuerySpec,
  InsightType,
  type NestedTotal,
  SessionMetric,
  type TrendsResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { othersLabel } from './helpers'
import { topKValueLabel } from './top-k'

// A trend split by one breakdown within the other: everything, its parts by the first, and theirs by the next. The
// server answers with one flat row for each.

export type NestedPart = {
  // Its breakdown's property and value, which find it again in a later answer.
  property: string
  value: string
  name: string
  total: number
  isOthers: boolean
  // Its place among the parts of each level, from the first breakdown's down to its own.
  at: readonly number[]
  // The place of the first breakdown's last part with a share. Their ring ends there, beside the first of them.
  ringEnd: number
  // The largest first.
  parts: NestedPart[]
}

const pathKey = (values: readonly string[]) => JSON.stringify(values)

/** The answer's rows as a tree, or undefined where nothing was counted. */
export const nestedParts = (rows: readonly NestedTotal[], breakdowns: readonly string[]) => {
  const byPath = new Map<string, NestedPart>()
  const firsts = rows.filter(({ breakdownValues }) => breakdownValues.length === 1)
  const ringEnd = firsts.findLastIndex(({ total }) => total > 0)
  for (const { breakdownValues, total, isOthers } of rows) {
    const value = breakdownValues.at(-1) ?? ''
    const parent = byPath.get(pathKey(breakdownValues.slice(0, -1)))
    const property = breakdowns[breakdownValues.length - 1] ?? ''
    const name = isOthers ? othersLabel() : topKValueLabel(property, value)
    const at = parent ? [...parent.at, parent.parts.length] : []
    const part: NestedPart = { property, value, name, total, isOthers, at, ringEnd, parts: [] }
    parent?.parts.push(part)
    byPath.set(pathKey(breakdownValues), part)
  }
  return byPath.get(pathKey([]))
}

/** Whether a part says more one level down. One value alone doesn't where it is "(not set)". */
export const isSplit = ({ parts }: NestedPart): boolean => {
  const [first] = parts
  return parts.length > 1 || (parts.length === 1 && (first.value !== '' || isSplit(first)))
}

/** What is kept of a part that somebody opened. Its value alone could be another breakdown's too, as "(not set)" is. */
export type OpenedPart = Pick<NestedPart, 'property' | 'value'>

/** The part that somebody opened, after all it lies in. As far down as this answer still has it. */
export const openedTrail = (whole: NestedPart, opened: readonly OpenedPart[]) => {
  const trail = [whole]
  for (const { property, value } of opened) {
    // The rest can have the same value. It comes last, and has no parts to open.
    const next = trail[trail.length - 1].parts.find(part => part.property === property && part.value === value)
    if (!next || !isSplit(next)) break
    trail.push(next)
  }
  return trail
}

/** Why a part's own parts can't be drawn as shares of it, or null where they can. */
export const sharesBlockedReason = ({ total, parts }: NestedPart) => {
  if (parts.some(part => part.total < 0)) return t`Sunburst charts require non-negative values`
  return total > 0 ? null : t`No positive values to draw in this period`
}

const { UNSPECIFIED, TOTAL, SUM } = AggregationType
const ADDS_UP: ReadonlySet<unknown> = new Set([UNSPECIFIED, TOTAL, SUM])

const needsBreakdowns = () => t`Needs one event and two or more breakdowns`

/** Why a trend can't be drawn as a sunburst, or null where it can. */
export const sunburstBlockedReason = ({
  events,
  session,
  breakdowns,
  formulas,
}: {
  events: readonly { aggregation?: AggregationType; perKind?: boolean }[]
  session?: { metric: SessionMetric }
  breakdowns: readonly unknown[]
  formulas: readonly unknown[]
}) => {
  if (formulas.length > 0) return t`Doesn't go with a formula`
  if (session) {
    // Lengths and rates don't add up.
    const isCount = session.metric === SessionMetric.SESSIONS
    return isCount && breakdowns.length > 1 ? null : t`Needs the number of sessions and two or more breakdowns`
  }
  // A line for each kind of event is no one total.
  if (events.length !== 1 || events[0].perKind || breakdowns.length < 2) return needsBreakdowns()
  return events.every(({ aggregation = TOTAL }) => ADDS_UP.has(aggregation)) ? null : t`Needs total events or a sum`
}

/** The same of a saved query, whose event can be every kind at once. */
export const nestBlockedReason = (spec: InsightQuerySpec) => {
  if (spec.insightType !== InsightType.TRENDS) return needsBreakdowns()
  const isOneEvent = spec.events.every(({ event, combineKinds }) => event?.kind || combineKinds)
  return isOneEvent ? sunburstBlockedReason(spec) : needsBreakdowns()
}

/** Whether an answer has lines in place of the nested totals it was asked for, as an older server sends. */
export const lacksNesting = (spec: InsightQuerySpec | undefined, { series }: TrendsResult) =>
  !!spec?.nestBreakdowns && series.length > 0
