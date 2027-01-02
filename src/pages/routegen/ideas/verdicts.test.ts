import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { at, attempt, comparison, INVITED, idea, reaching, SHARES, search, test, UNTESTED, WAITING } from '@/test/ideas'
import { speak } from '@/test/speak'
import { allSharesOf, areMostlyCookieless, doNow, obstacleHere, obstacleTo, sharesOf, waitingLine } from './verdicts'

const NOW = new Date('2026-09-21T12:00:00Z')
const SIGN_UP = reaching({ kind: 'signed_up' })

// A day of the current year is written without it.
beforeEach(() => void vi.setSystemTime(NOW))
afterEach(() => void vi.useRealTimers())

describe('how many do it now', () => {
  const of1000 = (init: Parameters<typeof test>[1], createTime = at('2026-08-01')) =>
    doNow(idea({ createTime, test: test(Verdict.HOLDS_UP, { firstArrivalTime: at('2026-06-22'), ...init }) }))

  it('is a share of all who came', () => {
    expect(of1000({ comparison: { didCount: 30n } })).toBe(0.03)
  })

  // Once they are enough, only those who came after the idea was written down are compared.
  it('takes in those from before the idea was written down', () => {
    const parts = { comparison: { didCount: 30n }, earlierComparison: { didCount: 50n } }
    expect(of1000(parts)).toBe(0.08)
    // All who came did so after that, and the other number is from a test of last year.
    expect(of1000(parts, at('2026-06-01'))).toBe(0.03)
  })

  // Ten times as many can have come by the next night.
  it('is unknown where the comparison is from an older test than those who came', () => {
    const comparison = { didCount: 30n }
    expect(of1000({ comparison, comparisonTime: at('2026-09-20') })).toBe(0.03)
    expect(of1000({ comparison, comparisonTime: at('2026-09-19') })).toBeUndefined()
  })

  // Newer servers count that in every test.
  it('goes by everybody who did it, also where the numbers are older', () => {
    const init = { comparison: { didCount: 30n }, comparisonTime: at('2026-09-01') }
    expect(of1000({ ...init, didCount: 70n })).toBe(0.07)
  })

  it('is unknown without a test, without a comparison, and where nobody came', () => {
    expect(doNow(UNTESTED)).toBeUndefined()
    expect(of1000({})).toBeUndefined()
    expect(of1000({ comparison: { didCount: 0n }, arrivalCount: 0n })).toBeUndefined()
  })

  // The two are counted at different moments.
  it('is never more than everybody', () => {
    expect(of1000({ comparison: { didCount: 1004n } })).toBe(1)
  })
})

describe('the shares of a row', () => {
  it('are the ones behind the verdict, with those from before the idea', () => {
    const before = comparison({
      reachedShare: 0.4,
      othersReachedShare: 0.3,
      didReachedShare: 0.5,
      restReachedShare: 0.2,
    })
    const both = test(Verdict.HOLDS_UP, { comparison: SHARES, earlierComparison: before })
    expect(sharesOf(idea({ test: both }))).toEqual({
      now: { did: 0.34, others: 0.27, allDid: 0.36, rest: 0.19 },
      before: { did: 0.4, others: 0.3, allDid: 0.5, rest: 0.2 },
    })
  })

  it('are there when nobody came back, and missing when nobody can say', () => {
    const none = comparison({ reachedShare: 0, othersReachedShare: 0, restReachedShare: 0 })
    expect(sharesOf(idea({ test: test(Verdict.NO_DIFFERENCE, { comparison: none }) })).now?.did).toBe(0)
    expect(
      sharesOf(idea({ test: test(Verdict.ALMOST_EVERYBODY, { comparison: { didCount: 9n } }) })).now,
    ).toBeUndefined()
    expect(sharesOf(UNTESTED)).toEqual({})
  })

  // They would be read as an answer.
  it.each([
    ['could be chance', Verdict.NEEDS_MORE_PEOPLE],
    ['are contradicted by a second comparison', Verdict.CANNOT_TELL],
  ])('are kept back while they %s', (_, verdict) => {
    expect(sharesOf(idea({ test: test(verdict, { comparison: SHARES, earlierComparison: SHARES }) }))).toEqual({})
  })

  it('take their digits from all that the idea shows, and from nothing else', () => {
    const before = comparison({ reachedShare: 0.4, othersReachedShare: 0.3, restReachedShare: 0.2 })
    const months = [
      { month: '2026-07', reachedShare: 0.35, othersReachedShare: 0.28 },
      { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 },
    ]
    const shown = (verdict: Verdict) =>
      allSharesOf(idea({ test: test(verdict, { comparison: { ...SHARES, months }, earlierComparison: before }) }))
    expect(shown(Verdict.HOLDS_UP)).toEqual([0.34, 0.27, 0.4, 0.3, 0.35, 0.28, 0.33, 0.26])
    expect(shown(Verdict.ONLY_KEEN)).toEqual([0.34, 0.27, 0.4, 0.3, 0.36, 0.19, 0.35, 0.28, 0.33, 0.26])
    expect(shown(Verdict.CANNOT_TELL)).toEqual([])
  })

  it('take them from a try by its own verdict', () => {
    const shares = { reachedShare: 0.5, othersReachedShare: 0.45, didReachedShare: 0.52, restReachedShare: 0.2 }
    const shown = (verdict: Verdict) =>
      allSharesOf(
        idea({ test: test(Verdict.HOLDS_UP, { comparison: SHARES }) }),
        attempt({ verdict, comparison: comparison(shares) }),
      )
    expect(shown(Verdict.HOLDS_UP)).toEqual([0.34, 0.27, 0.5, 0.45])
    expect(shown(Verdict.ONLY_KEEN)).toEqual([0.34, 0.27, 0.5, 0.45, 0.52, 0.2])
    expect(shown(Verdict.NEEDS_MORE_PEOPLE)).toEqual([0.34, 0.27])
  })
})

describe('how far an idea has come', () => {
  const said = (init: Parameters<typeof comparison>[0], outcome = UNTESTED.outcome, reachedCount = 220n) =>
    waitingLine(idea({ outcome, test: test(Verdict.NEEDS_MORE_PEOPLE, { comparison: init, reachedCount }) }), NOW)

  it('says how many it takes, and when', () => {
    expect(said({ didCount: 120n, neededCount: 400n, expectedTime: at('2026-12-12') })).toBe(
      '120 people did it so far, it takes about 400, around Dec 12.',
    )
    expect(said({ didCount: 1n, neededCount: 87n, expectedTime: at('2027-03-12') })).toBe(
      '1 person did it so far, it takes about 87, around Mar 12, 2027.',
    )
    expect(said({ didCount: 1200n, neededCount: 4000n, expectedTime: at('2026-12-12') }, SIGN_UP)).toBe(
      'It was done in 1,200 visits so far, it takes about 4,000, around Dec 12.',
    )
  })

  // A short month ends in a full stop there.
  it.each([
    ['ru', '12 дек.'],
    ['pt', '12 de dez.'],
  ] as const)('does not end with a date in %s', (language, day) => {
    speak(language)
    for (const outcome of [UNTESTED.outcome, SIGN_UP]) {
      // Between them, every plural form of both languages.
      for (const didCount of [1n, 22n, 25n, 1_000_000n]) {
        const text = said({ didCount, neededCount: 400n, expectedTime: at('2026-12-12') }, outcome)
        expect(text).toContain(day)
        expect(text).not.toContain('..')
      }
    }
  })

  it('has no date for what takes more than a year', () => {
    expect(said({ didCount: 120n, neededCount: 4000n })).toBe(
      "120 people did it so far, it takes about 4,000. That's more than a year at this pace.",
    )
    expect(said({ didCount: 1n, neededCount: 4000n }, SIGN_UP)).toBe(
      "It was done in 1 visit so far, it takes about 4,000. That's more than a year at this pace.",
    )
  })

  // The last test can be older than the day that it expected.
  it('leaves out a day that has passed', () => {
    expect(said({ didCount: 120n, neededCount: 400n, expectedTime: at('2026-09-20') })).toBe(
      '120 people did it so far, it takes about 400.',
    )
  })

  it('says why it has no number', () => {
    expect(said({ didCount: 31n }, UNTESTED.outcome, 9n)).toBe(
      '31 people did it so far. Too few came back to say how many it takes.',
    )
    expect(said({ didCount: 31n }, SIGN_UP, 9n)).toBe(
      'It was done in 31 visits so far. Too few got there to say how many it takes.',
    )
  })

  it('leaves no space between two sentences in Chinese, whose full stop brings its own', () => {
    speak('zh')
    expect(said({ didCount: 120n, neededCount: 4000n })).toBe(
      '目前有120人这样做过，约需4,000人。按目前的速度，这需要一年以上。',
    )
    expect(said({ didCount: 31n }, SIGN_UP, 9n)).toBe(
      '目前有31次访问中有人这样做过。达成的次数太少，还无法判断需要多少次。',
    )
  })

  it('gives no reason that it does not have', () => {
    expect(said({ didCount: 31n }, UNTESTED.outcome, 10n)).toBe('31 people did it so far.')
    expect(said({ didCount: 31n }, SIGN_UP, 10n)).toBe('It was done in 31 visits so far.')
  })

  // Some can have done it last week, and don't count for coming back yet.
  it('claims for coming back only what it knows', () => {
    expect(said({ didCount: 0n })).toBe('Nobody with their second week behind them has done it yet.')
    expect(said({ didCount: 0n }, SIGN_UP)).toBe('Nobody did it so far.')
  })
})

describe('an idea that more people would not help', () => {
  const waiting = (init: Parameters<typeof test>[1], outcome = UNTESTED.outcome) =>
    obstacleTo(idea({ outcome, test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 0n, ...init }) }))

  it('waits in a new project for the first ones whose second week is over', () => {
    expect(waiting({ countingStartTime: at('2026-09-12') })).toEqual({
      is: 'new',
      start: new Date('2026-09-12T12:00:00Z'),
      answers: new Date('2026-09-27T12:00:00Z'),
    })
    expect(waiting({ countingStartTime: at('2026-09-04') })).toBeUndefined()
  })

  // A test looks at whole days, so it finds nobody yet.
  it('still waits on the day on which the second week of the first ones ends', () => {
    const testTime = timestampFromDate(new Date('2026-09-26T18:00:00Z'))
    expect(waiting({ countingStartTime: at('2026-09-12'), testTime })?.is).toBe('new')
  })

  it('waits no longer than until somebody counts', () => {
    const testTime = timestampFromDate(new Date('2026-09-27T00:30:00Z'))
    expect(waiting({ countingStartTime: at('2026-09-12'), testTime, arrivalCount: 3n })).toBeUndefined()
  })

  // As on the server, which gives assistants the same answer.
  it('waits where its test has no time', () => {
    expect(waiting({ countingStartTime: at('2026-09-04'), testTime: undefined })?.is).toBe('new')
  })

  it('has nobody where all visitors come without cookies', () => {
    expect(waiting({ cookielessCount: 900n })).toEqual({ is: 'cookieless' })
  })

  // Nobody who did it has their second week behind them, in a project full of people.
  it('only waits when its event is new', () => {
    expect(waiting({ cookielessCount: 900n, countingStartTime: at('2025-02-01') })).toBeUndefined()
    expect(waiting({})).toBeUndefined()
  })

  it('is always about coming back, and without an answer', () => {
    expect(waiting({ cookielessCount: 900n }, SIGN_UP)).toBeUndefined()
    expect(obstacleTo(INVITED)).toBeUndefined()
    expect(obstacleTo(UNTESTED)).toBeUndefined()
    expect(obstacleTo(WAITING)).toBeUndefined()
  })
})

// The same numbers as in a test, of everybody whom it could have looked at.
describe('a search of its own', () => {
  const LONG_AGO = { countingStartTime: at('2025-02-01') }
  const here = (init: Parameters<typeof search>[0], ...ideas: Idea[]) =>
    obstacleHere({ ideas, search: search({ arrivalCount: 0n, ...init }) })
  const tested = (testTime: ReturnType<typeof at>, init: Parameters<typeof test>[1]) =>
    idea({ test: test(Verdict.NEEDS_MORE_PEOPLE, { testTime, arrivalCount: 0n, ...init }) })

  it('says why nobody counts for coming back', () => {
    expect(here({ countingStartTime: at('2026-09-12') })).toMatchObject({
      is: 'new',
      answers: new Date('2026-09-27T12:00:00Z'),
    })
    expect(here({ cookielessCount: 900n })).toEqual({ is: 'cookieless' })
    expect(here({ cookielessCount: 900n, arrivalCount: 40n, ...LONG_AGO })).toBeUndefined()
    expect(here({ cookielessCount: 900n, outcome: SIGN_UP })).toBeUndefined()
  })

  it('counts with the tests of the ideas, of which the latest says it', () => {
    const since = tested(at('2026-09-20'), { arrivalCount: 40n, ...LONG_AGO })
    expect(here({ cookielessCount: 900n }, since)).toBeUndefined()
    const before = tested(at('2026-09-10'), { cookielessCount: 900n })
    expect(here({ cookielessCount: 900n, arrivalCount: 40n, ...LONG_AGO }, before)).toBeUndefined()
    expect(here({ arrivalCount: 40n, ...LONG_AGO }, tested(at('2026-09-20'), { cookielessCount: 900n }))).toEqual({
      is: 'cookieless',
    })
  })

  it('knows whether pug would know hardly anybody again', () => {
    const few = (init: Parameters<typeof search>[0]) =>
      areMostlyCookieless({ ideas: [], search: search({ cookielessCount: 9000n, ...LONG_AGO, ...init }) })
    expect(few({ arrivalCount: 40n })).toBe(true)
    expect(few({ arrivalCount: 300n })).toBe(false)
    expect(few({ arrivalCount: 0n, countingStartTime: at('2026-09-12') })).toBe(false)
    expect(few({ arrivalCount: 40n, outcome: SIGN_UP })).toBe(false)
  })
})
