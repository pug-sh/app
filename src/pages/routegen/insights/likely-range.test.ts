import { expect, it } from 'vitest'
import { likelyRange, likelyShare, likelyText } from './likely-range'

// Found by trying every true rate, and keeping those no more than 1.96 of their own standard errors from the measured one.
it.each([
  [50, 100, 40.383, 59.617],
  [1, 2, 9.4529, 90.5471],
  [200, 300, 61.1511, 71.7607],
  [1, 1000, 0.0177, 0.5643],
  // The usual "plus or minus" is 0 for nobody and for everybody, however few they are.
  [0, 10, 0, 27.754],
  [10, 10, 72.246, 100],
])('has the true percentage of %i of %i people between %d and %d', (part, whole, from, to) => {
  const range = likelyRange(part, whole)
  expect(range?.from).toBeCloseTo(from, 3)
  expect(range?.to).toBeCloseTo(to, 3)
})

it('never leaves 0 to 100, not by a rounding either', () => {
  const sizes = Array.from({ length: 2000 }, (_, i) => i + 1)
  expect(sizes.filter(whole => !Object.is(likelyRange(0, whole)?.from, 0))).toEqual([])
  expect(sizes.filter(whole => (likelyRange(whole, whole)?.to ?? 101) > 100)).toEqual([])
})

it.each([
  ['nobody', 0, 0],
  ['more than there are', 5, 4],
  ['fewer than none', -1, 4],
  ['no number', Number.NaN, 4],
])('has no range for a share of %s', (_, part, whole) => {
  expect(likelyRange(part, whole)).toBeUndefined()
  expect(likelyText(part, whole)).toBeUndefined()
})

it('is written to a tenth', () => {
  expect(likelyText(50, 100)).toBe('likely 40.4–59.6%')
  expect(likelyText(300_000, 1_000_000)).toBe('likely 29.9–30.1%')
})

it('is there for a share of 100% too, but not where that is certain', () => {
  expect(likelyShare(100, 4, false)).toBe('likely 51.0–100.0%')
  expect(likelyShare(100, 4, true)).toBeUndefined()
})

it('says nothing where both ends read the same, as they do with millions of people', () => {
  expect(likelyText(3_000_000, 10_000_000)).toBeUndefined()
})
