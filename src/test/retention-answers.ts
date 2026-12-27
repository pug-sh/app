import type { Message, MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
  AggregationType,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  type RetentionResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'

// The examples of retention-options.md in pug's docs: what each asks, and what the server answers.
type Answer = Exclude<MessageInitShape<typeof RetentionResultSchema>, Message>

const JAN_1 = '2026-01-01T00:00:00Z'
const JAN_2 = '2026-01-02T00:00:00Z'

const SIGN_UP = { event: { kind: 'sign_up' } }
const OPENED = { event: { kind: 'app_open' } }
const PAID = { event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
const people = (...counts: number[]) => counts.map(BigInt)

/** Two sign up on January 1, and one of them pays $10 that day and $4 the next. A third signs up on January 2. */
export const RETURN_ON_SPEND = {
  at: '2026-01-03T12:00:00Z',
  spec: {
    insightType: InsightType.RETENTION,
    events: [SIGN_UP, PAID],
    retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
    retentionSpend: { event: { kind: 'ad_spend' }, amountProperty: 'amount' },
  },
  answer: {
    overall: {
      personCount: 3n,
      spend: 30,
      values: [100 / 3, 70],
      matureSpends: [30, 20],
      maturePersonCounts: people(3, 2),
    },
    series: [
      {
        overall: {
          personCount: 3n,
          spend: 30,
          values: [100 / 3, 70],
          matureSpends: [30, 20],
          maturePersonCounts: people(3, 2),
        },
        cohorts: [
          { cohort: JAN_1, cohortSize: 2, spend: 20, values: [50, 70] },
          { cohort: JAN_2, cohortSize: 1, spend: 10, values: [0] },
        ],
      },
    ],
    currencyCodes: ['USD'],
    spendCurrencyCodes: ['USD'],
  } satisfies Answer,
}

const PAYING = {
  personCount: 3n,
  values: [10, 8],
  convertedPersonCounts: people(1, 2),
  maturePersonCounts: people(3, 2),
}

/** As in the first, but the second person pays $2 on January 2, and only those count who have paid by then. */
export const PER_PAYING_PERSON = {
  at: RETURN_ON_SPEND.at,
  spec: {
    insightType: InsightType.RETENTION,
    events: [SIGN_UP, PAID],
    retentionMeasure: RetentionMeasure.PER_CONVERTED_PERSON,
  },
  answer: {
    overall: PAYING,
    series: [
      {
        overall: PAYING,
        cohorts: [
          { cohort: JAN_1, cohortSize: 2, values: [10, 8], convertedPersonCounts: people(1, 2) },
          { cohort: JAN_2, cohortSize: 1, values: [0], convertedPersonCounts: people(0) },
        ],
      },
    ],
    currencyCodes: ['USD'],
  } satisfies Answer,
}

const LATER = { personCount: 4n, values: [75, 50, 50, 25], maturePersonCounts: people(4, 4, 4, 4) }

/** Four sign up on January 1. One opens the app on days 1 and 3, one on day 2, one later on day 0, and one never. */
export const ON_OR_AFTER = {
  at: '2026-01-05T12:00:00Z',
  spec: {
    insightType: InsightType.RETENTION,
    events: [SIGN_UP, OPENED],
    retentionMeasure: RetentionMeasure.CAME_BACK_ON_OR_AFTER,
  },
  answer: {
    overall: LATER,
    series: [{ overall: LATER, cohorts: [{ cohort: JAN_1, cohortSize: 4, values: LATER.values }] }],
  } satisfies Answer,
}

/** One opened the app in December, and again on January 1. Only the other counts, who first did on that day. */
export const FIRST_TIME_EVER = {
  at: '2026-01-03T12:00:00Z',
  spec: { insightType: InsightType.RETENTION, events: [OPENED], retentionJoin: RetentionJoin.FIRST_EVER },
  answer: {
    series: [
      {
        cohorts: [
          {
            cohort: JAN_1,
            cohortSize: 1,
            points: [
              { time: timestampFromDate(new Date(JAN_1)), value: 100 },
              { time: timestampFromDate(new Date(JAN_2)), value: 100 },
            ],
          },
        ],
      },
    ],
  } satisfies Answer,
}

const ROLLING = { personCount: 2n, values: [50, 50], maturePersonCounts: people(2, 2) }

/**
 * Two sign up on January 1. One, at 22:00, opens the app at 08:00 the next morning, which is still in their first 24
 * hours. The other, at 09:00, opens it at 10:00 the next day.
 */
export const ROLLING_DAYS = {
  at: '2026-01-04T12:00:00Z',
  spec: {
    insightType: InsightType.RETENTION,
    events: [SIGN_UP, OPENED],
    retentionMeasure: RetentionMeasure.CAME_BACK,
    retentionRollingDays: true,
  },
  answer: {
    overall: ROLLING,
    series: [{ overall: ROLLING, cohorts: [{ cohort: JAN_1, cohortSize: 2, values: ROLLING.values }] }],
  } satisfies Answer,
}

const RANGED = { personCount: 4n, values: [50, 0], maturePersonCounts: people(4, 4) }

/** The four of who came back then or later. The one who opens the app on days 1 and 3 counts once. */
export const DAY_RANGES = {
  at: '2026-01-09T12:00:00Z',
  spec: {
    insightType: InsightType.RETENTION,
    events: [SIGN_UP, OPENED],
    retentionMeasure: RetentionMeasure.CAME_BACK,
    retentionDayRanges: [
      { firstDay: 1, lastDay: 3 },
      { firstDay: 4, lastDay: 7 },
    ],
  },
  answer: {
    overall: RANGED,
    series: [{ overall: RANGED, cohorts: [{ cohort: JAN_1, cohortSize: 4, values: RANGED.values }] }],
  } satisfies Answer,
}

/** The first by campaign, with a fourth who came without one and paid $30 on January 1. */
export const RETURN_BY_CAMPAIGN = {
  at: RETURN_ON_SPEND.at,
  spec: {
    ...RETURN_ON_SPEND.spec,
    breakdowns: [{ property: '$utmCampaign' }],
    retentionSpend: { ...RETURN_ON_SPEND.spec.retentionSpend, breakdownProperties: ['campaign'] },
  },
  answer: {
    ...RETURN_ON_SPEND.answer,
    overall: { ...RETURN_ON_SPEND.answer.overall, personCount: 4n },
    series: [
      {
        breakdown: { $utmCampaign: 'spring' },
        overall: {
          personCount: 2n,
          spend: 20,
          values: [50, 70],
          matureSpends: [20, 20],
          maturePersonCounts: people(2, 2),
        },
        cohorts: [{ cohort: JAN_1, cohortSize: 2, spend: 20, values: [50, 70] }],
      },
      {
        breakdown: { $utmCampaign: 'summer' },
        overall: { personCount: 1n, spend: 10, values: [0], matureSpends: [10], maturePersonCounts: people(1) },
        cohorts: [{ cohort: JAN_2, cohortSize: 1, spend: 10, values: [0] }],
      },
      {
        breakdown: { $utmCampaign: '' },
        overall: { personCount: 1n },
        cohorts: [{ cohort: JAN_1, cohortSize: 1 }],
      },
    ],
  } satisfies Answer,
}
