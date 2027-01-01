import { type Duration, durationMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { plural } from '@lingui/core/macro'
import { max, median, min, sum } from 'd3-array'
import { type FunnelResult, Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { defaultRange, last3MonthsRange, runsToNow } from '@/lib/date-presets'
import type { SeriesColor } from '@/lib/event-colors'
import type { NameOf } from '@/lib/saved-events'
import { floorToZoneBucket, nextZoneBucket } from '@/lib/timezone'
import type { ChartBand } from './charts/common'
import { funnelParts, laterStep } from './funnel-series'
import { bucketStarts, stepName } from './helpers'
import { likelyRange } from './likely-range'
import { periodsDiffer, type RealOrChance } from './real-or-chance'
import type { Counted, OpenEnd } from './still-counting'
import { trendNeeds, trendThrough } from './trend'

/** A funnel over time: everybody, or the people of one part of a breakdown. */
export type RateLine = {
  label: string
  breakdown: Record<string, string>
  color: SeriesColor
  // For each bucket, how many took the first step in it, and how many of those then took all the others. With a later
  // step that splits the funnel, only those who then got to it.
  started: readonly number[]
  converted: readonly number[]
  // The rate of the funnel itself, which counts each person once over all the dates.
  once: number
}

export type OverTime = {
  // When each bucket starts.
  dates: readonly Date[]
  // How many buckets, from the first on, are final: whoever started in them has had all their time.
  final: number
  // The others, whose rates can still rise.
  open: OpenEnd | undefined
  // How long everybody has from the first step to the last.
  limit: Duration
  // What the steps are called.
  steps: readonly string[]
  // The later one that splits the funnel, if any. The rates go from there, of whoever got to it.
  from: string | undefined
  lines: readonly RateLine[]
}

/** With fewer people than this in a bucket it has no rate: of four, one buyer more would be 25% more. */
export const FEWEST_PEOPLE = 10
// With fewer in a usual bucket, a line jumps by chance alone.
const ENOUGH_PEOPLE = 100
// As many as the funnel's other view of a breakdown starts with.
const FIRST_SHOWN = 4

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

/** What a server says of a funnel over time, or nothing from one that doesn't know them yet. */
export const overTimeOf = (
  result: FunnelResult,
  {
    kinds,
    nameOf,
    granularity,
    timeZone,
    range,
    counted,
  }: {
    kinds: string[]
    nameOf: NameOf
    granularity: Granularity
    timeZone: string
    // What the answer covers.
    range: TimeRange | undefined
    counted: Counted | undefined
  },
): OverTime | undefined => {
  const { conversionWindow: limit } = result
  if (!limit) return undefined
  const parts = funnelParts(result, kinds, nameOf).map(({ points, ...part }) => ({
    ...part,
    points: new Map(points.flatMap(point => (point.time ? [[timestampMs(point.time), point] as const] : []))),
  }))
  const starts = bucketStarts(
    parts.flatMap(({ points }) => [...points.keys()]),
    granularity,
    timeZone,
    range,
  )
  const dates = starts.map(ms => new Date(ms))

  const asked = counted?.range
  const at = counted?.at ?? new Date()
  const cut = asked && !runsToNow(asked) ? asked.to.getTime() : Number.POSITIVE_INFINITY
  // Whoever starts at the last moment of a bucket has as long as the others.
  const endOf = (index: number) => {
    const end = nextZoneBucket(dates[index], granularity, timeZone) ?? dates[index]
    return new Date(Math.min(end.getTime(), cut) + durationMs(limit))
  }
  const open = starts.findIndex((start, index) => {
    const said = parts.flatMap(({ points }) => points.get(start) ?? [])
    // The server says it of a bucket that somebody started in.
    return said.length > 0 ? said.some(({ stillCounting }) => stillCounting) : endOf(index) > at
  })

  return {
    dates,
    final: open < 0 ? dates.length : open,
    open: open < 0 ? undefined : { dates, from: open, to: at, endOf },
    limit,
    steps: kinds.map((kind, i) => nameOf(kind) || stepName(i + 1)),
    from: laterStep(result, kinds, nameOf),
    lines: parts.map(({ label, breakdown, color, points, steps }) => ({
      label,
      breakdown,
      color,
      started: starts.map(start => Number(points.get(start)?.startedCount ?? 0)),
      converted: starts.map(start => Number(points.get(start)?.convertedCount ?? 0)),
      once: steps[steps.length - 1].count / steps[0].count,
    })),
  }
}

/** Each bucket's rate, NaN where too few people started. */
export const ratesOf = ({ started, converted }: Pick<RateLine, 'started' | 'converted'>) =>
  started.map((people, i) => (people >= FEWEST_PEOPLE ? converted[i] / people : Number.NaN))

/** Whether there is anything to draw of a line. */
export const hasRate = ({ started }: Pick<RateLine, 'started'>) => started.some(people => people >= FEWEST_PEOPLE)

/** What the first `count` buckets come to: everybody in them together, and the highest and the lowest rate of one. */
export const rateFigures = (line: Pick<RateLine, 'started' | 'converted'>, count: number) => {
  const [started, converted] = [line.started, line.converted].map(people => sum(people.slice(0, count)))
  const rates = ratesOf(line).slice(0, count)
  const several = rates.filter(Number.isFinite).length > 1
  return {
    started,
    converted,
    rate: converted / started,
    highest: several ? max(rates) : undefined,
    lowest: several ? min(rates) : undefined,
  }
}

/** How many people start in a usual bucket. While none is final, all of them count. */
export const peopleABucket = ({ started }: Pick<RateLine, 'started'>, final: number) =>
  median(final > 0 ? started.slice(0, final) : started) ?? 0

/** Whether so few people start in a bucket that the line jumps by chance alone. */
export const isQuiet = (line: Pick<RateLine, 'started'>, final: number) => peopleABucket(line, final) < ENOUGH_PEOPLE

/** The parts of a breakdown to draw until somebody picks: those with enough people, or with a line at all, or any. */
export const firstShown = (lines: readonly RateLine[], final: number) => {
  const withAtLeast = (people: number) => lines.filter(line => peopleABucket(line, final) >= people)
  const first = [ENOUGH_PEOPLE, FEWEST_PEOPLE, 0].map(withAtLeast).find(({ length }) => length > 0)
  return (first ?? []).slice(0, FIRST_SHOWN)
}

/** Where each bucket's rate likely is, for a line of few people. Nothing where no two buckets in a row have a rate. */
export const likelyBand = (line: RateLine, final: number): ChartBand['ranges'] | undefined => {
  if (final === 0 || !isQuiet(line, final)) return undefined
  const ranges = line.started.map((people, i) => {
    const range = people >= FEWEST_PEOPLE ? likelyRange(line.converted[i], people) : undefined
    return range && { low: range.from / 100, high: range.to / 100 }
  })
  return ranges.some((range, i) => i > 0 && range && ranges[i - 1]) ? ranges : undefined
}

/** What would make a bucket final while none is: less time for everybody, or dates that go back further. */
export const waysToFinal = ({ open, limit }: OverTime, granularity: Granularity, timeZone: string) => {
  if (!open) return {}
  const limitMs = durationMs(limit)
  const firstEnd = open.endOf(0).getTime() - limitMs
  const shorter = [DAY_MS, HOUR_MS].find(ms => ms < limitMs && firstEnd + ms <= open.to.getTime())
  const range = [defaultRange(), last3MonthsRange()].find(({ from, to }) => {
    const end = nextZoneBucket(floorToZoneBucket(from, granularity, timeZone), granularity, timeZone)
    return end && end.getTime() + limitMs <= to.getTime()
  })
  return { seconds: shorter && shorter / 1000, range }
}

export type RatesBefore = {
  // The earlier period's rates by the buckets of this one, NaN where it has none.
  values: number[]
  // What all the final buckets come to, as the headline has it, and as many of the earlier period, or all if it has
  // fewer. NaN where nobody started in them.
  is: number
  was: number
  word: RealOrChance | undefined
}

/** A single line against an earlier period's, by the buckets that are final. */
export const compareRates = (now: OverTime, before: OverTime, granularity: Granularity): RatesBefore | undefined => {
  const [line] = now.lines
  const [earlier] = before.lines
  const count = Math.min(now.final, before.final)
  if (!line || !earlier || count === 0 || durationMs(now.limit) !== durationMs(before.limit)) return undefined
  const [rates, earlierRates] = [ratesOf(line).slice(0, now.final), ratesOf(earlier).slice(0, count)]
  const [is, was] = [rateFigures(line, now.final).rate, rateFigures(earlier, count).rate]
  return {
    values: now.dates.map((_, i) => earlierRates[i] ?? Number.NaN),
    is,
    was,
    word: granularity === Granularity.DAY ? periodsDiffer(rates, earlierRates, is > was) : undefined,
  }
}

// Fewer stretches than this say nothing of a direction.
const LEAST_STRETCHES = 8
const LEAST_DAYS = 14

// How many buckets in a row a trend takes as one, and how many whole ones it needs. Regulars start on many days, and
// with a week to convert, one purchase counts for each of them. So days next to each other rise and fall together,
// which would pass for a trend: it goes by whole weeks, as long as the limit or longer.
const stretchesOf = (granularity: Granularity, limitMs: number) => {
  const spans = (days: number) => Math.ceil(limitMs / (days * DAY_MS))
  const asWhole = (stretch: number) => ({ stretch, least: LEAST_STRETCHES * stretch })
  if (granularity === Granularity.DAY) {
    return limitMs <= DAY_MS ? { stretch: 1, least: LEAST_DAYS } : asWhole(7 * spans(7))
  }
  if (granularity === Granularity.WEEK) return asWhole(spans(7))
  return granularity === Granularity.MONTH ? asWhole(spans(30)) : undefined
}

/** What a trend line of a funnel over time needs, by how long everybody has to convert. */
export const rateTrendNeeds = (granularity: Granularity, limitMs: number) => {
  const by = stretchesOf(granularity, limitMs)
  if (!by) return trendNeeds(granularity)
  if (granularity === Granularity.WEEK) return plural(by.least, { other: 'Needs # final weeks' })
  if (granularity === Granularity.MONTH) return plural(by.least, { other: 'Needs # final months' })
  return plural(by.least, { other: 'Needs # final days' })
}

/** Why it can't have one. `final` is left out where there is no answer to count them in. */
export const rateTrendBlocked = ({
  granularity,
  limitMs,
  final,
}: {
  granularity: Granularity
  limitMs: number
  final?: number
}) => {
  const by = stretchesOf(granularity, limitMs)
  return by && (final === undefined || final >= by.least) ? null : rateTrendNeeds(granularity, limitMs)
}

/** Where a line goes, by its final buckets: from the middle of the first stretch to the middle of the last. */
export const rateTrend = ({ dates, final, limit }: OverTime, line: RateLine, granularity: Granularity) => {
  const by = stretchesOf(granularity, durationMs(limit))
  if (!by || final < by.least) return undefined
  const { stretch, least } = by
  const count = Math.floor(final / stretch)
  const starts = Array.from({ length: count }, (_, i) => final - (count - i) * stretch)
  const inStretches = (people: readonly number[]) => starts.map(start => sum(people.slice(start, start + stretch)))
  const rates = ratesOf({ started: inStretches(line.started), converted: inStretches(line.converted) })
  const stretches = starts.map((start, i) => ({ date: dates[start + Math.floor(stretch / 2)], value: rates[i] }))

  const byDay = granularity === Granularity.DAY
  if (byDay && stretch === 1) return trendThrough(stretches, least, 7)
  const trend = trendThrough(stretches, LEAST_STRETCHES, 1)
  if (trend?.growth === undefined) return trend
  // In a week, or in a month by month, however long a stretch is.
  return { ...trend, growth: (1 + trend.growth) ** (1 / (byDay ? stretch / 7 : stretch)) - 1 }
}
