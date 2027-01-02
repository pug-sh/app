import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { buttonEvent, pageEvent, screenEvent } from '@/test/goal-events'
import { at, comparison, idea, reaching, SHARES, test } from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { Sentences } from './sentences'
import { shareFormat } from './shares'

const NOW = new Date('2026-09-21T12:00:00Z')
const SIGN_UP = reaching({ kind: 'signed_up' })
const VISITS = comparison({
  didCount: 450n,
  reachedShare: 0.09,
  othersReachedShare: 0.06,
  didReachedShare: 0.1,
  restReachedShare: 0.03,
})

beforeEach(() => void vi.setSystemTime(NOW))
afterEach(() => void vi.useRealTimers())

const read = (told: Idea) => {
  const isVisits = told.outcome?.kind.case === 'sameDayEvent'
  const { container, unmount } = render(
    <Sentences
      idea={told}
      result={isVisits && <b>Sign up</b>}
      format={isVisits ? shareFormat(0.12, 0.3) : shareFormat(0.34, 0.27)}
      now={NOW}
    />,
  )
  const texts = [...container.querySelectorAll('p')].map(({ textContent }) => textContent?.replace(/\s+/g, ' ').trim())
  unmount()
  return texts
}

type Init = Parameters<typeof test>[1]
const people = (verdict: Verdict, init: Init = {}) =>
  read(idea({ test: test(verdict, { comparison: comparison(SHARES), ...init }) }))
const visits = (verdict: Verdict, init: Init = {}) =>
  read(idea({ outcome: SIGN_UP, test: test(verdict, { comparison: VISITS, ...init }) }))

const LIKE_THEM =
  'Others like them came in the same month, on the same system and, on a website, from the same source. They were just as new here,'
const AS_ACTIVE = `${LIKE_THEM} and just as active until then.`
const OF_PEOPLE = ['Of those who did this, 34% came back. Of others like them, 27% did.', AS_ACTIVE]
const OF_VISITS = [
  'Of the visits in which people did this, 9% reached Sign up afterwards. Of others like them, 6% did.',
  AS_ACTIVE,
]
const NOT_A_CAUSE = 'They may have had another reason for both.'

describe('what each verdict says', () => {
  it('holds up', () => {
    expect(people(Verdict.HOLDS_UP)).toEqual([
      ...OF_PEOPLE,
      `This can't tell whether it's what brought them back. ${NOT_A_CAUSE}`,
    ])
    expect(visits(Verdict.HOLDS_UP)).toEqual([
      ...OF_VISITS,
      `This can't tell whether it's what led them there. ${NOT_A_CAUSE}`,
    ])
  })

  // Some of those who did it have nobody like them. They count at first sight only, so its share is another one.
  it('only shows who is keen', () => {
    expect(people(Verdict.ONLY_KEEN)).toEqual([
      'At first it looks good: 36% came back, against 19% of everybody else. But whoever does this does more of everything. Compared with others like them, it was 34% against 27%.',
      AS_ACTIVE,
    ])
    expect(visits(Verdict.ONLY_KEEN)).toEqual([
      'At first it looks good: 10% of the visits with this reached Sign up afterwards, against 3% of all others. But whoever does this does more of everything. Compared with others like them, it was 9% against 6%.',
      AS_ACTIVE,
    ])
  })

  it('makes no difference', () => {
    expect(people(Verdict.NO_DIFFERENCE)).toEqual(OF_PEOPLE)
    expect(visits(Verdict.NO_DIFFERENCE)).toEqual(OF_VISITS)
  })

  it('goes the other way', () => {
    expect(people(Verdict.OTHER_WAY)).toEqual([
      ...OF_PEOPLE,
      `This can't tell whether it's what kept them away. ${NOT_A_CAUSE}`,
    ])
    expect(visits(Verdict.OTHER_WAY)).toEqual([
      ...OF_VISITS,
      `This can't tell whether it's what kept them from it. ${NOT_A_CAUSE}`,
    ])
  })

  it('does not hold the whole time', () => {
    const third = (from: string, to: string, ahead: boolean) => ({
      startTime: at(from),
      endTime: at(to),
      reachedShare: ahead ? 0.4 : 0.2,
      othersReachedShare: 0.2,
    })
    const first = third('2026-06-22', '2026-07-20', true)
    const last = third('2026-08-19', '2026-09-06', false)
    const during = (...thirds: ReturnType<typeof third>[]) => ({ comparison: comparison({ ...SHARES, thirds }) })
    const limit = `This can't tell whether it's what brought them back. ${NOT_A_CAUSE}`

    expect(people(Verdict.NOT_THROUGHOUT, during(first, third('2026-07-21', '2026-08-18', true), last))).toEqual([
      ...OF_PEOPLE,
      'They were ahead over the whole time, but not from Aug 19 to Sep 6.',
      limit,
    ])
    expect(people(Verdict.NOT_THROUGHOUT, during(first, third('2026-07-21', '2026-08-18', false), last))).toEqual([
      ...OF_PEOPLE,
      'They were ahead over the whole time, but not from Jul 21 to Aug 18, nor from Aug 19 to Sep 6.',
      limit,
    ])
    expect(visits(Verdict.NOT_THROUGHOUT)).toEqual([
      ...OF_VISITS,
      `This can't tell whether it's what led them there. ${NOT_A_CAUSE}`,
    ])
  })

  it('is what almost everybody does', () => {
    const alone = { comparison: comparison({ didCount: 990n }) }
    // What stands large has said it.
    expect(people(Verdict.ALMOST_EVERYBODY, alone)).toEqual([])
    expect(visits(Verdict.ALMOST_EVERYBODY, alone)).toEqual([])
  })

  // More people wouldn't help, and there is no number whose age matters.
  it('cannot tell', () => {
    const later = {
      laterComparison: comparison({ didCount: 64n, neededCount: 400n }),
      comparisonTime: at('2026-09-02'),
    }
    expect(people(Verdict.CANNOT_TELL, later)).toEqual([
      'Those who did this came back no more often than others like them, but clearly more often than others who were just as active over the whole first day. What people do last in a visit can look like this whether it brings them back or not.',
      AS_ACTIVE,
    ])
  })

  // The numbers themselves are kept back, and what stands large says how many it takes.
  it('needs more people', () => {
    expect(people(Verdict.NEEDS_MORE_PEOPLE)).toEqual(['With so few, any difference could be chance.'])
    expect(visits(Verdict.NEEDS_MORE_PEOPLE)).toEqual(['With so few, any difference could be chance.'])
  })

  it('stopped holding up', () => {
    const earlierComparison = comparison({ reachedShare: 0.4, othersReachedShare: 0.3, restReachedShare: 0.2 })
    expect(people(Verdict.STOPPED_HOLDING_UP, { earlierComparison })).toEqual([
      ...OF_PEOPLE,
      'These are the people who came since Aug 1. Before that, it was 40% against 30%.',
    ])
    expect(visits(Verdict.STOPPED_HOLDING_UP, { earlierComparison })).toEqual([
      ...OF_VISITS,
      'These are the visits since Aug 1. Before that, it was 40% against 30%.',
    ])
  })

  // What a newer server found, in a browser tab from before.
  it('is one that this build has no words for', () => {
    expect(people(Verdict.UNSPECIFIED)).toEqual(OF_PEOPLE)
  })
})

// Whoever opens one page opens more of them, so beside others who were as active in any way, nearly every page would look
// good.
describe('who the others are', () => {
  const INTRO = { property: 'lesson', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'Intro' }
  const PLAN = { ...INTRO, property: 'plan', value: 'pro' }
  const PATH = { property: '$pathname', source: PropertySource.AUTO }
  const PAGE = pageEvent('/pricing', '/pricing/')
  const hardlyAnybody = (did: string) => `Hardly anybody ${did}, so Pug could only go by how active they were.`
  const FEWER = 'The others may have done fewer things of this kind by then.'
  const EVENTS = [
    {
      is: 'a page',
      event: PAGE,
      did: 'had opened as many other pages',
      admits: hardlyAnybody('opened other pages and not this one'),
    },
    {
      is: 'a button',
      event: buttonEvent('Book a call'),
      did: 'had clicked as many other things',
      admits: hardlyAnybody('clicked other things and not this'),
    },
    {
      is: 'a screen',
      event: screenEvent('Plans'),
      did: 'had opened as many other screens',
      admits: hardlyAnybody('opened other screens and not this one'),
    },
    // Whoever sends the events without an SDK can have written it so.
    {
      is: 'a screen under its other name',
      event: { kind: 'screen_view', filters: [{ ...INTRO, property: 'screen_name', value: 'Plans' }] },
      did: 'had opened as many other screens',
      admits: hardlyAnybody('opened other screens and not this one'),
    },
    {
      is: 'an event with filters',
      event: { kind: 'lesson_started', filters: [INTRO] },
      did: 'had done as many other things of this kind',
      admits: FEWER,
    },
    // It comes by itself. Whoever got as many others got them at other times, so the server goes by how active they were,
    // however many others there are.
    {
      is: 'one push among others',
      event: { kind: 'notification_received', filters: [{ ...INTRO, property: 'campaign_id', value: 'welcome' }] },
      did: 'had done as many other things of this kind',
      admits: FEWER,
    },
    // Picked as an event, where any operator can stand.
    {
      is: 'any pages whose path fits',
      event: {
        kind: 'page_view',
        filters: [
          { ...PATH, operator: FilterOperator.CONTAINS, value: '/docs' },
          { ...PATH, operator: FilterOperator.NOT_EQUALS, value: '/docs/start' },
        ],
      },
      did: 'had opened as many other pages',
      admits: hardlyAnybody('opened other pages and not this one'),
    },
    // Those on another plan opened the same page.
    {
      is: 'a page with something else about it',
      event: { kind: 'page_view', filters: [...PAGE.filters, PLAN] },
      did: 'had done as many other things of this kind',
      admits: FEWER,
    },
    {
      is: 'a screen with something else about it',
      event: { kind: 'screen_view', filters: [...screenEvent('Plans').filters, PLAN] },
      did: 'had done as many other things of this kind',
      admits: FEWER,
    },
  ]
  const told = (event: Parameters<typeof reaching>[0], verdict: Verdict, othersSameKind: boolean) =>
    read(idea({ event, test: test(verdict, { comparison: comparison({ ...SHARES, othersSameKind }) }) }))

  it.each(EVENTS)('did as much else of its kind for $is', ({ event, did }) => {
    expect(told(event, Verdict.NO_DIFFERENCE, true)).toEqual([OF_PEOPLE[0], `${LIKE_THEM} and ${did} by then.`])
    expect(told(event, Verdict.CANNOT_TELL, true)[1]).toBe(`${LIKE_THEM} and ${did} by then.`)
  })

  it.each(EVENTS)('were only as active in any way for $is, which it admits', ({ event, admits }) => {
    const admitted = `${admits} Part of the difference may just show who is keen.`
    expect(told(event, Verdict.HOLDS_UP, false).slice(0, 3)).toEqual([...OF_PEOPLE, admitted])
    expect(told(event, Verdict.NOT_THROUGHOUT, false)).toContain(admitted)
  })

  // Keen people can only make an idea look better than it is.
  it.each([
    ['where nothing looks good', PAGE, Verdict.NO_DIFFERENCE, false],
    ['where the others did better', PAGE, Verdict.OTHER_WAY, false],
    ['where there were enough others of the kind', PAGE, Verdict.HOLDS_UP, true],
    ['where any event of the name counts', { kind: 'friend_invited' }, Verdict.HOLDS_UP, false],
  ])('admits nothing %s', (_, event, verdict, sameKind) => {
    expect(told(event, verdict, sameKind).join()).not.toContain('Part of the difference')
  })
})

describe('what a verdict says besides', () => {
  const on = (...systems: [string, Verdict][]) =>
    people(Verdict.HOLDS_UP, {
      comparison: comparison({ ...SHARES, systems: systems.map(([system, verdict]) => ({ system, verdict })) }),
    })[2]
  const { HOLDS_UP, NO_DIFFERENCE, OTHER_WAY, NEEDS_MORE_PEOPLE, CANNOT_TELL } = Verdict

  it('names the systems it holds on, where there are several', () => {
    expect(on(['Android', HOLDS_UP], ['iOS', HOLDS_UP])).toBe('It holds on Android and iOS.')
    expect(
      on(['Android', HOLDS_UP], ['iOS', OTHER_WAY], ['Linux', NO_DIFFERENCE], ['Windows', NEEDS_MORE_PEOPLE]),
    ).toBe("It holds on Android. It doesn't hold on iOS and Linux. On Windows, too few did it to tell.")
    expect(on(['Android', HOLDS_UP], ['iOS', CANNOT_TELL])).toBe("It holds on Android. On iOS, Pug can't tell.")
    expect(on(['Android', HOLDS_UP])).toMatch(/^This can't tell/)
  })

  it('names no systems when none of them has an answer', () => {
    expect(on(['Android', NEEDS_MORE_PEOPLE], ['iOS', CANNOT_TELL])).toMatch(/^This can't tell/)
  })

  // An app sends its Android in small letters, and a website in capitals.
  it('says one thing about a system that is there twice', () => {
    expect(on(['android', HOLDS_UP], ['iOS', HOLDS_UP], ['Android', NEEDS_MORE_PEOPLE])).toBe(
      'It holds on Android and iOS.',
    )
  })

  it('does not list all of the small ones, nor one without a name', () => {
    const small = ['Linux', 'Windows', 'KaiOS', 'Tizen'].map(name => [name, NEEDS_MORE_PEOPLE] as [string, Verdict])
    expect(on(['Android', HOLDS_UP], ['', OTHER_WAY], ...small)).toBe(
      'It holds on Android. On all others, too few did it to tell.',
    )
  })

  it('counts who did it since it was written down or found', () => {
    const since = (didCount: bigint, neededCount?: bigint) => ({
      laterComparison: comparison({ didCount, neededCount }),
    })
    expect(people(Verdict.NO_DIFFERENCE, since(64n, 400n))[2]).toBe(
      '64 people did this since Aug 1. Once there are about 400 of them, the numbers here will be theirs.',
    )
    expect(people(Verdict.NO_DIFFERENCE, since(1n))[2]).toBe(
      '1 person did this since Aug 1. Once there are enough of them, the numbers here will be theirs.',
    )
    expect(visits(Verdict.NO_DIFFERENCE, since(64n, 400n))[2]).toBe(
      'This was done in 64 visits since Aug 1. Once there are about 400 of them, the numbers here will be theirs.',
    )
    // Some came since, and none of them did it yet.
    expect(people(Verdict.NO_DIFFERENCE, since(0n, 400n))).toEqual(OF_PEOPLE)
  })

  // Before there is an answer too, or somebody would wait for one that says nothing new.
  it.each([
    ['holds up', HOLDS_UP],
    ['needs more people', NEEDS_MORE_PEOPLE],
  ])('says that something is only a step on the way when it %s', (_, verdict) => {
    expect(visits(verdict, { usualStep: true })).toContain(
      "At least 8 in 10 of those who reached Sign up had done this before. It's a step on the way there.",
    )
  })

  it('says when the numbers are from once they are old', () => {
    expect(people(Verdict.NO_DIFFERENCE, { comparisonTime: at('2026-09-02') })).toEqual([
      ...OF_PEOPLE,
      'These numbers are from Sep 2.',
    ])
    // Pug tests what it found by itself once a week, and not always at the same hour.
    expect(people(Verdict.NO_DIFFERENCE, { comparisonTime: at('2026-09-13') })).toEqual(OF_PEOPLE)
    expect(people(Verdict.NEEDS_MORE_PEOPLE, { comparisonTime: at('2026-09-02') })[1]).toBe(
      'These numbers are from Sep 2.',
    )
  })

  // Pug knows who had been there on an earlier day only by their cookies.
  it('says what visitors without cookies leave open, for the same day only', () => {
    expect(visits(Verdict.NO_DIFFERENCE, { cookielessCount: 40n })).toContain(
      "Some came without cookies. Pug can't tell whether those had reached Sign up on an earlier day.",
    )
    expect(people(Verdict.NO_DIFFERENCE, { cookielessCount: 40n })).toEqual(OF_PEOPLE)
  })
})

it('says nothing before there is a test, nor where nobody counts', () => {
  expect(read(idea({}))).toEqual([])
  expect(people(Verdict.NEEDS_MORE_PEOPLE, { comparison: comparison({}) })).toEqual([])
})

// A short month ends in a full stop there, and in Russian a year does too.
it.each([
  ['ru', /\d (авг|апр|сент)\./],
  ['pt', /\d de (ago|abr|set)\./],
] as const)('ends no sentence with a date in %s', (language, shortDay) => {
  speak(language)
  const third = (from: string, to: string, reachedShare: number) => ({
    startTime: at(from),
    endTime: at(to),
    reachedShare,
    othersReachedShare: 0.2,
  })
  const [first, middle, last] = [
    third('2025-10-01', '2026-01-20', 0.4),
    third('2026-01-21', '2026-04-20', 0.2),
    third('2026-04-21', '2026-09-06', 0.2),
  ]
  const dated = (tell: typeof people) =>
    [
      tell(Verdict.STOPPED_HOLDING_UP, { earlierComparison: comparison(SHARES) }),
      tell(Verdict.NOT_THROUGHOUT, { comparison: comparison({ ...SHARES, thirds: [first, first, last] }) }),
      tell(Verdict.NOT_THROUGHOUT, { comparison: comparison({ ...SHARES, thirds: [first, middle, last] }) }),
      tell(Verdict.NO_DIFFERENCE, { laterComparison: comparison({ didCount: 64n }) }),
      tell(Verdict.NO_DIFFERENCE, { comparisonTime: at('2026-09-02') }),
    ].map(texts => texts.join(' '))
  for (const text of [...dated(people), ...dated(visits)]) {
    expect(text).toMatch(shortDay)
    expect(text).not.toContain('..')
  }
})

// They all have as many decimals as the rarest needs, which another sentence can bring.
it('has its shares as the others are written by now, also on a page that a browser has translated', () => {
  const told = idea({ test: test(Verdict.HOLDS_UP, { comparison: comparison(SHARES) }) })
  const beside = (...shares: number[]) => (
    <Sentences idea={told} format={shareFormat(0.34, 0.27, ...shares)} now={NOW} />
  )
  const { container, rerender } = render(beside())
  translatePage(container)
  rerender(beside(0.021))
  expect(container.querySelector('p')?.textContent).toBe(
    'Of those who did this, 34.0% came back. Of others like them, 27.0% did.',
  )
})

// A full stop there is as wide as a letter and brings its own space.
it('leaves no space between two sentences in Chinese', () => {
  speak('zh')
  const systems = [
    { system: 'Android', verdict: Verdict.HOLDS_UP },
    { system: 'iOS', verdict: Verdict.NO_DIFFERENCE },
    { system: 'Linux', verdict: Verdict.CANNOT_TELL },
    { system: 'Windows', verdict: Verdict.NEEDS_MORE_PEOPLE },
  ]
  const onSystems = people(Verdict.HOLDS_UP, { comparison: comparison({ ...SHARES, systems }) })
  expect(onSystems).toContain(
    '在 Android 上成立。在 iOS 上不成立。在 Linux 上，Pug 无法判断。在 Windows 上这样做的人太少，无法判断。',
  )
  const others = [
    people(Verdict.ONLY_KEEN),
    people(Verdict.NO_DIFFERENCE, { laterComparison: comparison({ didCount: 64n }) }),
    people(Verdict.STOPPED_HOLDING_UP, { earlierComparison: comparison(SHARES) }),
    read(idea({ event: pageEvent('/pricing'), test: test(Verdict.HOLDS_UP, { comparison: comparison(SHARES) }) })),
  ]
  expect(others.flat().join('\n')).not.toContain('。 ')
})

it('needs no statistics to be read', () => {
  const verdicts = Object.values(Verdict).filter(verdict => typeof verdict === 'number')
  const init = { laterComparison: comparison({ didCount: 64n }), usualStep: true, cookielessCount: 40n }
  const all = verdicts.flatMap(verdict => [...people(verdict, init), ...visits(verdict, init)]).join(' ')
  expect(all).not.toMatch(/signific|confiden|p-value|sample|probab|statistic|correlat|cohort/i)
})
