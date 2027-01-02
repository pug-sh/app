import { type Idea, type Try, type TryCount, TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { eventKey } from '../goals/same-event'
import { outOf, pairOf } from './shares'

/** The try that runs. Once it has a result it goes on until somebody ends it, so that nobody misses that. */
export const runningTry = ({ tries }: Idea) => tries.find(({ endTime }) => !endTime)

/** The last one that ended with a result. One that was stopped before that says nothing about the idea. */
export const lastResult = ({ tries }: Idea) =>
  tries.find(({ endTime, result }) => endTime && result !== TryResult.UNSPECIFIED)

const resultOf = ({ outcome }: Idea) => {
  const to = outcome?.kind
  return to?.case === 'sameDayEvent' && to.value.event ? eventKey(to.value.event) : to?.case
}

/** What is being tried for the same result as an idea. There is one at most, and beginning another one ends it. */
export const runningFor = (idea: Idea, ideas: Idea[]) =>
  ideas.flatMap(each => {
    const attempt = resultOf(each) === resultOf(idea) && runningTry(each)
    return attempt ? [{ idea: each, attempt }] : []
  })[0]

/**
 * How often somebody has begun to try an idea or ended that. It only ever goes up, so of two answers about an idea, the
 * one with more is the newer one.
 */
export const turnsOf = ({ tries }: Idea) => tries.reduce((turns, { endTime }) => turns + (endTime ? 2 : 1), 0)

/** The same of everything for the same result. What runs for that can't have changed while this hasn't. */
export const turnsFor = (idea: Idea, ideas: Idea[]) =>
  ideas.reduce((turns, each) => turns + (resultOf(each) === resultOf(idea) ? turnsOf(each) : 0), 0)

// Below it, so many of a hundred would be made up.
const ENOUGH = 100n

/** How many of a round number of people do something since a try began, and how many did before. */
export interface Counts {
  now: number
  // Left out where too few came then.
  before?: number
  of: number
}

const shareOf = ({ arrivalCount, didCount }: TryCount) => Number(didCount) / Number(arrivalCount)

// Whether nobody would be left of those who did it.
const isLost = (count: number, { didCount }: TryCount) => count === 0 && didCount > 0n

/** How many did it in the time before, as so many of a round number of people. */
export const countBefore = ({ before }: Try) => {
  if (!before || before.arrivalCount < ENOUGH) return undefined
  const told = outOf(shareOf(before), Number(before.arrivalCount))
  return isLost(told.count, before) ? undefined : told
}

/**
 * Nothing while too few have come since. Neither where more people do it and these numbers would say otherwise: pug
 * compares people on the same system and from the same source, and here they are all together.
 */
export const countsOf = ({ before, since, moreDoIt }: Try): Counts | undefined => {
  if (!since || since.arrivalCount < ENOUGH) return undefined
  const came = Number(since.arrivalCount)
  if (before && before.arrivalCount >= ENOUGH) {
    const most = Math.min(came, Number(before.arrivalCount))
    const { did, others, of } = pairOf(shareOf(since), shareOf(before), moreDoIt, most)
    if (moreDoIt && did <= others) return undefined
    if (!isLost(did, since) && !isLost(others, before)) return { now: did, before: others, of }
  }
  const { count, of } = outOf(shareOf(since), came)
  return isLost(count, since) ? undefined : { now: count, of }
}
