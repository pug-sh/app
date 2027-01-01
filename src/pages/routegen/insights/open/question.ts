import { clone, create, fromBinary, toJson } from '@bufbuild/protobuf'
import { isReflectList, isReflectMessage, type ReflectMessage, reflect } from '@bufbuild/protobuf/reflect'
import { base64Decode } from '@bufbuild/protobuf/wire'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { EventFilterSchema, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  EventQuerySchema,
  FilterGroupSchema,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  RetentionMeasure,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { clampGranularity } from '@/lib/granularity'
import { insightsSearchFromSpec, takesEither } from '@/lib/insights-link'
import { limitViolation } from '@/lib/query-limits'
import { toProtoTimeRange } from '@/lib/timestamp'
import { SERVER_BREAKDOWN_LIMIT } from '../../dashboards/constants'
import { buildInsightSpec } from '../../dashboards/query'
import { shortestBars } from '../bars'
import { ADDED_UP, PROPERTY_AGGREGATIONS } from '../constants'
import { rowsFor } from '../event-rows'
import { nestBlockedReason } from '../nested-totals'
import { pickedEvent } from '../user-flow'
import { weekdayHourBlockedReason } from '../weekday-hour-view'

// An assistant links its numbers to /insights/open, with the question they answer behind the #. Pug's server packs it
// (internal/app/server/rpc/shared/insights): four bytes of checksum, then a QueryRequest in its binary form. The server
// can be newer than this page, and a person can cut the link short. So a chart opens only where Insights, at the address
// worked out for it here, asks the very same question.

export type Refusal = 'damaged' | 'newer' | 'either_or' | 'not_drawn'

type OpenedLink = { search: string; refusal?: undefined } | { search?: undefined; refusal: Refusal }

const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP, HOW_OFTEN, WEEKDAY_HOUR } = InsightType
const { TOTAL } = AggregationType

const SUM_BYTES = 4

// FNV-1a, of 32 bits. It stands in front, so that no link ends in _. Many apps leave that out of a link in a text.
const checkSum = (bytes: Uint8Array) => bytes.reduce((sum, byte) => Math.imul(sum ^ byte, 0x01000193) >>> 0, 0x811c9dc5)

// Undefined where something of the link is missing or wrong.
const readQuestion = (hash: string) => {
  try {
    const packed = base64Decode(new URLSearchParams(hash.slice(1)).get('q') ?? '')
    const sum = new DataView(packed.buffer, packed.byteOffset).getUint32(0)
    const question = packed.subarray(SUM_BYTES)
    return sum === checkSum(question) ? fromBinary(QueryRequestSchema, question) : undefined
  } catch {
    return undefined
  }
}

// Whether this build knows every field and value of a message. It would leave any other out without a word.
const isKnown = (message: ReflectMessage): boolean =>
  !message.message.$unknown?.length &&
  message.fields.every(field => {
    if (!message.isSet(field)) return true
    const value = message.get(field)
    const items = isReflectList(value) ? [...value] : [value]
    return items.every(item =>
      isReflectMessage(item) ? isKnown(item) : !field.enum || Object.hasOwn(field.enum.value, item as number),
    )
  })

// The server reads no size of a bar for these, nor for a funnel that isn't drawn over time.
const WITHOUT_BARS: ReadonlySet<InsightType> = new Set([USER_FLOW, TOP_K, MAP, HOW_OFTEN, WEEKDAY_HOUR])
const hasBars = ({ insightType, includePoints }: InsightQuerySpec) =>
  insightType === FUNNEL ? includePoints : !WITHOUT_BARS.has(insightType)

// A funnel counts people at each step, and so does a retention, but for the second event of one that adds up.
const isMeasured = ({ insightType, retentionMeasure }: InsightQuerySpec, row: number) =>
  insightType === RETENTION ? ADDED_UP.has(retentionMeasure) && row === 1 : insightType !== FUNNEL

// Filters that every event has to match are the chart's, whichever part of the question has them. In a flow with an
// event of its own, the chart's are about that one.
const joinFilters = (spec: InsightQuerySpec) => {
  const filters = spec.filterGroups.flatMap(group => group.filters)
  const counted = spec.topK ?? spec.map ?? spec.userFlow
  const { kind, filters: ofScope = [] } = counted?.scope ?? {}
  if (counted && !kind && (ofScope.length === 0 || !pickedEvent(spec.userFlow))) {
    filters.push(...ofScope)
    counted.scope = undefined
  }
  const operator = LogicalOperator.AND
  spec.filterGroups = filters.length > 0 ? [create(FilterGroupSchema, { operator, filters })] : []
  spec.filterGroupsOperator = operator
}

// The question with everything written out that the server takes where it says nothing, and without what the server
// ignores. The numbers are those of insights.proto.
const spelledOut = (request: QueryRequest) => {
  const asked = clone(QueryRequestSchema, request)
  // An address has milliseconds.
  for (const time of [asked.timeRange?.from, asked.timeRange?.to]) if (time) time.nanos -= time.nanos % 1_000_000
  const { spec } = asked
  if (!spec) return asked
  if (!hasBars(spec)) asked.granularity = Granularity.UNSPECIFIED
  // Over time, no times between the steps are drawn, so Insights doesn't ask for them.
  if (spec.includePoints) spec.includeStepTiming = false

  joinFilters(spec)
  for (const [row, event] of spec.events.entries()) {
    if (!isMeasured(spec, row)) Object.assign(event, { aggregation: TOTAL, percentile: 0 })
    event.aggregation ||= TOTAL
    if (!PROPERTY_AGGREGATIONS.has(event.aggregation)) event.aggregationProperty = ''
    if (spec.insightType !== TRENDS || event.event?.kind) event.combineKinds = false
  }
  if (spec.breakdowns.length > 0) spec.breakdownLimit ||= SERVER_BREAKDOWN_LIMIT
  spec.retentionMeasure ||= RetentionMeasure.CAME_BACK

  const { session, topK, map, userFlow } = spec
  if (session) {
    session.scope ??= create(EventFilterSchema)
    spec.includeCookieless = true
  }
  if (topK) topK.limit ||= 10
  for (const ranked of [topK, map]) {
    if (!ranked) continue
    ranked.metric ||= TOTAL
    if (!PROPERTY_AGGREGATIONS.has(ranked.metric)) ranked.metricProperty = ''
  }
  if (userFlow) {
    const isOfPeople = pickedEvent(userFlow) !== undefined
    if (!isOfPeople) userFlow.groupBy ||= UserFlowQuery_GroupBy.SESSION
    userFlow.nodeKind ||= UserFlowQuery_NodeKind.EVENT_KIND
    userFlow.maxHops ||= isOfPeople ? 4 : 5
    userFlow.maxNodes ||= isOfPeople ? 7 : 20
    userFlow.maxLinks ||= 250
  }
  return asked
}

// One text for all that ask the same. A field left out, a zero and a no are one to the server.
const inFull = (request: QueryRequest) =>
  JSON.stringify(toJson(QueryRequestSchema, spelledOut(request)), (_key, value) => value || undefined)

// What Insights asks at an address, by the steps its page takes.
const askedAt = (search: string) => {
  const {
    eventFilters,
    insightType = TRENDS,
    timeRange,
    granularity = Granularity.DAY,
    ...state
  } = readFilterQueryParams(`?${search}`)
  if (!timeRange) return undefined
  const entries = rowsFor(insightType, eventFilters)
  // With something that they don't go with, the hours of a week are drawn as a line there.
  if (insightType === WEEKDAY_HOUR && weekdayHourBlockedReason({ ...state, events: entries })) return undefined
  const spec = buildInsightSpec({
    ...state,
    insightType,
    entries,
    includeBots: readIncludeBotsParam(`?${search}`),
    savedGroups: undefined,
  })
  spec.nestBreakdowns = state.nestBreakdowns && !nestBlockedReason(spec)
  joinFilters(spec)
  // Its page writes its filters as one group, and asks nothing where they are more than a group takes.
  if (limitViolation(InsightQuerySpecSchema, spec)) return undefined
  return create(QueryRequestSchema, {
    spec,
    timeRange: toProtoTimeRange(timeRange),
    granularity: clampGranularity(shortestBars(insightType, granularity), timeRange),
  })
}

/** Where Insights draws the chart that a link asks for, or why it can't. */
export const openLink = (hash: string): OpenedLink => {
  const question = readQuestion(hash)
  if (!question) return { refusal: 'damaged' }
  if (!isKnown(reflect(QueryRequestSchema, question))) return { refusal: 'newer' }
  const { spec, timeRange, granularity } = question
  if (!spec || !timeRange?.from || !timeRange.to) return { refusal: 'damaged' }
  if (takesEither(spec)) return { refusal: 'either_or' }
  // A trend that names no event counts them all, with a line for each kind.
  if (spec.insightType === TRENDS && !spec.session && spec.events.length === 0) {
    spec.events.push(create(EventQuerySchema, { event: {} }))
  }

  const range = { from: timestampDate(timeRange.from), to: timestampDate(timeRange.to) }
  const search = insightsSearchFromSpec(spec, range, granularity, { exactStart: true })
  const asked = askedAt(search)
  return asked && inFull(asked) === inFull(question) ? { search } : { refusal: 'not_drawn' }
}
