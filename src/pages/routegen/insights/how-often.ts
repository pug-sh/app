import { isFieldSet } from '@bufbuild/protobuf'
import { plural, t } from '@lingui/core/macro'
import {
  type HowOftenRange,
  HowOftenRangeSchema,
  type HowOftenResult,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { formatCount, formatDecimal } from '@/lib/intl'
import type { ChartFigures } from './charts/figures'
import { formatTimes, formatValue, formatValues, shareInCell, type ValueFormat } from './value-format'

// One bar: the people whose number of times, or whose sum, is in its range.
export type HowOftenBar = {
  // No two bars have the same one: the chart places a bar by it.
  label: string
  title: string
  people: number
  // In percent, of everybody the answer counts.
  share: number
  from?: number
  to?: number
}

type Ends = Pick<HowOftenBar, 'from' | 'to'>
type Name = Pick<HowOftenBar, 'label' | 'title'>

// An end that isn't there reads 0 off the message.
const endsOf = (range: HowOftenRange): Ends => ({
  from: isFieldSet(range, HowOftenRangeSchema.field.from) ? range.from : undefined,
  to: isFieldSet(range, HowOftenRangeSchema.field.to) ? range.to : undefined,
})

const nameTimes = ({ from = 1, to }: Ends): Name => {
  const first = formatCount(from)
  if (to === undefined) return { label: `${first}+`, title: plural(from, { other: '# or more times' }) }
  if (to === from) return { label: first, title: plural(from, { one: '# time', other: '# times' }) }
  const range = `${first}–${formatCount(to)}`
  return { label: range, title: plural(to, { other: `${range} times` }) }
}

// Short where that still tells them all apart, then in full, and past what the tile's format can show in plain decimals.
const writeApart = (values: number[], format: ValueFormat | undefined) => {
  const ways = [
    (value: number) => formatValue(value, format, 'short'),
    (value: number) => formatValue(value, format, 'full'),
    (value: number) => formatDecimal(value, 12),
  ]
  const apart = ways.find(way => new Set(values.map(way)).size === values.length)
  return apart ?? ways[2]
}

// A range of sums holds the end it starts at and not the one it stops at.
const nameSums = (ranges: Ends[], format: ValueFormat | undefined) => {
  const ends = [...new Set(ranges.flatMap(({ from, to }) => [from, to]))].filter(end => end !== undefined)
  const write = writeApart(ends, format)
  // A dash beside a minus reads as two of them.
  const signed = ends.some(end => end < 0)
  return ranges.map(({ from, to }): Name => {
    const low = from === undefined ? '' : write(from)
    const high = to === undefined ? '' : write(to)
    if (from === undefined) return { label: `<${high}`, title: t`Under ${high}` }
    if (to === undefined) return { label: `${low}+`, title: t`${low} or more` }
    return { label: signed ? t`${low} to ${high}` : `${low}–${high}`, title: t`${low} to under ${high}` }
  })
}

const timesFigures = ({ mean, median, oncePercentage }: HowOftenResult, people: string): ChartFigures => ({
  headline: formatTimes(mean, 'short'),
  unit: t`times per person`,
  stats: [
    { label: t`people`, value: people },
    { label: t`only once`, value: shareInCell(oncePercentage) },
    { label: t`median`, value: formatDecimal(median, 1) },
  ],
})

const sumFigures = ({ mean, median }: HowOftenResult, people: string, format?: ValueFormat): ChartFigures => {
  const [average, middle] = formatValues([mean, median], format, 'short')
  return {
    headline: average,
    unit: t`per person`,
    stats: [
      { label: t`people`, value: people },
      { label: t`median`, value: middle },
    ],
  }
}

// The answer leaves out the average, median and share of nobody, and each would read 0 off the message.
const ofNobody = ({ unit, stats: [people] }: ChartFigures): ChartFigures => ({ headline: '–', unit, stats: [people] })

// `summed`: whether the query added a property up for each person, which the answer doesn't say. Only then are the
// numbers in the tile's format.
export const howOften = (result: HowOftenResult, { summed, format }: { summed: boolean; format?: ValueFormat }) => {
  const people = Number(result.personCount)
  const ranges = result.ranges.map(endsOf)
  const names = summed ? nameSums(ranges, format) : ranges.map(nameTimes)
  const bars = ranges.map((ends, i): HowOftenBar => {
    const inRange = Number(result.ranges[i].personCount)
    return { ...names[i], ...ends, people: inRange, share: (inRange / people) * 100 }
  })
  const counted = formatCount(people)
  const figures = summed ? sumFigures(result, counted, format) : timesFigures(result, counted)
  return { bars, figures: people > 0 ? figures : ofNobody(figures) }
}
