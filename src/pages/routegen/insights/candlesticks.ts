import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { isGranularityAllowed } from '@/lib/granularity'
import { floorToZoneBucket } from '@/lib/timezone'
import { isWholeBucket } from './analysis'
import type { ChartPoint } from './charts/types'

export const CANDLE_SOURCE_GRANULARITY = {
  [Granularity.HOUR]: Granularity.MINUTE,
  [Granularity.DAY]: Granularity.HOUR,
  [Granularity.WEEK]: Granularity.DAY,
  [Granularity.MONTH]: Granularity.DAY,
} as const

export type CandleGranularity = keyof typeof CANDLE_SOURCE_GRANULARITY

export const candleGranularityFor = (picked: CandleGranularity, range: TimeRange | undefined): CandleGranularity => {
  if (isGranularityAllowed(CANDLE_SOURCE_GRANULARITY[picked], range)) return picked
  if (isGranularityAllowed(Granularity.HOUR, range)) return Granularity.DAY
  return Granularity.WEEK
}

export type Candle = {
  date: Date
  firstAt: Date
  lastAt: Date
  open: number
  high: number
  low: number
  close: number
}

// Use the project's calendar and only buckets that finished within the answer.
// The Trends grid already distinguishes real zeros from buckets with no measured value.
export const buildCandles = (
  points: readonly ChartPoint[],
  granularity: CandleGranularity,
  timeZone: string,
  coveredRange?: TimeRange,
) => {
  const source = CANDLE_SOURCE_GRANULARITY[granularity]
  const candles: Candle[] = []
  for (const {
    date: at,
    values: [value],
  } of points) {
    if (!Number.isFinite(value) || !isWholeBucket(at, source, timeZone, coveredRange)) continue
    const current = candles.at(-1)
    const date = floorToZoneBucket(at, granularity, timeZone)
    if (current?.date.getTime() === date.getTime()) {
      current.high = Math.max(current.high, value)
      current.low = Math.min(current.low, value)
      current.close = value
      current.lastAt = at
    } else {
      candles.push({ date, firstAt: at, lastAt: at, open: value, high: value, low: value, close: value })
    }
  }
  return candles
}
