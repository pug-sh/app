import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { VisualizationOptions_YAxisFormat } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { HowOftenResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { type HowOftenAnswer, SUMS, TIMES } from '@/test/how-often-answers'
import { howOften } from './how-often'
import type { ValueFormat } from './value-format'

const USD = { kind: VisualizationOptions_YAxisFormat.CURRENCY_USD }

const times = (answer: HowOftenAnswer = TIMES) => howOften(create(HowOftenResultSchema, answer), { summed: false })
const sums = (answer: HowOftenAnswer = SUMS, format?: ValueFormat) =>
  howOften(create(HowOftenResultSchema, answer), { summed: true, format })

const range = (from: number | undefined, to: number | undefined, people = 1) => ({
  from,
  to,
  personCount: BigInt(people),
})

describe('how often, in times', () => {
  it('names each range by the first and last number it holds', () => {
    const { bars } = times({
      personCount: 9n,
      ranges: [range(1, 1), range(4, 5), range(51, 100), range(101, undefined)],
    })
    expect(bars.map(({ label }) => label)).toEqual(['1', '4–5', '51–100', '101+'])
    expect(bars.map(({ title }) => title)).toEqual(['1 time', '4–5 times', '51–100 times', '101 or more times'])
  })

  it('names as many ranges past 100 as there are, and a last one that has an end', () => {
    const { bars } = times({ personCount: 3n, ranges: [range(101, 200), range(2001, 5000), range(10001, undefined)] })
    expect(bars.map(({ label }) => label)).toEqual(['101–200', '2,001–5,000', '10,001+'])
    expect(bars.map(({ title }) => title)).toEqual(['101–200 times', '2,001–5,000 times', '10,001 or more times'])
    expect(times({ personCount: 1n, ranges: [range(101, 200)] }).bars[0].title).toBe('101–200 times')
  })

  it('gives each range its people and their share, an empty one included', () => {
    const { bars } = times({ personCount: 8n, ranges: [range(1, 1, 5), range(2, 2, 0), range(3, 3, 3)] })
    expect(bars.map(({ people, share }) => [people, share])).toEqual([
      [5, 62.5],
      [0, 0],
      [3, 37.5],
    ])
  })

  it('heads the chart with the average, and says how many people, how many of them only once, and the median', () => {
    expect(times().figures).toEqual({
      headline: '2.8',
      unit: 'times per person',
      stats: [
        { label: 'people', value: '2,079' },
        { label: 'only once', value: '38%' },
        { label: 'median', value: '2' },
      ],
    })
  })

  it('keeps the half of a median between two people', () => {
    const { figures } = times({ ...TIMES, median: 2.5 })
    expect(figures.stats).toContainEqual({ label: 'median', value: '2.5' })
  })
})

describe('how often, in sums', () => {
  it('names each range by an end it does not hold', () => {
    const { bars } = sums({ personCount: 4n, ranges: [range(0, 20), range(20, 40), range(40, undefined)] })
    expect(bars.map(({ label }) => label)).toEqual(['0–20', '20–40', '40+'])
    expect(bars.map(({ title }) => title)).toEqual(['0 to under 20', '20 to under 40', '40 or more'])
  })

  it('has no dash between two numbers when one can have a minus', () => {
    const { bars } = sums({ personCount: 4n, ranges: [range(undefined, -20), range(-20, 0), range(0, 20)] })
    expect(bars.map(({ label }) => label)).toEqual(['<-20', '-20 to 0', '0 to 20'])
    expect(bars.map(({ title }) => title)).toEqual(['Under -20', '-20 to under 0', '0 to under 20'])
  })

  it('tells a range without a lower end from one that starts at 0', () => {
    const { bars } = sums({ personCount: 4n, ranges: [range(undefined, 0), range(0, 20)] })
    expect(bars.map(({ label }) => label)).toEqual(['<0', '0–20'])
  })

  it('writes the numbers as the tile does', () => {
    const { bars, figures } = sums({ ...SUMS, ranges: [range(0, 2000), range(2000, 4000)] }, USD)
    expect(bars.map(({ label }) => label)).toEqual(['$0–$2K', '$2K–$4K'])
    expect(bars.map(({ title }) => title)).toEqual(['$0 to under $2K', '$2K to under $4K'])
    expect(figures.headline).toBe('$48.25')
  })

  it.each([
    ['where shortened ones would read alike', undefined, [10_000, 10_005, 10_010], ['10,000–10,005', '10,005–10,010']],
    ["where the tile's would read alike", { ...USD, decimals: 0 }, [0, 0.2, 0.4], ['0–0.2', '0.2–0.4']],
  ])('writes numbers in full %s', (_, format, [from, middle, to], labels) => {
    const { bars } = sums({ personCount: 2n, ranges: [range(from, middle), range(middle, to)] }, format)
    expect(bars.map(({ label }) => label)).toEqual(labels)
  })

  it('heads the chart with the average, and says how many people and the median', () => {
    expect(sums().figures).toEqual({
      headline: '48.25',
      unit: 'per person',
      stats: [
        { label: 'people', value: '1,204' },
        { label: 'median', value: '31.50' },
      ],
    })
  })
})

// The answer has no average then, and no median or share either.
it.each([
  ['times', times, 'times per person'],
  ['sums', sums, 'per person'],
])('has no bars and no average when nobody did it, in %s', (_, answer, unit) => {
  const figures = { headline: '–', unit, stats: [{ label: 'people', value: '0' }] }
  expect(answer({})).toEqual({ bars: [], figures })
})

it('writes a 0 that people come to', () => {
  const { figures } = sums({ personCount: 2n, mean: 0, median: 0, ranges: [range(-20, 0), range(0, 20)] })
  expect([figures.headline, ...figures.stats.map(({ value }) => value)]).toEqual(['0', '2', '0'])

  const twice = { personCount: 2n, mean: 2, median: 2, oncePercentage: 0, ranges: [range(1, 1, 0), range(2, 2, 2)] }
  expect(times(twice).figures.stats).toContainEqual({ label: 'only once', value: '0%' })
})
