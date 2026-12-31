import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { vi } from 'vitest'
import {
  Exclusion,
  FindingSchema,
  type HypothesisSchema,
  type NearbyNoteSchema,
  type ReleaseSchema,
} from '@/api/genproto/shared/findings/v1/findings_pb'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { toProtoTimeRange } from '@/lib/timestamp'
import { civilToInstant, zonedCivil } from '@/lib/timezone'

// What a test's mock of '@/api/rpc' answers with.
export const findings = { explain: vi.fn() }

// An earlier week by its count, with why it is left out if it is.
type Week = number | { count: number; why: Exclusion; note?: string }

export interface FindingParts {
  from: Date
  to: Date
  count: number
  weeks: readonly Week[]
  granularity?: Granularity
  timeZone?: string
  kind?: string
  aggregation?: AggregationType
  // How many days apart the windows are.
  step?: number
  // How many days are between the nearest of them and the finding's own, as after a surge.
  gap?: number
  usual?: boolean
  // The lowest and the highest count that would be usual. An older server sends neither.
  range?: readonly [low: number, high: number]
  // Each property's values, with how many the window has and how many the weeks before had on average.
  dimensions?: Record<string, Record<string, readonly [count: number, baseline: number]>>
  // The value that moved least like the whole.
  lead?: readonly [property: string, value: string, count: number, baseline: number]
  more?: {
    filling?: boolean
    nearby?: MessageInitShape<typeof NearbyNoteSchema>[]
    hypotheses?: MessageInitShape<typeof HypothesisSchema>[]
    releases?: MessageInitShape<typeof ReleaseSchema>[]
  }
}

// A finding as the server sends one, from a few numbers. People are asked about unless aggregation says otherwise.
export const findingOf = ({
  from,
  to,
  count,
  weeks,
  granularity = Granularity.HOUR,
  timeZone = 'Asia/Kolkata',
  kind = 'page_view',
  aggregation = AggregationType.UNIQUE_USERS,
  step = 7,
  gap = 0,
  usual = false,
  range,
  dimensions = {},
  lead,
  more,
}: FindingParts) => {
  const counted = (n: number) =>
    aggregation === AggregationType.UNIQUE_USERS ? { userCount: BigInt(n) } : { eventCount: BigInt(n) }
  const valueOf = (value: string, n: number, before: number) => ({
    value,
    ...counted(n),
    baseline: before,
    change: n - before,
  })
  const earlier = (time: Date, week: number) => {
    const civil = zonedCivil(time, timeZone)
    return civilToInstant({ ...civil, day: civil.day - gap - step * week }, timeZone)
  }
  const kept = weeks.filter(week => typeof week === 'number')
  const baseline = kept.length === 0 ? 0 : kept.reduce((sum, n) => sum + n, 0) / kept.length
  return create(FindingSchema, {
    spec: { insightType: InsightType.TRENDS, events: [{ event: { kind }, aggregation }] },
    granularity,
    timeZone,
    timeRange: toProtoTimeRange({ from, to }),
    computeTime: timestampFromDate(to),
    baselineWindows: weeks.map((week, i) => ({
      timeRange: toProtoTimeRange({ from: earlier(from, i + 1), to: earlier(to, i + 1) }),
      ...(typeof week === 'number'
        ? counted(week)
        : { ...counted(week.count), exclusion: week.why, annotationId: week.note ?? '' }),
    })),
    observed: {
      ...counted(count),
      baseline,
      change: count - baseline,
      usual: kept.length > 0 && usual,
      ...(range && { usualLow: BigInt(range[0]), usualHigh: BigInt(range[1]) }),
      dimensions: Object.entries(dimensions).map(([property, values]) => ({
        property,
        values: Object.entries(values).map(([value, [n, before]]) => valueOf(value, n, before)),
      })),
      lead: lead && { property: lead[0], value: valueOf(lead[1], lead[2], lead[3]) },
    },
    ...more,
  })
}

export const leftOut = {
  byNote: (count: number, note = 'note-1'): Week => ({ count, why: Exclusion.NOTE, note }),
  unusual: (count: number): Week => ({ count, why: Exclusion.UNUSUAL }),
  noDataYet: { count: 0, why: Exclusion.NO_DATA_YET } satisfies Week,
}
