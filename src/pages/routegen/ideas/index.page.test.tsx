import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { pageEvent } from '@/test/goal-events'
import { answer, CALL, globex, HEADERS, have, held, inAcme, PRICING } from '@/test/goals'
import { goalsRPC } from '@/test/goals-rpc'
import {
  at,
  comparison,
  EXPORTED,
  haveIdeas,
  INVITED,
  idea,
  ideasAnswer,
  mount,
  reaching,
  test,
  UNTESTED,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { named } from '@/test/sentence'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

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

const NOW = new Date('2026-09-21T12:00:00Z')
const READ = idea({
  id: 'i6',
  displayName: 'Read the prices',
  event: pageEvent('/pricing', '/pricing/'),
  outcome: reaching(CALL.event as NonNullable<typeof CALL.event>),
  test: test(Verdict.NO_DIFFERENCE, {
    comparison: comparison({ reachedShare: 0.066, othersReachedShare: 0.06, restReachedShare: 0.05 }),
    arrivalCount: 84n,
    reachedCount: 6n,
  }),
})

const section = (name: string) => within(screen.getByRole('region', { name: named(name) }))
const heads = (name: string) =>
  section(name)
    .queryAllByRole('columnheader')
    .map(({ textContent }) => textContent)
// What a row says without what it does, a line for each cell.
const rows = (name: string) =>
  section(name)
    .getAllByRole('row')
    .slice(1)
    .map(row =>
      within(row)
        .getAllByRole('cell')
        .slice(0, 4)
        .map(({ textContent }) => textContent),
    )

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(NOW)
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
})
afterEach(() => void vi.useRealTimers())

describe('the list', () => {
  it('says for each idea what was found, what holds up first', async () => {
    haveIdeas(WAITING, EXPORTED, INVITED)
    await mount()

    expect(screen.getByRole('heading', { name: 'Ideas' })).toBeTruthy()
    const name = 'Coming back in the second week'
    expect(heads(name)).toEqual(['On the first day', 'Did it', 'Others like them'])
    expect(section(name).getAllByText('22 of 100 new people do')[0]).toBeTruthy()
    expect(rows(name)).toEqual([
      ['friend_invited', '34%', '27%', 'Holds up34%, against 27% of others like them'],
      ['report_exported', '40%', '38%', 'Only shows who is keen40%, against 38% of others like them'],
      [
        'theme_changed',
        '',
        '',
        "Needs more people120 people did it so far, it takes about 400. That's more than a year at this pace.",
      ],
    ])
  })

  it('puts the ideas about a goal under its name, with visits in place of people', async () => {
    have(PRICING, CALL)
    haveIdeas(READ, INVITED)
    await mount()

    expect(
      screen
        .getAllByRole('region')
        .map(each => each.getAttribute('aria-labelledby') && within(each).getAllByRole('columnheader')[0].textContent),
    ).toEqual(['On the first day', 'Earlier that day'])
    const name = 'Call us, on the same day'
    expect(section(name).getAllByText('6 of 84 visits so far')[0]).toBeTruthy()
    expect(rows(name)).toEqual([
      ['Read the pricesOpened /pricing', '6.6%', '6.0%', 'Makes no difference6.6%, against 6.0% of others like them'],
    ])
  })

  // Beside the note that Pug can't recognize anybody here, it would read as if nobody had come.
  it('says that nobody came where no note does', async () => {
    const nobody = { arrivalCount: 0n, reachedCount: 0n, firstArrivalTime: undefined }
    haveIdeas(
      idea({ ...WAITING, test: test(Verdict.NEEDS_MORE_PEOPLE, { ...nobody, cookielessCount: 40n }) }),
      idea({ ...READ, outcome: reaching({ kind: 'paid' }), test: test(Verdict.NEEDS_MORE_PEOPLE, nobody) }),
    )
    await mount()
    expect(screen.getByText(/visitors haven't accepted cookies/)).toBeTruthy()
    expect(section('Coming back in the second week').queryByText(/new people/)).toBeNull()
    expect(section('paid, on the same day').getAllByText('0 of 0 visits so far')[0]).toBeTruthy()
  })

  it('has no columns for numbers that no row has', async () => {
    haveIdeas(WAITING, UNTESTED)
    await mount()
    expect(heads('Coming back in the second week')).toEqual(['On the first day'])
  })

  // A page translator would make them words that nobody here has seen.
  it("keeps the project's own words as they are", async () => {
    have(CALL)
    haveIdeas(READ, idea({ ...EXPORTED, outcome: reaching({ kind: 'paid' }) }))
    await mount()
    for (const words of ['Read the prices', '/pricing', 'Call us', 'report_exported', 'paid']) {
      expect(screen.getAllByText(words)[0].closest('[translate="no"]')).toBeTruthy()
    }
  })

  // Whatever outcome a newer server adds has no place here, and its ideas would stand under a wrong heading.
  it('has an idea of each kind it knows, and no empty section', async () => {
    haveIdeas(idea({ id: 'x', event: { kind: 'walked' }, outcome: {} }))
    await mount()
    expect(screen.queryAllByRole('region')).toEqual([])
  })
})

describe('before there is a list', () => {
  it('never says there are no ideas before the answer', async () => {
    const list = held()
    ideasRPC.list.mockReturnValue(list.call)
    await mount()
    expect(screen.getByText('Loading')).toBeTruthy()
    expect(screen.queryByText(/No ideas yet/)).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New idea' }).disabled).toBe(true)

    await list.land(ideasAnswer([]))

    expect(screen.queryByText('Loading')).toBeNull()
    expect(screen.getByText('No ideas yet.')).toBeTruthy()
    expect(
      screen.getByText(
        'Write down what you think brings people back, and Pug tests it on people who were here already.',
      ),
    ).toBeTruthy()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New idea' }).disabled).toBe(false)
  })

  // Or its heading would change from the event to the goal's name.
  it('waits for the names of the goals', async () => {
    const goals = held()
    goalsRPC.list.mockReturnValue(goals.call)
    haveIdeas(READ)
    await mount()
    expect(screen.queryByRole('region')).toBeNull()

    await goals.land(answer([CALL]))
    expect(section('Call us, on the same day')).toBeTruthy()
  })

  it('goes without the goals when they cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    goalsRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    haveIdeas(READ)
    await mount()
    expect(section('Book a call, on the same day')).toBeTruthy()
  })

  it('says that it could not load, and tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await mount()
    expect(screen.getByText("Couldn't load the ideas")).toBeTruthy()
    expect(screen.queryByText(/No ideas yet/)).toBeNull()

    haveIdeas(INVITED)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(screen.getByText('friend_invited')).toBeTruthy()
    expect(screen.queryByText("Couldn't load the ideas")).toBeNull()
  })

  // A lost connection keeps the goals away as well, and they name what the ideas are about.
  it('tries the goals again too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const down = new ConnectError('down', Code.Unavailable)
    ideasRPC.list.mockRejectedValue(down)
    goalsRPC.list.mockRejectedValue(down)
    await mount()

    haveIdeas(READ)
    have(CALL)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(section('Call us, on the same day')).toBeTruthy()
  })

  it('says that this server has no ideas', async () => {
    ideasRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    await mount()
    expect(screen.getByText("This Pug server doesn't have ideas yet.")).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'New idea' })).toBeNull()
    expect(screen.queryByText('Loading')).toBeNull()
  })

  it("starts again in another project, without the last one's ideas", async () => {
    haveIdeas(INVITED)
    const store = await mount()
    const list = held()
    ideasRPC.list.mockReturnValue(list.call)
    await act(async () => store.set(activeProjectAtom, globex))
    expect(screen.queryByText('friend_invited')).toBeNull()

    await list.land(ideasAnswer([EXPORTED]))
    expect(ideasRPC.list).toHaveBeenLastCalledWith({}, { headers: { 'x-project-id': 'p2' } })
    expect(screen.getByText('report_exported')).toBeTruthy()
  })
})

describe('who may only look', () => {
  it('reads everything, and is offered nothing that is refused', async () => {
    haveIdeas(INVITED, UNTESTED)
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText('Holds up')).toBeTruthy()
    expect(screen.getByText('Not tested yet')).toBeTruthy()
    fireEvent.click(screen.getByText('friend_invited'))
    // Its rows still open.
    expect(screen.getAllByRole('button').map(({ textContent }) => textContent)).toEqual([
      'friend_invited',
      'tour_finished',
    ])
  })

  it('is not told to write one', async () => {
    haveIdeas()
    await mount(inAcme(OrgRole.VIEWER))
    expect(screen.getByText('No ideas yet.')).toBeTruthy()
    expect(screen.queryByText(/Write down/)).toBeNull()
  })
})

it('says once at the top what keeps ideas from an answer', async () => {
  const init = { arrivalCount: 0n, reachedCount: 0n, countingStartTime: at('2026-09-12') }
  const waiting = (id: string) => idea({ id, event: { kind: id }, test: test(Verdict.NEEDS_MORE_PEOPLE, init) })
  haveIdeas(waiting('a'), waiting('b'))
  await mount()
  expect(screen.getAllByText(/^Pug is new here/)).toHaveLength(1)
  expect(screen.getAllByText("Can't be tested yet")).toHaveLength(2)
  expect(screen.queryByText('Needs more people')).toBeNull()
})

it('says the same of an older test, now that the first visitors have accepted cookies', async () => {
  const waiting = (id: string, init: Parameters<typeof test>[1]) =>
    idea({ id, event: { kind: id }, test: test(Verdict.NEEDS_MORE_PEOPLE, { arrivalCount: 0n, ...init }) })
  haveIdeas(
    waiting('a', { cookielessCount: 900n, testTime: at('2026-09-19') }),
    waiting('b', { countingStartTime: at('2026-09-20') }),
  )
  await mount()
  expect(screen.getByText(/^Pug is new here/)).toBeTruthy()
  expect(screen.getAllByText("Can't be tested yet")).toHaveLength(2)
})

// Its numbers are from a day on which nobody could count, and stay that until the next test.
it('says of a test that it came too early once the first ones count', async () => {
  vi.setSystemTime(new Date('2026-09-28T12:00:00Z'))
  const init = { arrivalCount: 0n, countingStartTime: at('2026-09-12'), testTime: at('2026-09-26') }
  haveIdeas(idea({ id: 'a', event: { kind: 'a' }, test: test(Verdict.NEEDS_MORE_PEOPLE, init) }))
  await mount()
  expect(screen.getByText('Tested too early')).toBeTruthy()
  expect(screen.getByText(/can be tested from Sep 27 on/)).toBeTruthy()
  expect(screen.queryByText(/Nobody with their second week behind them/)).toBeNull()
})

it('marks all of its text, and none of the customer', async () => {
  speakTestLanguage()
  have(CALL, PRICING)
  haveIdeas(
    idea({
      ...INVITED,
      test: test(Verdict.HOLDS_UP, {
        comparison: comparison({
          reachedShare: 0.34,
          othersReachedShare: 0.27,
          restReachedShare: 0.19,
          months: [
            { month: '2026-07', reachedShare: 0.35, othersReachedShare: 0.28 },
            { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 },
          ],
          systems: [
            { system: 'Android', verdict: Verdict.HOLDS_UP },
            { system: 'Windows', verdict: Verdict.NEEDS_MORE_PEOPLE },
          ],
        }),
        laterComparison: { didCount: 64n, neededCount: 400n },
      }),
    }),
    READ,
    WAITING,
    UNTESTED,
  )
  window.history.replaceState(null, '', '/p/p1/ideas?open=i1,i6,i3,i4')
  await mount()

  expect(screen.getByText(wide('Holds up'))).toBeTruthy()
  expect(screen.getAllByText(wide('Rename'))).toHaveLength(4)
  expect(unmarkedTexts()).toEqual([])
})

it('asks for both lists once, in its project', async () => {
  haveIdeas(INVITED)
  await mount()
  expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
  expect(goalsRPC.list).toHaveBeenCalledOnce()
})
