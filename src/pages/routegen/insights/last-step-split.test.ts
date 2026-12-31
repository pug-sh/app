import { create } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { chartHref } from '@/lib/insights-link'
import { asks, opened } from '@/test/insights-address'
import { lastStepTrend } from './last-step-split'

const WEEK = { from: new Date(2026, 2, 1), to: new Date(2026, 2, 8) }
const source = PropertySource.CUSTOM
const plan = { property: 'plan', source, operator: FilterOperator.EQUALS, value: 'pro' }
const paid = { kind: 'order_paid', filters: [{ property: 'amount', source, operator: FilterOperator.GT, value: '50' }] }

const funnel = (sameProperties: string[] = []) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    events: [{ event: { kind: 'added_to_cart' } }, { event: paid }],
    filterGroups: [{ filters: [plan], operator: LogicalOperator.AND }],
    filterGroupsOperator: LogicalOperator.AND,
    breakdowns: [{ property: 'payment_method' }],
    breakdownLimit: 25,
    breakdownStep: 2,
    conversionWindow: { seconds: 3_600n },
    includeStepTiming: true,
    includeBots: true,
    includeCookieless: true,
    sameProperties,
  })

// Nothing of a funnel is left in it, and everything that says whom the funnel counts.
it.each<[string, string[], InsightQuerySpec['events'][number]['aggregation'], string | undefined]>([
  ['people', [], AggregationType.UNIQUE_USERS, undefined],
  ['tries', ['order_id'], AggregationType.DISTINCT, 'order_id'],
])("asks for the last step's %s as the funnel counts them", (_, properties, aggregation, aggregationProperty) => {
  const trend = lastStepTrend(funnel(properties))
  const want = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: paid, aggregation, aggregationProperty }],
    filterGroups: [{ filters: [plan], operator: LogicalOperator.AND }],
    filterGroupsOperator: LogicalOperator.AND,
    breakdowns: [{ property: 'payment_method' }],
    breakdownLimit: 25,
    includeBots: true,
    includeCookieless: true,
  })
  expect(asks(trend)).toEqual(asks(want))

  const href = chartHref(trend, WEEK, Granularity.DAY)
  expect(asks(opened(href?.split('?')[1] ?? '').spec as InsightQuerySpec)).toEqual(asks(want))
})
