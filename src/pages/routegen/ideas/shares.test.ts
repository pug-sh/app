import { expect, it } from 'vitest'
import { outOf, pairOf, shareFormat } from './shares'

const written = (...shares: number[]) => shares.map(shareFormat(...shares))

it('writes shares with as few digits as tell them apart', () => {
  expect(written(0.342, 0.268)).toEqual(['34%', '27%'])
  // A tenth more: whole percents would make it a sixth.
  expect(written(0.066, 0.06)).toEqual(['6.6%', '6.0%'])
  expect(written(0.0062, 0.0044)).toEqual(['0.62%', '0.44%'])
})

it('goes by the rarest of them, so that all are written alike', () => {
  expect(written(0.12, 0.08, 0.3)).toEqual(['12.0%', '8.0%', '30.0%'])
})

// 4 in 1,000 don't, against 8 in 1,000.
it('tells apart what nearly everybody does', () => {
  expect(written(0.996, 0.992)).toEqual(['99.60%', '99.20%'])
  expect(written(0.9, 0.8)).toEqual(['90%', '80%'])
})

it('writes a share of nobody or of everybody without digits of its own', () => {
  expect(written(0, 0.21)).toEqual(['0%', '21%'])
  expect(written(1, 1)).toEqual(['100%', '100%'])
  expect(written(0, 0.031)).toEqual(['0.0%', '3.1%'])
})

it('counts how many of a round number of people a share is', () => {
  expect(outOf(0.2213)).toEqual({ count: 22, of: 100 })
  expect(outOf(0.0041)).toEqual({ count: 4, of: 1000 })
  expect(outOf(0.00032)).toEqual({ count: 3, of: 10_000 })
  expect(outOf(0.000032)).toEqual({ count: 3, of: 100_000 })
  expect(outOf(0.0000032)).toEqual({ count: 3, of: 1_000_000 })
})

// 1.5 in 100 would read as 1 or as 2.
it('takes more people rather than round by half', () => {
  expect(outOf(0.0149)).toEqual({ count: 15, of: 1000 })
  expect(outOf(0.02)).toEqual({ count: 2, of: 100 })
})

it('says that all of them do only where they do', () => {
  expect(outOf(0.996)).toEqual({ count: 996, of: 1000 })
  expect(outOf(0.99999)).toEqual({ count: 999_990, of: 1_000_000 })
  expect(outOf(1)).toEqual({ count: 100, of: 100 })
})

it('counts two shares of the same number of people', () => {
  expect(pairOf(0.334, 0.212)).toEqual({ did: 33, others: 21, of: 100 })
  // The rarer one decides, or it would be 1 or 2 of 100.
  expect(pairOf(0.082, 0.015)).toEqual({ did: 82, others: 15, of: 1000 })
  expect(pairOf(0.0009, 0.0004)).toEqual({ did: 9, others: 4, of: 10_000 })
})

// 12 of 1,000 would be made up where 250 came.
it('counts no more people than there were', () => {
  expect(outOf(0.012, 250)).toEqual({ count: 1, of: 100 })
  expect(outOf(0.012, 1000)).toEqual({ count: 12, of: 1000 })
  expect(pairOf(0.07, 0.012, true, 999)).toEqual({ did: 7, others: 1, of: 100 })
  expect(pairOf(0.07, 0.012, true, 1000)).toEqual({ did: 70, others: 12, of: 1000 })
})

it('takes more people where a difference would be gone', () => {
  expect(pairOf(0.074, 0.066, true)).toEqual({ did: 74, others: 66, of: 1000 })
  expect(pairOf(0.074, 0.066)).toEqual({ did: 7, others: 7, of: 100 })
  expect(pairOf(0.334, 0.212, true)).toEqual({ did: 33, others: 21, of: 100 })
  // Twice as many would be 0 beside 0 of 10,000.
  expect(pairOf(0.00004, 0.00002, true)).toEqual({ did: 4, others: 2, of: 100_000 })
  expect(pairOf(0.000004, 0.000002, true)).toEqual({ did: 4, others: 2, of: 1_000_000 })
})
