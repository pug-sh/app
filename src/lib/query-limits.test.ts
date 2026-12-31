import { create, type DescMessage, type MessageInitShape } from '@bufbuild/protobuf'
import { pathToString } from '@bufbuild/protobuf/reflect'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  GetActivityFeedRequestSchema,
  GetEventExplorerRequestSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import {
  AggregationType,
  EventQuerySchema,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListRequestSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { validator } from '@/network/validator'
import {
  FLOW_MAX_HOPS,
  FUNNEL_MAX_STEPS,
  formatLimit,
  limitViolation,
  maxItems,
  PERCENTILE_RANGE,
  QUERY_LIMITS,
  splitsByLastStep,
} from './query-limits'

const filters = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ property: `p${i}`, operator: FilterOperator.EQUALS, value: 'v' }))
const events = (n: number) => Array.from({ length: n }, (_, i) => ({ event: { kind: `k${i}` } }))
const kinds = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: `k${i}` }))
const values = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`)
// Each one code point and two UTF-16 units, so a length counted in units reads double.
const emoji = (n: number) => String.fromCodePoint(0x1f600).repeat(n)
const trends = { insightType: InsightType.TRENDS, events: events(1) }

// What the rules engine refuses, as `path rule`.
const refused = <Desc extends DescMessage>(schema: Desc, init: MessageInitShape<Desc>) => {
  const result = validator.validate(schema, create(schema, init))
  if (result.kind === 'error') throw result.error
  if (result.kind === 'valid') return []
  return result.violations.map(v => `${pathToString(v.field)} ${v.ruleId}`.trim())
}

const cases = [
  {
    name: 'events',
    limit: QUERY_LIMITS.events,
    rule: 'events repeated.max_items',
    refusals: (n: number) => refused(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events: events(n) }),
  },
  {
    name: 'funnel steps',
    limit: FUNNEL_MAX_STEPS,
    rule: 'insight_query_spec.funnel_max_steps',
    refusals: (n: number) => refused(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL, events: events(n) }),
  },
  {
    name: 'the moves of a user flow',
    limit: FLOW_MAX_HOPS,
    rule: 'insight_query_spec.user_flow_max_hops_range',
    refusals: (maxHops: number) =>
      refused(InsightQuerySpecSchema, {
        insightType: InsightType.USER_FLOW,
        userFlow: { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND, groupBy: UserFlowQuery_GroupBy.SESSION, maxHops },
      }),
  },
  {
    name: 'filter groups',
    limit: QUERY_LIMITS.filterGroups,
    rule: 'filter_groups repeated.max_items',
    refusals: (n: number) =>
      refused(InsightQuerySpecSchema, {
        ...trends,
        filterGroups: Array.from({ length: n }, () => ({ filters: filters(1) })),
      }),
  },
  {
    name: 'filters in a group',
    limit: QUERY_LIMITS.groupFilters,
    rule: 'filter_groups[0].filters repeated.max_items',
    refusals: (n: number) => refused(InsightQuerySpecSchema, { ...trends, filterGroups: [{ filters: filters(n) }] }),
  },
  {
    name: 'filters on an event',
    limit: QUERY_LIMITS.eventFilters,
    rule: 'events[0].event.filters repeated.max_items',
    refusals: (n: number) =>
      refused(InsightQuerySpecSchema, {
        insightType: InsightType.TRENDS,
        events: [{ event: { kind: 'k', filters: filters(n) } }],
      }),
  },
  {
    name: 'values',
    limit: QUERY_LIMITS.values,
    rule: 'values repeated.max_items',
    refusals: (n: number) =>
      refused(PropertyFilterSchema, { property: 'p', operator: FilterOperator.IN, values: values(n) }),
  },
  {
    name: 'a value, in characters',
    limit: QUERY_LIMITS.valueLength,
    rule: 'value string.max_len',
    refusals: (n: number) =>
      refused(PropertyFilterSchema, { property: 'p', operator: FilterOperator.EQUALS, value: emoji(n) }),
  },
  {
    name: 'each value of a list, in characters',
    limit: QUERY_LIMITS.valueLength,
    rule: 'values[0] string.max_len',
    refusals: (n: number) =>
      refused(PropertyFilterSchema, { property: 'p', operator: FilterOperator.IN, values: [emoji(n)] }),
  },
  {
    name: 'a property name',
    limit: QUERY_LIMITS.propertyLength,
    rule: 'property string.max_len',
    refusals: (n: number) =>
      refused(PropertyFilterSchema, { property: 'p'.repeat(n), operator: FilterOperator.EQUALS, value: 'v' }),
  },
  {
    name: 'profile filters',
    limit: QUERY_LIMITS.profileFilters,
    rule: 'filter_groups[0].filters repeated.max_items',
    refusals: (n: number) => refused(ListRequestSchema, { filterGroups: [{ filters: filters(n) }] }),
  },
  {
    name: 'event explorer filters',
    limit: QUERY_LIMITS.explorerFilters,
    rule: 'property_filters repeated.max_items',
    refusals: (n: number) => refused(GetEventExplorerRequestSchema, { propertyFilters: filters(n) }),
  },
  {
    name: 'event explorer events',
    limit: QUERY_LIMITS.explorerEvents,
    rule: 'events repeated.max_items',
    refusals: (n: number) => refused(GetEventExplorerRequestSchema, { events: kinds(n) }),
  },
  {
    name: 'activity feed filters',
    limit: QUERY_LIMITS.feedFilters,
    rule: 'property_filters repeated.max_items',
    refusals: (n: number) => refused(GetActivityFeedRequestSchema, { propertyFilters: filters(n) }),
  },
  {
    name: 'activity feed events',
    limit: QUERY_LIMITS.feedEvents,
    rule: 'events repeated.max_items',
    refusals: (n: number) => refused(GetActivityFeedRequestSchema, { events: kinds(n) }),
  },
  {
    name: 'day ranges',
    limit: QUERY_LIMITS.dayRanges,
    rule: 'retention_day_ranges repeated.max_items',
    refusals: (n: number) =>
      refused(InsightQuerySpecSchema, {
        insightType: InsightType.RETENTION,
        retentionDayRanges: Array.from({ length: n }, (_, lastDay) => ({ lastDay })),
      }),
  },
  {
    name: 'the last day of a range',
    limit: QUERY_LIMITS.lastDay,
    rule: 'retention_day_ranges[0].last_day int32.lte',
    refusals: (lastDay: number) =>
      refused(InsightQuerySpecSchema, { insightType: InsightType.RETENTION, retentionDayRanges: [{ lastDay }] }),
  },
]

it('reads a limit for every field the app stops on', () => {
  for (const [name, limit] of Object.entries(QUERY_LIMITS)) {
    expect(Number.isInteger(limit) && (limit ?? 0) > 0, name).toBe(true)
  }
})

it.each(cases)('stops at the limit the rules engine holds $name to', ({ limit, rule, refusals }) => {
  if (limit === undefined) throw new Error('no limit read')
  expect(refusals(limit)).not.toContain(rule)
  expect(refusals(limit + 1)).toContain(rule)
})

// No number is over this one: it is the funnel's last step, however many there are.
it.each([
  ['the last step', { breakdownStep: 3 }, true],
  ['the one before it', { breakdownStep: 2 }, false],
  ['step 1, which it need not name', {}, false],
])('knows a funnel that the rules engine refuses, split by %s', (_, step, isLast) => {
  const funnel = { insightType: InsightType.FUNNEL, events: events(3), breakdowns: [{ property: 'plan' }], ...step }
  const spec = create(InsightQuerySpecSchema, funnel)
  expect(refused(InsightQuerySpecSchema, funnel)).toEqual(
    isLast ? ['insight_query_spec.breakdown_step_before_last'] : [],
  )
  expect(splitsByLastStep(spec)).toBe(isLast)
  expect(limitViolation(InsightQuerySpecSchema, spec)).toBe(
    isLast ? 'Nothing comes after the last step to compare' : undefined,
  )
})

it('takes the percentiles that the rules engine takes', () => {
  const { min, max } = PERCENTILE_RANGE
  const refusals = (percentile: number) =>
    refused(EventQuerySchema, { aggregation: AggregationType.PERCENTILE, aggregationProperty: 'amount', percentile })
  for (const percentile of [min, 50, max]) expect(refusals(percentile)).toEqual([])
  for (const percentile of [min - 0.01, max + 0.01]) expect(refusals(percentile)).not.toEqual([])
})

it('reads no limit where the proto sets none', () => {
  expect(maxItems(GetFilterSchemaResponseSchema.field.customPropertyKeys)).toBeUndefined()
})

it('writes a limit the way the page writes numbers', () => {
  expect(formatLimit(1000)).toBe('1,000')
})

describe('a broken limit, in words', () => {
  const spec = (init: MessageInitShape<typeof InsightQuerySpecSchema>) =>
    limitViolation(InsightQuerySpecSchema, create(InsightQuerySpecSchema, init))
  const filter = (init: MessageInitShape<typeof PropertyFilterSchema>) =>
    limitViolation(PropertyFilterSchema, create(PropertyFilterSchema, init))

  it.each([
    [
      'too many events',
      () => spec({ insightType: InsightType.TRENDS, events: events(51) }),
      'A chart can have at most 50 events',
    ],
    [
      'a long funnel',
      () => spec({ insightType: InsightType.FUNNEL, events: events(21) }),
      'A funnel can have at most 20 steps',
    ],
    [
      'too many filter groups',
      () => spec({ ...trends, filterGroups: Array.from({ length: 51 }, () => ({ filters: filters(1) })) }),
      'A chart can have at most 50 filter groups',
    ],
    [
      "a chart's one group of filters",
      () => spec({ ...trends, filterGroups: [{ filters: filters(51) }] }),
      'A chart can have at most 50 filters',
    ],
    [
      'a crowded group among others',
      () => spec({ ...trends, filterGroups: [{ filters: filters(1) }, { filters: filters(51) }] }),
      'A filter group can have at most 50 filters',
    ],
    [
      'a crowded event',
      () => spec({ insightType: InsightType.TRENDS, events: [{ event: { kind: 'k', filters: filters(51) } }] }),
      'An event can have at most 50 filters',
    ],
    [
      'too many values',
      () => filter({ property: 'p', operator: FilterOperator.IN, values: values(1001) }),
      'A filter can have at most 1,000 values',
    ],
    [
      'a long value',
      () => filter({ property: 'p', operator: FilterOperator.EQUALS, value: emoji(1025) }),
      'A value can be at most 1,024 characters',
    ],
    [
      'a long value in a list',
      () => filter({ property: 'p', operator: FilterOperator.IN, values: ['v', emoji(1025)] }),
      'A value can be at most 1,024 characters',
    ],
    [
      'a long property name',
      () => filter({ property: 'p'.repeat(1025), operator: FilterOperator.EQUALS, value: 'v' }),
      'A property name can be at most 1,024 characters',
    ],
    [
      'a long breakdown property',
      () => spec({ ...trends, breakdowns: [{ property: 'p'.repeat(1025) }] }),
      'A property name can be at most 1,024 characters',
    ],
    [
      'a long aggregation property',
      () =>
        spec({
          insightType: InsightType.TRENDS,
          events: [{ event: { kind: 'k' }, aggregation: AggregationType.SUM, aggregationProperty: 'p'.repeat(1025) }],
        }),
      'A property name can be at most 1,024 characters',
    ],
    [
      "a long name for the amount of an ad's spend",
      () => spec({ insightType: InsightType.RETENTION, retentionSpend: { amountProperty: 'p'.repeat(1025) } }),
      'A property name can be at most 1,024 characters',
    ],
    [
      "a long name for what of an ad's spend stands for a breakdown",
      () => spec({ insightType: InsightType.RETENTION, retentionSpend: { breakdownProperties: ['p'.repeat(1025)] } }),
      'A property name can be at most 1,024 characters',
    ],
    [
      'a long event name',
      () => spec({ insightType: InsightType.TRENDS, events: [{ event: { kind: 'k'.repeat(256) } }] }),
      'An event name can be at most 255 characters',
    ],
    [
      'too many breakdowns',
      () => spec({ ...trends, breakdowns: Array.from({ length: 6 }, (_, i) => ({ property: `p${i}` })) }),
      'A chart can have at most 5 breakdowns',
    ],
  ])('names %s', (_, violation, sentence) => {
    expect(violation()).toBe(sentence)
  })

  it("reads a query's spec as a chart", () => {
    const request = create(QueryRequestSchema, { spec: { ...trends, filterGroups: [{ filters: filters(51) }] } })
    expect(limitViolation(QueryRequestSchema, request)).toBe('A chart can have at most 50 filters')
  })

  it('leaves a rule that is not a limit to the server', () => {
    expect(filter({ property: 'p', operator: FilterOperator.GT, value: 'abc' })).toBeUndefined()
  })

  it('says nothing of a message at every limit', () => {
    const groups = Array.from({ length: 50 }, () => ({ filters: filters(50) }))
    const breakdowns = Array.from({ length: 5 }, () => ({ property: 'p'.repeat(1024) }))
    const crowded = Array.from({ length: 50 }, () => ({ event: { kind: 'k'.repeat(255), filters: filters(50) } }))
    expect(spec({ insightType: InsightType.TRENDS, events: crowded, filterGroups: groups, breakdowns })).toBeUndefined()
    expect(spec({ insightType: InsightType.FUNNEL, events: events(20) })).toBeUndefined()
    expect(
      filter({ property: 'p', operator: FilterOperator.IN, values: [...values(999), emoji(1024)] }),
    ).toBeUndefined()
  })
})
