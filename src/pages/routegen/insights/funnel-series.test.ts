import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { FunnelResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { toFunnelSeriesData } from './funnel-series'

// How many people started in each plan, and how many of them signed up.
const partsOf = (plans: Record<string, [visits: number, signups: number]>) => {
  const series = Object.entries(plans).map(([plan, totals]) => ({
    breakdown: { plan },
    steps: totals.map((total, i) => ({ eventKind: ['visit', 'signup'][i], total })),
  }))
  return toFunnelSeriesData(create(FunnelResultSchema, { series }), ['visit', 'signup'], kind => kind)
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
    partsOf(plans).map(({ breakdown, label }) => [breakdown?.plan, label])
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

describe('with a saved event', () => {
  const nameOf = (kind: string) => (kind === SIGNED_UP_KIND ? 'Signed up' : kind)

  it('names its step by it, and finds the count by its id', () => {
    const kinds = ['visit', SIGNED_UP_KIND]
    const steps = kinds.map((eventKind, i) => ({ eventKind, total: 100 - 60 * i }))
    const [{ steps: drawn }] = toFunnelSeriesData(create(FunnelResultSchema, { series: [{ steps }] }), kinds, nameOf)
    expect(drawn).toEqual([
      { name: 'visit', count: 100 },
      { name: 'Signed up', kind: SIGNED_UP_KIND, count: 40 },
    ])
  })

  it('names whoever never got to it, where it splits the funnel', () => {
    const kinds = ['visit', SIGNED_UP_KIND, 'order']
    const stepsOf = (totals: number[]) => kinds.map((eventKind, i) => ({ eventKind, total: totals[i] }))
    const series = [
      { beforeBreakdownStep: true, steps: stepsOf([60, 0, 0]) },
      { breakdown: { plan: 'pro' }, steps: stepsOf([40, 40, 10]) },
    ]
    const result = create(FunnelResultSchema, { breakdownStep: 2, series })
    const [part, never] = toFunnelSeriesData(result, kinds, nameOf)
    expect(part.steps.map(({ name, label }) => [name, label])).toEqual([
      ['Signed up', 'Signed up'],
      ['order', 'order'],
    ])
    expect(never.label).toBe('Never got to Signed up')
  })
})

describe('split by its third step', () => {
  // Everybody with a value got to that step, so the server has as many of them at the two before it.
  const byPayment = (
    never: number[],
    parts: Record<string, [started: number, paid: number]>,
    kinds = ['visit', 'cart', 'payment', 'order'],
  ) => {
    const stepsOf = (totals: number[]) => kinds.map((eventKind, i) => ({ eventKind, total: totals[i] }))
    const series = Object.entries(parts).map(([method, [started, paid]]) => ({
      breakdown: { method },
      steps: stepsOf([started, started, started, paid]),
    }))
    const before = never.length > 0 ? [{ beforeBreakdownStep: true, steps: stepsOf([...never, 0, 0]) }] : []
    const result = create(FunnelResultSchema, { breakdownStep: 3, series: [...before, ...series] })
    return toFunnelSeriesData(result, kinds, kind => kind)
  }
  const drawn = (series: ReturnType<typeof byPayment>) =>
    series.map(({ label, firstStep, steps }) => [label, firstStep ?? 1, steps.map(({ count }) => count)])

  it('has its parts from there on, and after them all whoever never got there', () => {
    expect(drawn(byPayment([600, 200], { $others: [500, 5], card: [140, 84], upi: [180, 150] }))).toEqual([
      ['upi', 3, [180, 150]],
      ['card', 3, [140, 84]],
      ['(others)', 3, [500, 5]],
      ['Never got to payment', 1, [600, 200]],
    ])
  })

  it('has its parts alone where everybody got there', () => {
    expect(drawn(byPayment([], { card: [140, 84], '': [9, 1] }))).toEqual([
      ['card', 3, [140, 84]],
      ['(not set)', 3, [9, 1]],
    ])
  })

  it('has nobody but them where no one did', () => {
    expect(drawn(byPayment([600, 200], {}))).toEqual([['Never got to payment', 1, [600, 200]]])
  })

  it('calls a step what the whole funnel calls it, where its event was an earlier step too', () => {
    const [part, never] = byPayment([600, 200], { upi: [180, 150] }, ['visit', 'cart', 'visit', 'order'])
    expect(part.steps.map(({ name, label }) => [name, label])).toEqual([
      ['visit', 'visit (2)'],
      ['order', 'order'],
    ])
    expect(never.label).toBe('Never got to visit (2)')
  })
})
