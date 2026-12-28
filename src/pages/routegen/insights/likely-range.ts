import { t } from '@lingui/core/macro'
import { formatPercentRange } from '@/lib/intl'

// How many standard errors an end is from the rate, for a range that holds the true one 95 times out of 100.
const ERRORS = 1.96

/**
 * The percentages between which the true rate likely is, where `part` of `whole` people did something: Wilson's score
 * interval. The usual "plus or minus" is 0 for nobody and for everybody, however few they are, and can go below 0.
 */
export const likelyRange = (part: number, whole: number) => {
  if (!(whole > 0 && part >= 0 && part <= whole)) return undefined
  const rate = part / whole
  const weight = ERRORS ** 2 / whole
  const middle = rate + weight / 2
  const reach = Math.sqrt(weight * rate * (1 - rate) + weight ** 2 / 4)
  // Of everybody the upper end is 100, but for a rounding.
  const percentage = (end: number) => Math.min(100, (100 * end) / (1 + weight))
  return { from: percentage(middle - reach), to: percentage(middle + reach) }
}

/** The same in words, or nothing where both ends would read as the rate does. */
export const likelyText = (part: number, whole: number) => {
  const range = likelyRange(part, whole)
  if (!range || range.from.toFixed(1) === range.to.toFixed(1)) return undefined
  const percentages = formatPercentRange(range.from, range.to, 1)
  return t`likely ${percentages}`
}

/**
 * The same for a percentage of the people that a retention starts with. Where they come back to the event they start
 * with, everybody is back at the start, so there 100% has no range.
 */
export const likelyShare = (share: number, people: number, atStart: boolean) => {
  const part = Math.round((share * people) / 100)
  return atStart && part === people ? undefined : likelyText(part, people)
}
