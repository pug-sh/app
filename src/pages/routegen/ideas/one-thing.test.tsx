import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { CALL, have } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import {
  at,
  comparison,
  haveIdeas,
  INVITED,
  idea,
  inLarge,
  large,
  mount,
  reaching,
  shown,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { loadIdeasAtom } from './ideas.atoms'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), ideasRPCAtom: atom(ideasRPC) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

const TO_CALL = reaching(CALL.event as NonNullable<typeof CALL.event>)
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))

type Init = Parameters<typeof test>[1]
// Of 1,000 people, 30 saved something, and a third of those came back.
const WISH = { didCount: 30n, reachedShare: 0.334, othersReachedShare: 0.212 }
const wish = (verdict: Verdict, init: Init = {}, rest: Partial<Parameters<typeof idea>[0]> = {}) =>
  idea({
    id: 'w',
    event: { kind: 'wishlist_added' },
    test: test(verdict, { comparison: comparison(WISH), ...init }),
    ...rest,
  })

// What stands large, line by line.
const lines = () =>
  [...(large().parentElement?.querySelectorAll('h2, p') ?? [])].map(({ textContent }) =>
    textContent?.replace(/\s+/g, ' ').trim(),
  )
const see = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  shown(ideas[0].id)
  await mount()
  return lines()
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  localStorage.clear()
  have()
})
afterEach(() => void vi.useRealTimers())

const NAME = 'Save something to the wishlist'
const CROWDS = ['33 of 100 who do it come back', "21 of 100 similar people who don't"]

describe('what is worth trying', () => {
  it('has what to do, how few do it now, and what comes with it', async () => {
    haveIdeas(wish(Verdict.HOLDS_UP))
    await mount()
    expect(lines()).toEqual([
      'Try this next: get more new visitors to do this',
      NAME,
      'Only 3 of 100 do it now.',
      ...CROWDS,
    ])
  })

  it('is about visits where they are to reach a goal', async () => {
    have(CALL)
    expect(await see(wish(Verdict.HOLDS_UP, {}, { outcome: TO_CALL }))).toEqual([
      'Try this next: get more visitors to do this',
      NAME,
      'Only 3 of 100 do it now.',
      '33 of 100 who do it reach “Call us” that day',
      "21 of 100 similar visitors who don't",
    ])
  })

  it('comes second where something else stands first', async () => {
    const better = idea({ ...wish(Verdict.HOLDS_UP, { comparison: { ...WISH, reachedShare: 0.9 } }), id: 'a' })
    expect((await see(wish(Verdict.HOLDS_UP), better))[0]).toBe('Also worth trying: get more new visitors to do this')
  })

  // A quarter of them is not "only".
  it.each([
    [240n, 'Only 24 of 100 do it now.'],
    [260n, '26 of 100 do it now.'],
    [10n, 'Only 10 of 1,000 do it now.'],
  ])('says how many do it now: %s of 1,000', async (didCount, line) => {
    expect((await see(wish(Verdict.HOLDS_UP, { comparison: { ...WISH, didCount } })))[2]).toBe(line)
  })

  it('leaves that out where the test does not say it', async () => {
    const old = { comparisonTime: at('2026-09-19') }
    expect(await see(wish(Verdict.HOLDS_UP, old))).toEqual([expect.any(String), NAME, ...CROWDS])
  })
})

describe('what is not worth pushing', () => {
  const people = {
    [Verdict.NO_DIFFERENCE]: "People who do this come back about as often as similar people who don't.",
    [Verdict.ONLY_KEEN]: "It looks good at first, but similar people who don't do it come back about as often.",
    [Verdict.OTHER_WAY]: "People who do this come back less often than similar people who don't.",
    [Verdict.STOPPED_HOLDING_UP]:
      "People who did this used to come back more often than similar people. Those who came since don't.",
  }
  const visits = {
    [Verdict.NO_DIFFERENCE]: "Visitors who do this reach “Call us” about as often as similar visitors who don't.",
    [Verdict.ONLY_KEEN]: "It looks good at first, but similar visitors who don't do it reach “Call us” about as often.",
    [Verdict.OTHER_WAY]: "Visitors who do this reach “Call us” less often than similar visitors who don't.",
    [Verdict.STOPPED_HOLDING_UP]:
      "Visitors who did this used to reach “Call us” more often than similar visitors. Those who came since don't.",
  }
  const verdicts = Object.keys(people).map(Number) as (keyof typeof people)[]

  it.each(verdicts.map(verdict => [Verdict[verdict], verdict] as const))(
    'says why in a sentence: %s',
    async (_, verdict) => {
      expect(await see(wish(verdict))).toEqual([
        'Not worth pushing',
        NAME,
        `3 of 100 do it now. ${people[verdict]}`,
        ...CROWDS,
      ])
    },
  )

  it.each(verdicts.map(verdict => [Verdict[verdict], verdict] as const))(
    'says so of visits too: %s',
    async (_, verdict) => {
      have(CALL)
      expect((await see(wish(verdict, {}, { outcome: TO_CALL })))[2]).toBe(`3 of 100 do it now. ${visits[verdict]}`)
    },
  )

  it('has no numbers to compare for what almost everybody does', async () => {
    const all = { comparison: { didCount: 950n } }
    expect(await see(wish(Verdict.ALMOST_EVERYBODY, all))).toEqual([
      'Not worth pushing',
      NAME,
      '95 of 100 do it now. Almost everybody does this, so too few others are left to compare them with.',
    ])
  })

  // Nobody should stop what an order needs.
  it('is kept where a goal needs it', async () => {
    have(CALL)
    const forCall = idea({ ...wish(Verdict.HOLDS_UP, {}, { outcome: TO_CALL }), id: 'c' })
    expect((await see(wish(Verdict.NO_DIFFERENCE), forCall))[0]).toBe('Keep this, your goals need it')
  })

  it('is kept where it helps with something else than that goal', async () => {
    have(CALL)
    const forCall = idea({ ...wish(Verdict.NO_DIFFERENCE, {}, { outcome: TO_CALL }), id: 'c' })
    expect((await see(forCall, wish(Verdict.HOLDS_UP)))[0]).toBe('Keep this, it helps with something else')
  })
})

describe('what is a step on the way to a goal', () => {
  const step = (verdict: Verdict) => wish(verdict, { usualStep: true }, { outcome: TO_CALL })

  // Nobody gets there without it, whatever it changes.
  it('is kept', async () => {
    have(CALL)
    expect((await see(step(Verdict.NO_DIFFERENCE)))[0]).toBe("Keep this, it's a step on the way to “Call us”")
  })

  it('is what to try once a test says so, on a page that a browser has translated', async () => {
    have(CALL)
    haveIdeas(step(Verdict.NO_DIFFERENCE))
    shown('w')
    const store = await mount()
    translatePage(document.body)
    haveIdeas(wish(Verdict.HOLDS_UP, { usualStep: true, testTime: at('2026-09-21') }, { outcome: TO_CALL }))
    await act(async () => store.set(loadIdeasAtom))
    expect(lines()[0]).toBe('Try this next: get more visitors to do this')
  })
})

describe('what Pug can not say yet', () => {
  it.each<[string, Init, string]>([
    [
      'NEEDS_MORE_PEOPLE',
      { comparison: { didCount: 120n, neededCount: 400n } },
      "120 people did it so far, it takes about 400. That's more than a year at this pace.",
    ],
    ['NOT_THROUGHOUT', {}, 'People who do this came back more often than similar people, but only part of the time.'],
    [
      'CANNOT_TELL',
      {},
      "Pug compared them with similar people in two ways, and the two don't agree. More people won't settle it.",
    ],
  ])('has the reason, and no numbers that would look like an answer: %s', async (name, init, line) => {
    expect(await see(wish(Verdict[name as keyof typeof Verdict], init))).toEqual(["Can't say yet", NAME, line])
    expect(document.querySelector('svg path[fill]')).toBeNull()
  })

  it('says so of visits too', async () => {
    have(CALL)
    expect((await see(wish(Verdict.NOT_THROUGHOUT, {}, { outcome: TO_CALL })))[2]).toBe(
      'Visitors who do this reached “Call us” more often than similar visitors, but only part of the time.',
    )
  })

  // It is from a server that knows an answer more than this page.
  it('has only the numbers of an answer it has no words for', async () => {
    expect(await see(wish(Verdict.UNSPECIFIED))).toEqual([NAME, '3 of 100 do it now.', ...CROWDS])
  })
})

describe('the two crowds', () => {
  const counted = () =>
    [...document.querySelectorAll('svg path[fill]')].map(path => path.getAttribute('d')?.match(/M/g)?.length)

  it('are a hundred people each, with those who come back in colour', async () => {
    await see(wish(Verdict.HOLDS_UP))
    expect(counted()).toEqual([33, 21])
    const others = [...document.querySelectorAll('svg path:not([fill])')]
    expect(others.map(path => path.getAttribute('d')?.match(/M/g)?.length)).toEqual([67, 79])
  })

  it('are a thousand where a hundred would be too few to see it', async () => {
    const rare = { comparison: { ...WISH, reachedShare: 0.082, othersReachedShare: 0.015 } }
    expect((await see(wish(Verdict.HOLDS_UP, rare))).slice(-2)).toEqual([
      '82 of 1,000 who do it come back',
      "15 of 1,000 similar people who don't",
    ])
    expect(counted()).toEqual([82, 15])
  })

  it('are numbers alone where nobody could count them', async () => {
    const rare = { comparison: { ...WISH, reachedShare: 0.0009, othersReachedShare: 0.0004 } }
    expect((await see(wish(Verdict.HOLDS_UP, rare))).slice(-2)).toEqual([
      '9 of 10,000 who do it come back',
      "4 of 10,000 similar people who don't",
    ])
    expect(counted()).toEqual([])
  })

  // Where nobody comes back, no one is in colour.
  it('can have nobody in them', async () => {
    const none = { comparison: { ...WISH, reachedShare: 0, othersReachedShare: 0 } }
    expect((await see(wish(Verdict.NO_DIFFERENCE, none))).at(-2)).toBe('0 of 100 who do it come back')
    expect(counted()).toEqual([])
  })
})

describe('how Pug knows', () => {
  const toggle = (name: string) => screen.getByRole('button', { name })
  const NUMBERS = /^Of those who did this, 33% came back/

  it('opens below it, and is in the address', async () => {
    haveIdeas(wish(Verdict.HOLDS_UP), INVITED)
    await mount()
    expect(screen.queryByText(NUMBERS)).toBeNull()
    await press('How does Pug know?')
    expect(toggle('Hide how Pug knows').getAttribute('aria-expanded')).toBe('true')
    expect(inLarge().getByText(NUMBERS)).toBeTruthy()
    // For whoever looks for it in Insights.
    expect(inLarge().getByText('wishlist_added').closest('[translate="no"]')).toBeTruthy()
    expect(window.location.search).toBe('?open=w')
    expect(trackFeature).toHaveBeenCalledWith({ featureId: 'ideas.how', featureName: 'See how Pug knows' })

    await press('Hide how Pug knows')
    expect(screen.queryByText(NUMBERS)).toBeNull()
    expect(window.location.search).toBe('?idea=w')
  })

  it('is open where a link says so', async () => {
    haveIdeas(INVITED, wish(Verdict.HOLDS_UP))
    shown('w', 'open')
    await mount()
    expect(large().textContent).toBe(NAME)
    expect(inLarge().getByText(NUMBERS)).toBeTruthy()
  })

  // Nothing is known yet.
  it.each([WAITING, UNTESTED])('says more about it where there is no answer', async waiting => {
    await see(waiting)
    expect(toggle('More about this').getAttribute('aria-expanded')).toBe('false')
    await press('More about this')
    expect(toggle('Less about this').getAttribute('aria-expanded')).toBe('true')
  })
})

// The page is read by people who never heard of it, and by everybody who did and would take it for a proof.
it.each(['HOLDS_UP', 'NO_DIFFERENCE', 'ONLY_KEEN', 'OTHER_WAY', 'STOPPED_HOLDING_UP', 'CANNOT_TELL', 'NOT_THROUGHOUT'])(
  'has no word of statistics: %s',
  async name => {
    const said = (await see(wish(Verdict[name as keyof typeof Verdict]))).join(' ')
    expect(said).not.toMatch(/signific|correlat|confiden|control group|cohort|sample|percent|%|caus|prove/i)
  },
)

// A page translator would make them words that nobody here has seen.
it("keeps the project's own words as they are", async () => {
  have(CALL)
  await see(wish(Verdict.HOLDS_UP, {}, { outcome: TO_CALL, displayName: 'Saved for later' }))
  for (const words of ['Saved for later', 'Call us']) {
    for (const each of screen.getAllByText(words)) expect(each.closest('[translate="no"]')).toBeTruthy()
  }
})

it('reads the same in Chinese, where sentences follow without a space', async () => {
  speak('zh')
  const [, , line] = await see(wish(Verdict.NO_DIFFERENCE))
  expect(line).not.toMatch(/。 |[a-z]/i)
})
