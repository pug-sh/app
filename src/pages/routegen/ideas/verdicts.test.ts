import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { i18n } from '@/lib/language'
import { at, comparison, INVITED, idea, reaching, SHARES, test, UNTESTED, WAITING } from '@/test/ideas'
import { speak } from '@/test/speak'
import { allSharesOf, baseLine, doNow, obstacleTo, sharesOf, VERDICT_LABELS, waitingLine } from './verdicts'

const NOW = new Date('2026-09-21T12:00:00Z')
const SIGN_UP = reaching({ kind: 'signed_up' })

// A day of the current year is written without it.
beforeEach(() => void vi.setSystemTime(NOW))
afterEach(() => void vi.useRealTimers())

it('has words for every verdict', () => {
  const words = Object.entries(VERDICT_LABELS).map(([verdict, label]) => [Verdict[+verdict], label && i18n._(label)])
  expect(Object.fromEntries(words)).toEqual({
    UNSPECIFIED: undefined,
    HOLDS_UP: 'Holds up',
    ONLY_KEEN: 'Only shows who is keen',
    NO_DIFFERENCE: 'Makes no difference',
    OTHER_WAY: 'Goes the other way',
    NOT_THROUGHOUT: 'Not the whole time',
    ALMOST_EVERYBODY: 'Almost everybody does it',
    NEEDS_MORE_PEOPLE: 'Needs more people',
    STOPPED_HOLDING_UP: 'Stopped holding up',
    CANNOT_TELL: "Can't tell",
  })
})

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

  it('is unknown where the comparison is from an older test than those who came', () => {
    const comparison = { didCount: 30n }
    expect(of1000({ comparison, comparisonTime: at('2026-09-14') })).toBe(0.03)
    expect(of1000({ comparison, comparisonTime: at('2026-09-12') })).toBeUndefined()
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

describe('how many get there anyway', () => {
  const among = (arrivalCount: bigint, reachedCount: bigint, isAboutReturn = true) =>
    baseLine(test(Verdict.NO_DIFFERENCE, { arrivalCount, reachedCount }), isAboutReturn)

  it('counts them out of a round number', () => {
    expect(among(28_548n, 6309n)).toBe('22 of 100 new people do')
    expect(among(28_548n, 6309n, false)).toBe('22 of 100 visits do')
    expect(among(100_000n, 412n, false)).toBe('4 of 1,000 visits do')
    expect(among(100_000n, 10n)).toBe('1 of 10,000 new people does')
    expect(among(1_000_000n, 20n)).toBe('fewer than 1 of 10,000 new people do')
  })

  it('counts them one by one while there are few', () => {
    expect(among(84n, 6n)).toBe('6 of 84 new people so far')
    expect(among(84n, 20n)).toBe('20 of 84 new people so far')
    expect(among(1n, 0n, false)).toBe('0 of 1 visit so far')
    // Plenty came, and nine of them can be chance.
    expect(among(5000n, 9n)).toBe('9 of 5,000 new people so far')
  })
})
