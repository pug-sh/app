import { describe, expect, it } from 'vitest'
import { type Try, TryResult } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent } from '@/test/goal-events'
import { at, attempt, BACK, idea, reaching } from '@/test/ideas'
import { countsOf, lastResult, runningFor, runningTry, turnsFor } from './tries'

describe('the try that counts', () => {
  const endTime = at('2026-09-10')
  const WORKED = attempt({ id: 'worked', endTime, result: TryResult.WORKS })
  const STOPPED = attempt({ id: 'stopped', endTime })
  // The one that runs, and the last one with a result.
  const inTries = (...tries: Try[]) => {
    const tried = idea({ id: 'a', tries })
    return [runningTry(tried)?.id, lastResult(tried)?.id]
  }

  it('is the one that nobody has ended', () => {
    expect(inTries(attempt({ id: 'now' }), WORKED)).toEqual(['now', 'worked'])
    expect(inTries()).toEqual([undefined, undefined])
  })

  // Pug has its answer, and somebody is to read it.
  it('is still that one once it has a result', () => {
    expect(inTries(attempt({ id: 'now', result: TryResult.DID_NOT_HELP }))).toEqual(['now', undefined])
  })

  it('is none that was stopped before Pug could say', () => {
    expect(inTries(STOPPED)).toEqual([undefined, undefined])
    expect(inTries(STOPPED, WORKED)).toEqual([undefined, 'worked'])
  })
})

describe('what runs for the same', () => {
  const CALL = reaching(buttonEvent('Book a call'))
  const now = (id: string, outcome = BACK) => idea({ id, outcome, tries: [attempt({ id: `try of ${id}` })] })

  it('is about the same result', () => {
    const ideas = [idea({ id: 'never' }), now('a', CALL), now('b')]
    const runs = (outcome: typeof BACK) => runningFor(idea({ id: 'x', outcome }), ideas)
    expect(runs(BACK)).toMatchObject({ idea: { id: 'b' }, attempt: { id: 'try of b' } })
    expect(runs(CALL)).toMatchObject({ idea: { id: 'a' }, attempt: { id: 'try of a' } })
    expect(runs(reaching({ kind: 'paid' }))).toBeUndefined()
  })
})

describe('how often one was begun or ended', () => {
  const RUNS = attempt({ id: 'runs' })
  const OVER = attempt({ id: 'over', endTime: at('2026-09-10') })
  const CALL = reaching(buttonEvent('Book a call'))

  it('goes up with each of both', () => {
    const turns = [[], [RUNS], [OVER], [RUNS, OVER], [OVER, OVER]].map(tries => {
      const tried = idea({ id: 'a', tries })
      return turnsFor(tried, [tried])
    })
    expect(turns).toEqual([0, 1, 2, 3, 4])
  })

  it('is counted over everything for the same result', () => {
    const ideas = [idea({ id: 'a', tries: [OVER] }), idea({ id: 'b', outcome: CALL, tries: [OVER] }), idea({ id: 'c' })]
    expect(turnsFor(ideas[2], ideas)).toBe(2)
    expect(turnsFor(ideas[2], [...ideas, idea({ id: 'd', tries: [RUNS] })])).toBe(3)
  })
})

describe('how many do it, and did before', () => {
  type Count = [did: number, came: number]
  const count = ([did, came]: Count) => ({ didCount: BigInt(did), arrivalCount: BigInt(came) })
  const counts = (since: Count, before: Count, moreDoIt = false) =>
    countsOf(attempt({ since: count(since), before: count(before), moreDoIt }))

  it('is told of as many people on both sides', () => {
    expect(counts([140, 2000], [60, 2000])).toEqual({ now: 7, before: 3, of: 100 })
    expect(counts([18, 2000], [8, 2000])).toEqual({ now: 9, before: 4, of: 1000 })
  })

  it('is not told before a hundred have come', () => {
    expect(counts([9, 99], [60, 2000])).toBeUndefined()
    expect(counts([9, 100], [60, 2000])).toEqual({ now: 9, before: 3, of: 100 })
  })

  it('is told of no more people than came', () => {
    expect(counts([18, 900], [18, 2000])).toEqual({ now: 2, before: 1, of: 100 })
    expect(counts([18, 2000], [18, 900])).toEqual({ now: 1, before: 2, of: 100 })
  })

  it('goes without who came before where those are too few', () => {
    expect(counts([140, 2000], [3, 99])).toEqual({ now: 7, of: 100 })
    expect(counts([140, 2000], [0, 0])).toEqual({ now: 7, of: 100 })
  })

  // 1 of 300 would read as nobody.
  it('never says nobody where somebody did', () => {
    expect(counts([1, 300], [60, 2000])).toBeUndefined()
    expect(counts([140, 2000], [1, 300])).toEqual({ now: 7, of: 100 })
    expect(counts([0, 300], [0, 300])).toEqual({ now: 0, before: 0, of: 100 })
  })

  // 3 beside 3 of 100 would contradict what stands before it.
  it('keeps the two apart where more people do it', () => {
    expect(counts([64, 2000], [50, 2000])).toEqual({ now: 3, before: 3, of: 100 })
    expect(counts([64, 2000], [50, 2000], true)).toEqual({ now: 32, before: 25, of: 1000 })
  })

  // Pug compares people on the same system and from the same source, and these are all of them together.
  it('is not told where it would contradict that more people do it', () => {
    expect(counts([60, 2000], [60, 2000], true)).toBeUndefined()
    expect(counts([40, 2000], [60, 2000], true)).toBeUndefined()
    // Too few came before to tell these apart.
    expect(counts([64, 2000], [25, 900], true)).toBeUndefined()
    expect(counts([60, 2000], [3, 99], true)).toEqual({ now: 3, of: 100 })
  })
})
