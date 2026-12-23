import { create } from '@bufbuild/protobuf'
import { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  BreakdownSchema,
  EventQuerySchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  QueryRequestSchema,
  TopKQuery_Dimension,
  TopKQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { INCLUDE_COOKIELESS } from './cookieless'

// A KPI over a series that isn't a count is an average across buckets, never a sum (SERIES_COLLAPSE):
// a daily regular is one user, not thirty. So the title names the bucket, and moves with the
// granularity chip: an average over hours is not an average over days.
//
// Total over Granularity, like GRANULARITY_MAX_RANGE_MS and unlike GRANULARITY_MAX_RANGE_LABEL.
// That one's Partial is fine because a miss degrades to a generic message, whereas a miss here would
// assert a specific and false one.
const GRANULARITY_ADVERB = {
  // Never reached: resolveTileGranularity hands down a concrete value or undefined, and the
  // undefined case resolves to DAY below.
  [Granularity.UNSPECIFIED]: 'daily',
  [Granularity.MINUTE]: 'per-minute',
  [Granularity.HOUR]: 'hourly',
  [Granularity.DAY]: 'daily',
  [Granularity.WEEK]: 'weekly',
  [Granularity.MONTH]: 'monthly',
} as const satisfies Record<Granularity, string>

// `granularity` arrives already resolved (resolveTileGranularity, in index.page.tsx), and is
// undefined only when the user has picked neither a range nor a granularity. The tiles then fall
// back to getInitialGranularity, which answers DAY for a query carrying no granularity of its own
// (these carry none), so DAY is the honest default here too.
export const perBucketAdverb = (granularity: Granularity | undefined) =>
  GRANULARITY_ADVERB[granularity ?? Granularity.DAY]

const BREAKDOWN_LIMIT = 50

export const buildTrendsQuery = (kind: string, aggregation: AggregationType) =>
  create(QueryRequestSchema, {
    spec: create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [
        create(EventQuerySchema, {
          event: create(EventFilterSchema, { kind }),
          aggregation,
        }),
      ],
      ...INCLUDE_COOKIELESS,
    }),
  })

export const buildTopEventsQuery = () =>
  create(QueryRequestSchema, {
    spec: create(InsightQuerySpecSchema, {
      insightType: InsightType.TOP_K,
      topK: create(TopKQuerySchema, {
        dimension: TopKQuery_Dimension.EVENT_KIND,
        metric: AggregationType.TOTAL,
        limit: 10,
      }),
      ...INCLUDE_COOKIELESS,
    }),
  })

export const buildBreakdownQuery = (kind: string, breakdownProperty: string) =>
  create(QueryRequestSchema, {
    spec: create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      events: [
        create(EventQuerySchema, {
          event: create(EventFilterSchema, { kind }),
          // These tiles ask what platform users are on and where they came from: questions about
          // people, so count people rather than occurrences, which would weight by activity and let
          // one busy user outweigh a hundred quiet ones. Per bucket, necessarily: a range-wide
          // unique count isn't recoverable from a trends series (SERIES_COLLAPSE), so the summary
          // reads as an average per bucket.
          aggregation: AggregationType.UNIQUE_USERS,
        }),
      ],
      breakdowns: [create(BreakdownSchema, { property: breakdownProperty })],
      breakdownLimit: BREAKDOWN_LIMIT,
      ...INCLUDE_COOKIELESS,
    }),
  })

// No INCLUDE_COOKIELESS: a rotating id reads as a drop-off at every midnight.
export const buildFunnelQuery = (steps: readonly string[]) =>
  create(QueryRequestSchema, {
    spec: create(InsightQuerySpecSchema, {
      insightType: InsightType.FUNNEL,
      events: steps.map(kind => create(EventQuerySchema, { event: create(EventFilterSchema, { kind }) })),
    }),
  })
