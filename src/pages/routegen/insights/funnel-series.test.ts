import { create } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { FunnelResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { toFunnelSeriesData } from './funnel-series'

// How many people started in each plan, and how many of them signed up.
const partsOf = (plans: Record<string, [visits: number, signups: number]>) => {
  const series = Object.entries(plans).map(([plan, totals]) => ({
    breakdown: { plan },
    steps: totals.map((total, i) => ({ eventKind: ['visit', 'signup'][i], total })),
  }))
  return toFunnelSeriesData(create(FunnelResultSchema, { series }).series, ['visit', 'signup'], kind => kind)
}
const namesOf = (plans: Parameters<typeof partsOf>[0]) => partsOf(plans).map(({ label }) => label)

it('has the part that most people started in first, however many got through', () => {
  expect(namesOf({ free: [20, 20], pro: [300, 1], team: [40, 5] })).toEqual(['pro', 'team', 'free'])
})

it('has the rest of them last, whatever its size', () => {
  expect(namesOf({ $others: [900, 90], free: [20, 2], pro: [300, 30] })).toEqual(['pro', 'free', '(others)'])
})

it('goes by name where as many people started', () => {
  expect(namesOf({ team: [40, 3], Pro: [40, 1], free: [40, 2] })).toEqual(['free', 'Pro', 'team'])
})

// What somebody has hidden goes by name.
it('keeps the names of two parts that read the same as their sizes change', () => {
  const namePerValue = (plans: Parameters<typeof partsOf>[0]) =>
    partsOf(plans).map(({ breakdown, label }) => [breakdown.plan, label])
  expect(namePerValue({ '': [20, 2], '(not set)': [10, 1] })).toEqual([
    ['', '(not set)'],
    ['(not set)', '(not set) (2)'],
  ])
  expect(namePerValue({ '': [10, 1], '(not set)': [20, 2] })).toEqual([
    ['(not set)', '(not set) (2)'],
    ['', '(not set)'],
  ])
})

it('colours each part by its place, and the rest in none of those colours', () => {
  const colors = partsOf({ $others: [900, 90], free: [20, 2], pro: [300, 30] }).map(({ color }) => color)
  expect(colors).toEqual([getIndexedColor(0).dot, getIndexedColor(1).dot, OTHERS_SERIES_COLOR.dot])
})

it('names a step of a saved event, and finds its count by its id', () => {
  const kinds = ['visit', '@d5l0a1b2c3d4e5f6g7h8']
  const steps = kinds.map((eventKind, i) => ({ eventKind, total: 100 - 60 * i }))
  const { series } = create(FunnelResultSchema, { series: [{ steps }] })
  const [{ steps: drawn }] = toFunnelSeriesData(series, kinds, kind => (kind === 'visit' ? kind : 'Signed up'))
  expect(drawn).toEqual([
    { name: 'visit', count: 100 },
    { name: 'Signed up', kind: '@d5l0a1b2c3d4e5f6g7h8', count: 40 },
  ])
})
