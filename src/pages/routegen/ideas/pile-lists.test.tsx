import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type Idea, TryResult, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { pageEvent } from '@/test/goal-events'
import { CALL, have, inAcme } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import {
  at,
  attempt,
  haveIdeas,
  idea,
  inList,
  large,
  mount,
  namesIn,
  reaching,
  SHARES,
  shown,
  test,
} from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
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
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))

// One that holds up, ahead by so many of 100, and one that changes nothing, done by so many of 1,000.
const worth = (kind: string, ahead: number) =>
  idea({
    id: kind,
    event: { kind },
    test: test(Verdict.HOLDS_UP, {
      comparison: { ...SHARES, reachedShare: 0.2 + ahead / 100, othersReachedShare: 0.2 },
    }),
  })
const flat = (kind: string, didCount: bigint, verdict = Verdict.NO_DIFFERENCE, outcome?: Idea['outcome']) =>
  idea({
    id: kind,
    event: { kind },
    ...(outcome && { outcome }),
    test: test(verdict, { comparison: { ...SHARES, didCount } }),
  })
// Nearly nobody gets there without it.
const step = (kind: string, didCount: bigint) =>
  idea({
    ...flat(kind, didCount),
    outcome: TO_CALL,
    test: test(Verdict.NO_DIFFERENCE, { comparison: { ...SHARES, didCount }, usualStep: true }),
  })
const open = (kind: string, didCount: bigint) =>
  idea({
    id: kind,
    event: { kind },
    test: test(Verdict.NEEDS_MORE_PEOPLE, { comparison: { didCount, neededCount: 900n } }),
  })
const two = (each: (name: string) => Idea) => [each('one'), each('other')]
// The titles of the lists, from top to bottom.
const titles = () => screen.queryAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent)

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})

describe('what else is worth trying', () => {
  it('has two names beside the large one, and the others behind a number', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8), worth('c_done', 7), worth('d_done', 6))
    await mount()
    expect(large().textContent).toBe('A done')
    expect(namesIn('Also worth trying')).toEqual(['B done', 'C done'])

    await press('1 more')
    expect(namesIn('Also worth trying')).toEqual(['B done', 'C done', 'D done'])
    expect(button('Show fewer').getAttribute('aria-expanded')).toBe('true')
    await press('Show fewer')
    expect(namesIn('Also worth trying')).toEqual(['B done', 'C done'])
  })

  it('has three where something else is large', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8), worth('c_done', 7), worth('d_done', 6), flat('e_done', 9n))
    shown('e_done')
    await mount()
    expect(namesIn('Worth trying')).toEqual(['A done', 'B done', 'C done'])
    expect(button('1 more')).toBeTruthy()
  })

  it('is no list where there is nothing else', async () => {
    haveIdeas(worth('a_done', 9))
    await mount()
    expect(screen.queryByRole('region', { name: 'Also worth trying' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Not worth pushing' })).toBeNull()
    expect(screen.queryByRole('region', { name: "Can't say yet" })).toBeNull()
  })
})

describe('while something is being tried', () => {
  const TRIED = idea({ ...flat('tour_taken', 30n), tries: [attempt()] })
  const FOUR = [worth('a_done', 9), worth('b_done', 8), worth('c_done', 7), worth('d_done', 6)]

  it('has two to try next, and nothing else calls itself the next one', async () => {
    haveIdeas(...FOUR, TRIED)
    await mount()
    expect(large().textContent).toBe('Tour taken')
    expect(titles()).toEqual(['Try next'])
    expect(namesIn('Try next')).toEqual(['A done', 'B done'])
    expect(button('2 more')).toBeTruthy()

    await press('A done')
    expect(large().previousElementSibling?.textContent).toBe('Also worth trying: get more new visitors to do this')
  })

  // Nobody would find the way back to it.
  it('has that first where something else is large', async () => {
    haveIdeas(...FOUR, TRIED, flat('e_done', 9n))
    shown('a_done')
    await mount()
    expect(titles()).toEqual(['Trying now', 'Try next', 'Not worth pushing'])
    expect(namesIn('Trying now')).toEqual(['Tour taken'])
    // Three at once, with the one that is large.
    expect(namesIn('Try next')).toEqual(['B done'])

    await press('E done')
    expect(namesIn('Trying now')).toEqual(['Tour taken'])
    expect(namesIn('Try next')).toEqual(['A done', 'B done'])

    await press('Tour taken')
    expect(large().textContent).toBe('Tour taken')
    expect(titles()).toEqual(['Try next', 'Not worth pushing'])
  })

  it('has that first beside the form too', async () => {
    haveIdeas(...FOUR, TRIED)
    await mount()
    await press('Let Pug test it')
    expect(titles()).toEqual(['Trying now', 'Try next'])
  })
})

describe('what was tried before', () => {
  const tried = (kind: string, day: string, result: TryResult) =>
    idea({ ...worth(kind, 9), tries: [attempt({ endTime: at(day), result })] })
  // Each name, what came of it, and whether that has a check mark.
  const results = () =>
    inList('Tried before')
      .getAllByRole('listitem')
      .map(item => [
        item.querySelector('button')?.textContent,
        item.querySelector('p')?.textContent,
        !!item.querySelector('svg'),
      ])
  const WORKED = tried('a_done', '2026-09-10', TryResult.WORKS)

  it('comes last, each with what came of it', async () => {
    haveIdeas(
      WORKED,
      tried('b_done', '2026-09-15', TryResult.DID_NOT_HELP),
      tried('c_done', '2026-09-12', TryResult.CANNOT_TELL),
      worth('d_done', 5),
      worth('e_done', 4),
      flat('f_done', 50n),
      open('g_done', 40n),
    )
    await mount()
    expect(large().textContent).toBe('D done')
    expect(titles()).toEqual(['Also worth trying', 'Not worth pushing', "Can't say yet", 'Tried before'])
    expect(results()).toEqual([
      ['B done', "This didn't help", false],
      ['C done', "Pug can't tell whether this helps", false],
      ['A done', 'It looks like this works', true],
    ])
    expect(namesIn('Also worth trying')).toEqual(['E done'])
  })

  it('has five names, and the others behind a number', async () => {
    const days = ['09', '10', '11', '12', '13', '14']
    haveIdeas(...days.map(day => tried(`did_${day}`, `2026-09-${day}`, TryResult.WORKS)))
    await mount()
    expect(results()).toHaveLength(5)
    await press('1 more')
    expect(results().at(-1)).toEqual(['Did 09', 'It looks like this works', true])
  })

  it('keeps its place once it is large', async () => {
    haveIdeas(WORKED, worth('d_done', 5))
    await mount()
    await press('A done')
    expect(large().textContent).toBe('A done')
    expect(results()).toHaveLength(1)
    expect(inList('Tried before').getByRole('button').getAttribute('aria-current')).toBe('true')
  })

  it('is no list where nothing was, or where it is being tried again', async () => {
    haveIdeas(worth('d_done', 5))
    await mount()
    expect(titles()).toEqual([])
    cleanup()
    haveIdeas(idea({ ...WORKED, tries: [attempt({ id: 't2' }), ...WORKED.tries] }))
    await mount()
    expect(titles()).toEqual([])
  })

  it('has what came of the last one on a page that a browser has translated', async () => {
    haveIdeas(WORKED)
    const store = await mount()
    translatePage(document.body)
    haveIdeas(tried('a_done', '2026-09-20', TryResult.DID_NOT_HELP))
    await act(async () => store.set(loadIdeasAtom))
    expect(results()).toEqual([['A done', "This didn't help", false]])
  })
})

describe('what is not worth pushing', () => {
  const SAME = "People who do these don't come back more often than similar people."
  // Its names and reasons, from top to bottom.
  const parts = () =>
    [...screen.getByRole('region', { name: 'Not worth pushing' }).querySelectorAll('p, li')].map(
      ({ textContent }) => textContent,
    )

  it('has five names, and why', async () => {
    haveIdeas(...[60n, 50n, 40n, 30n, 20n, 10n].map(count => flat(`did_${count}`, count)))
    await mount()
    expect(namesIn('Not worth pushing')).toEqual(['Did 60', 'Did 50', 'Did 40', 'Did 30', 'Did 20'])
    expect(inList('Not worth pushing').getByText(SAME)).toBeTruthy()
    expect(button('1 more')).toBeTruthy()
  })

  // None of these is useless, so they aren't among the names.
  it('has the others by their reason once it is opened', async () => {
    have(CALL)
    haveIdeas(
      flat('help_read', 50n),
      idea({ ...flat('page', 40n), event: pageEvent('/faq', '/faq/') }),
      flat('list_sorted', 30n, Verdict.OTHER_WAY),
      flat('product_seen', 820n),
      flat('cart_filled', 20n),
      idea({ ...worth('cart_filled', 9), id: 'for_call', outcome: TO_CALL }),
    )
    shown('help_read')
    await mount()
    expect(parts()).toEqual(['Help read', "People who do this don't come back more often than similar people."])

    await press('4 more')
    expect(parts()).toEqual([
      SAME,
      'Help read',
      'Open /faq',
      'Most new visitors do this anyway.',
      'Product seen',
      "Keep this, your goals need it. It just doesn't bring people back.",
      'Cart filled',
      // Last, since nobody wants to push that.
      'People who do this come back less often.',
      'List sorted',
    ])
  })

  it('says the same of a goal in words of its own', async () => {
    have(CALL)
    haveIdeas(
      flat('help_read', 50n, Verdict.NO_DIFFERENCE, TO_CALL),
      flat('list_sorted', 30n, Verdict.OTHER_WAY, TO_CALL),
      flat('product_seen', 820n, Verdict.NO_DIFFERENCE, TO_CALL),
      step('form_opened', 25n),
      flat('cart_filled', 20n, Verdict.NO_DIFFERENCE, TO_CALL),
      idea({ ...worth('cart_filled', 9), id: 'for_return' }),
    )
    shown('help_read')
    await mount()
    const one = "Visitors who do this don't reach “Call us” more often than similar visitors."
    expect(parts()).toEqual(['Help read', one])
    await press('4 more')
    expect(parts()).toEqual([
      one,
      'Help read',
      'Most visitors do this anyway.',
      'Product seen',
      "Keep this, it's a step on the way to “Call us”. It just doesn't make the difference.",
      'Form opened',
      "Keep this, it helps with something else. It just doesn't lead to “Call us”.",
      'Cart filled',
      'Visitors who do this reach “Call us” less often.',
      'List sorted',
    ])
  })

  // It would read there that the cart makes no difference, and no more.
  it('never has one of them beside the reason of the others', async () => {
    have(CALL)
    haveIdeas(
      flat('help_read', 50n),
      flat('cart_filled', 20n),
      idea({ ...worth('cart_filled', 9), id: 'for_call', outcome: TO_CALL }),
    )
    shown('cart_filled')
    await mount()
    expect(large().textContent).toBe('Cart filled')
    expect(parts()).toEqual(['Help read', "People who do this don't come back more often than similar people."])
    expect(button('1 more')).toBeTruthy()
  })

  it.each([
    [
      'People coming back',
      undefined,
      [
        SAME,
        'Most new visitors do these anyway.',
        "Keep these, your goals need them. They just don't bring people back.",
        'People who do these come back less often.',
      ],
      [],
    ],
    [
      'a goal',
      TO_CALL,
      [
        "Visitors who do these don't reach “Call us” more often than similar visitors.",
        'Most visitors do these anyway.',
        "Keep these, they're steps on the way to “Call us”. They just don't make the difference.",
        "Keep these, they help with something else. They just don't lead to “Call us”.",
        'Visitors who do these reach “Call us” less often.',
      ],
      two(name => step(`${name}_opened`, 25n)),
    ],
  ])('speaks of several things as such, for %s', async (_, outcome, reasons, steps) => {
    have(CALL)
    haveIdeas(
      ...steps,
      ...two(name => flat(`${name}_read`, 50n, Verdict.NO_DIFFERENCE, outcome)),
      ...two(name => flat(`${name}_sorted`, 30n, Verdict.OTHER_WAY, outcome)),
      ...two(name => flat(`${name}_seen`, 820n, Verdict.NO_DIFFERENCE, outcome)),
      ...two(name => flat(`${name}_filled`, 20n, Verdict.NO_DIFFERENCE, outcome)),
      ...two(name => idea({ ...worth(`${name}_filled`, 9), id: `for_${name}`, ...(!outcome && { outcome: TO_CALL }) })),
    )
    shown('one_read')
    await mount()
    expect(parts()).toEqual(['One read', 'Other read', reasons[0]])
    await press(`${6 + steps.length} more`)
    expect(parts().filter(each => /[.]$/.test(each ?? ''))).toEqual(reasons)
  })

  // A number alone below the title would say little, and there is room for all.
  it('has a few by their reason at once where each has another one', async () => {
    haveIdeas(worth('a_done', 9), flat('list_sorted', 30n, Verdict.OTHER_WAY), flat('product_seen', 820n))
    await mount()
    const all = [
      'Most new visitors do this anyway.',
      'Product seen',
      'People who do this come back less often.',
      'List sorted',
    ]
    expect(parts()).toEqual(all)
    expect(screen.queryByRole('button', { name: /more$|^Show fewer$/ })).toBeNull()

    await press('Product seen')
    expect(parts()).toEqual(all)
  })

  // Of what pug tries for an order, dozens can lead away from it: whoever buys has stopped looking at products.
  it('is only a number where that holds for many', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'].map(letter => `${letter}_seen`)
    haveIdeas(worth('a_done', 9), ...names.map(name => flat(name, 30n, Verdict.OTHER_WAY)))
    await mount()
    expect(parts()).toEqual([])
    expect(inList('Not worth pushing').queryByRole('list')).toBeNull()

    await press('6 things')
    expect(parts()).toHaveLength(7)
    expect(parts()[0]).toBe('People who do these come back less often.')

    await press('Show fewer')
    expect(button('6 things').getAttribute('aria-expanded')).toBe('false')
  })
})

it('has what nobody can say yet in a list of its own', async () => {
  haveIdeas(open('a_done', 10n), open('b_done', 40n))
  await mount()
  expect(namesIn("Can't say yet")).toEqual(['B done', 'A done'])
})

describe('a press on a name', () => {
  it('shows that one large, and keeps it in its list', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8), flat('help_read', 50n))
    await mount()
    await press('B done')
    expect(large().textContent).toBe('B done')
    // It can stand below on a phone, and a screen reader goes on from there.
    expect(document.activeElement).toBe(large())
    expect(window.location.search).toBe('?idea=b_done')
    expect(namesIn('Also worth trying')).toEqual(['A done'])
    expect(trackFeature).toHaveBeenCalledWith({ featureId: 'ideas.show', featureName: 'Show an idea' })

    await press('Help read')
    expect(large().textContent).toBe('Help read')
    expect(button('Help read').getAttribute('aria-current')).toBe('true')
    expect(namesIn('Worth trying')).toEqual(['A done', 'B done'])
  })

  // Whoever compares a few of them would open it each time.
  it('leaves open how Pug knows', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8))
    shown('a_done', 'open')
    await mount()
    await press('B done')
    expect(window.location.search).toBe('?open=b_done')
    expect(button('Hide how Pug knows').getAttribute('aria-expanded')).toBe('true')
  })

  it('leaves a list open that it was in', async () => {
    haveIdeas(...[60n, 50n, 40n, 30n, 20n, 10n].map(count => flat(`did_${count}`, count)))
    await mount()
    await press('1 more')
    await press('Did 10')
    expect(large().textContent).toBe('Did 10')
    expect(button('Show fewer')).toBeTruthy()
  })
})

// Each list is about one thing, so the next one begins as it always does.
it('is closed again for another choice', async () => {
  have(CALL)
  haveIdeas(
    ...[60n, 50n, 40n, 30n, 20n, 10n].map(count => flat(`did_${count}`, count)),
    flat('help_read', 50n, Verdict.NO_DIFFERENCE, TO_CALL),
  )
  await mount()
  await press('1 more')
  await press('Call us')
  await press('People coming back')
  await waitFor(() => expect(button('1 more')).toBeTruthy())
})

it('has an idea of your own below them, for who may write one', async () => {
  haveIdeas(worth('a_done', 9))
  await mount()
  expect(screen.getByText('Have an idea of your own?')).toBeTruthy()
  await press('Let Pug test it')
  expect(large().textContent).toBe('What do you think brings people back?')
  expect(screen.queryByText('Have an idea of your own?')).toBeNull()
})

it('offers none to who may only look', async () => {
  haveIdeas(worth('a_done', 9), worth('b_done', 8))
  await mount(inAcme(OrgRole.VIEWER))
  expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
    'People coming back',
    'How does Pug know?',
    'B done',
  ])
})

describe('on a page that a browser has translated', () => {
  it('says how many more there are', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8), worth('c_done', 7), worth('d_done', 6))
    await mount()
    const more = button('1 more')
    translatePage(document.body)
    fireEvent.click(more)
    expect(more.textContent).toBe('Show fewer')
  })

  it('has nothing that is also worth trying once what is large is not', async () => {
    haveIdeas(worth('a_done', 9), worth('b_done', 8), flat('help_read', 50n))
    await mount()
    translatePage(document.body)
    await press('Help read')
    expect(namesIn('Worth trying')).toEqual(['A done', 'B done'])
  })

  it('speaks of one thing once there is no other', async () => {
    haveIdeas(flat('help_read', 50n), flat('tour_seen', 40n))
    const store = await mount()
    translatePage(document.body)
    haveIdeas(flat('help_read', 50n))
    await act(async () => store.set(loadIdeasAtom))
    expect(
      inList('Not worth pushing').getByText("People who do this don't come back more often than similar people."),
    ).toBeTruthy()
  })
})
