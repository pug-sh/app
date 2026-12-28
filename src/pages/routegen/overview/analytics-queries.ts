import { create } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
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
import { i18n } from '@/lib/language'
import { INCLUDE_COOKIELESS } from './cookieless'

// A KPI over a series that isn't a count is an average across buckets, never a sum (SERIES_COLLAPSE):
// a daily regular is one user, not thirty. So the title names the bucket, and moves with the
// granularity chip: an average over hours is not an average over days.
//
// Total over Granularity, like GRANULARITY_MAX_RANGE_MS and unlike GRANULARITY_MAX_RANGE_LABEL.
// That one's Partial is fine because a miss degrades to a generic message, whereas a miss here would
// assert a specific and false one.
const ACTIVE_USERS_TITLES = {
  // Never reached: resolveTileGranularity hands down a concrete value or undefined, and the
  // undefined case resolves to DAY below.
  [Granularity.UNSPECIFIED]: msg`Avg daily active users`,
  [Granularity.MINUTE]: msg`Avg per-minute active users`,
  [Granularity.HOUR]: msg`Avg hourly active users`,
  [Granularity.DAY]: msg`Avg daily active users`,
  [Granularity.WEEK]: msg`Avg weekly active users`,
  [Granularity.MONTH]: msg`Avg monthly active users`,
} as const satisfies Record<Granularity, MessageDescriptor>

const EVENTS_PER_USER_TITLES = {
  [Granularity.UNSPECIFIED]: msg`Avg daily events per user`,
  [Granularity.MINUTE]: msg`Avg per-minute events per user`,
  [Granularity.HOUR]: msg`Avg hourly events per user`,
  [Granularity.DAY]: msg`Avg daily events per user`,
  [Granularity.WEEK]: msg`Avg weekly events per user`,
  [Granularity.MONTH]: msg`Avg monthly events per user`,
} as const satisfies Record<Granularity, MessageDescriptor>

// `granularity` arrives already resolved (resolveTileGranularity, in index.page.tsx), and is
// undefined only when the user has picked neither a range nor a granularity. The tiles then fall
// back to getInitialGranularity, which answers DAY for a query carrying no granularity of its own
// (these carry none), so DAY is the honest default here too.
export const activeUsersTitle = (granularity: Granularity = Granularity.DAY) => i18n._(ACTIVE_USERS_TITLES[granularity])

export const eventsPerUserTitle = (granularity: Granularity = Granularity.DAY) =>
  i18n._(EVENTS_PER_USER_TITLES[granularity])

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
