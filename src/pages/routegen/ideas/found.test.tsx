import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeleteResponseSchema, GetResponseSchema, type Idea, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { have, held } from '@/test/goals'
import {
  at,
  comparison,
  haveEvents,
  haveIdeas,
  haveSearches,
  INVITED,
  idea,
  inLarge,
  large,
  mount,
  SHARES,
  search,
  searchesAnswer,
  shown,
  test,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { loadIdeasAtom } from './ideas.atoms'
import { loadSearchesAtom } from './searches.atoms'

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

// What pug tried by itself, tested three days ago, as in the last search.
const TESTED = { testTime: at('2026-09-18'), comparisonTime: at('2026-09-18') }
const found = (kind: string, verdict = Verdict.HOLDS_UP, more: Partial<Idea> = {}) =>
  idea({
    id: kind,
    event: { kind },
    createTime: at('2026-09-04'),
    test: test(verdict, { ...TESTED, didCount: SHARES.didCount, comparison: SHARES }),
    ...more,
  })
const PLAYED = found('video_played')
const MONTHS = [
  { month: '2026-07', reachedShare: 0.35, othersReachedShare: 0.28 },
  { month: '2026-08', reachedShare: 0.33, othersReachedShare: 0.26 },
]
// The same with what a search leaves out.
const whole = (each: Idea) =>
  idea({
    ...each,
    test: test(Verdict.HOLDS_UP, {
      ...TESTED,
      didCount: SHARES.didCount,
      comparison: comparison({ ...SHARES, months: MONTHS }),
    }),
  })
const answer = (each: Idea) => create(GetResponseSchema, { idea: whole(each) })

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const press = (name: string) => act(async () => fireEvent.click(button(name)))
const buttons = () =>
  inLarge()
    .getAllByRole('button')
    .map(({ textContent }) => textContent)

beforeEach(() => {
  vi.resetAllMocks()
  vi.setSystemTime(new Date('2026-09-21T12:00:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  localStorage.clear()
  window.history.replaceState(null, '', '/p/p1/ideas')
  have()
  haveEvents()
  haveIdeas()
  haveSearches(search({ finds: [PLAYED, found('help_read', Verdict.NO_DIFFERENCE)], triedCount: 48n }))
  ideasRPC.get.mockResolvedValue(answer(PLAYED))
})
afterEach(() => void vi.useRealTimers())

describe('what pug found by itself', () => {
  it('stands large as an idea does', async () => {
    await mount()
    expect(large().textContent).toBe('Video played')
    expect(inLarge().getByText('Try this next: get more new visitors to do this')).toBeTruthy()
    expect(inLarge().getByText('45 of 100 do it now.')).toBeTruthy()
    expect(buttons()).toEqual(['How does Pug know?'])
  })

  // It is nobody's, so there is nothing to rename, to delete or to test.
  it('says how many things pug tried, and can only be set as a goal', async () => {
    await mount()
    await press('How does Pug know?')
    expect(inLarge().getByText('Pug tried this by itself, along with 47 other things.')).toBeTruthy()
    expect(buttons()).toEqual(['Hide how Pug knows', 'Set as goal'])
  })

  it('has nothing else to say where that was all', async () => {
    haveSearches(search({ finds: [PLAYED], triedCount: 1n }))
    await mount()
    await press('How does Pug know?')
    expect(inLarge().getByText('Pug tried this by itself.')).toBeTruthy()
  })

  it('counts what somebody has written down since', async () => {
    haveIdeas(INVITED)
    haveSearches(search({ finds: [PLAYED], triedCount: 1n }))
    shown('video_played', 'open')
    await mount()
    expect(inLarge().getByText('Pug tried this by itself, along with 1 other thing.')).toBeTruthy()
  })

  // Somebody thought of that one, and pug is no better at it than they are.
  it('says nothing of it in an idea of somebody', async () => {
    haveIdeas(INVITED)
    shown('i1', 'open')
    await mount()
    expect(inLarge().queryByText(/^Pug tried this by itself/)).toBeNull()
    expect(buttons()).toContain('Rename')
    expect(ideasRPC.get).not.toHaveBeenCalled()
  })

  // Pug looks once a week, so its numbers are older than an idea's on most days.
  it('has no test of its own to offer, however old the last one is', async () => {
    vi.setSystemTime(new Date('2026-09-24T12:00:00Z'))
    shown('video_played', 'open')
    await mount()
    expect(screen.queryByRole('button', { name: 'Test again' })).toBeNull()
    expect(screen.queryByText(/^Pug hasn't tested ideas at night lately/)).toBeNull()
  })

  it('waits for more people without a button too', async () => {
    const few = test(Verdict.NEEDS_MORE_PEOPLE, { ...TESTED, comparison: { didCount: 120n, neededCount: 900n } })
    haveSearches(search({ finds: [found('tour_taken', undefined, { test: few })] }))
    shown('tour_taken')
    await mount()
    expect(inLarge().getByText(/^120 people did it so far, it takes about 900/)).toBeTruthy()
    expect(buttons()).toEqual(['More about this'])
  })

  it('has none to offer either where the last one came too early', async () => {
    vi.setSystemTime(new Date('2026-09-28T12:00:00Z'))
    const early = test(Verdict.NEEDS_MORE_PEOPLE, { ...TESTED, arrivalCount: 0n, countingStartTime: at('2026-09-12') })
    haveSearches(search({ finds: [found('tour_taken', undefined, { test: early })] }))
    shown('tour_taken')
    await mount()
    expect(inLarge().getByText('Tested too early')).toBeTruthy()
    expect(buttons()).toEqual(['More about this'])
  })
})

describe('everything about it', () => {
  const months = () => screen.queryByRole('table', { name: 'Month by month' })
  const FAILED = "Couldn't load everything about this"

  it('is asked for as soon as it stands large, and is there once somebody opens it', async () => {
    await mount()
    expect(ideasRPC.get).toHaveBeenCalledOnce()
    expect(ideasRPC.get.mock.calls[0][0]).toEqual({ id: 'video_played' })

    await press('How does Pug know?')
    expect(within(months() as HTMLElement).getAllByRole('row')).toHaveLength(3)
  })

  it('leaves room until it is there, and nothing that would move', async () => {
    const asked = held()
    ideasRPC.get.mockReturnValue(asked.call)
    await mount()
    await press('How does Pug know?')
    expect(inLarge().getByText('Loading')).toBeTruthy()
    expect(inLarge().queryByText(/^Of those who did this/)).toBeNull()
    expect(inLarge().queryByRole('button', { name: 'Set as goal' })).toBeNull()

    await asked.land(answer(PLAYED))
    expect(inLarge().queryByText('Loading')).toBeNull()
    expect(inLarge().getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
    expect(months()).toBeTruthy()
  })

  // The sentences are in the search already.
  it('has what is known where the rest fails, and asks again', async () => {
    ideasRPC.get.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await mount()
    await press('How does Pug know?')
    expect(inLarge().getByText("Couldn't load everything about this")).toBeTruthy()
    expect(inLarge().getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
    expect(months()).toBeNull()

    const again = held()
    ideasRPC.get.mockReturnValue(again.call)
    await press('Retry')
    // It stays, with the focus on its button.
    expect(button('Retry').getAttribute('aria-disabled')).toBe('true')
    expect(inLarge().getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
    await again.land(answer(PLAYED))
    expect(months()).toBeTruthy()
    expect(inLarge().queryByText("Couldn't load everything about this")).toBeNull()
  })

  it('belongs to the one that was asked for', async () => {
    const first = held()
    ideasRPC.get.mockReturnValueOnce(first.call)
    haveSearches(search({ finds: [PLAYED, found('tour_taken')], triedCount: 2n }))
    shown('video_played', 'open')
    await mount()
    ideasRPC.get.mockResolvedValue(create(GetResponseSchema, { idea: found('tour_taken') }))
    await press('Tour taken')
    await first.land(answer(PLAYED))

    expect(large().textContent).toBe('Tour taken')
    expect(months()).toBeNull()
    await press('Video played')
    expect(months()).toBeTruthy()
    // It was there already.
    expect(ideasRPC.get).toHaveBeenCalledTimes(2)
  })

  // The page can be open since before that, and pug doesn't say of it what it said then.
  describe('after another search', () => {
    const LATER = { testTime: at('2026-09-25'), comparisonTime: at('2026-09-25') }
    const SINCE = found('video_played', undefined, {
      test: test(Verdict.NO_DIFFERENCE, {
        ...LATER,
        didCount: SHARES.didCount,
        comparison: comparison({ ...SHARES, reachedShare: 0.28, months: MONTHS }),
      }),
    })
    const AGAIN = search({ finds: [SINCE], searchTime: LATER.testTime })
    const searchedAgain = () => haveSearches(AGAIN)
    const answersSince = () => ideasRPC.get.mockResolvedValue(create(GetResponseSchema, { idea: SINCE }))
    const down = new ConnectError('down', Code.Unavailable)
    beforeEach(() => {
      vi.setSystemTime(new Date('2026-09-26T12:00:00Z'))
      shown('video_played', 'open')
    })

    it('comes with all that this says of it', async () => {
      answersSince()
      const again = held()
      ideasRPC.listSearches
        .mockResolvedValueOnce(searchesAnswer([search({ finds: [PLAYED] })]))
        .mockReturnValueOnce(again.call)
      await mount()
      expect(inLarge().getByText('Try this next: get more new visitors to do this')).toBeTruthy()
      expect(inLarge().getByText('Loading')).toBeTruthy()

      await again.land(searchesAnswer([AGAIN]))
      expect(inLarge().getByText('Not worth pushing')).toBeTruthy()
      expect(inLarge().getByText(/^Of those who did this, 28% came back/)).toBeTruthy()
      expect(months()).toBeTruthy()
      expect(ideasRPC.get).toHaveBeenCalledOnce()
    })

    // From a copy of the database that is behind. Asking that again and again wouldn't help it.
    it('has failed where that is not there yet, and comes with the next try', async () => {
      answersSince()
      ideasRPC.listSearches.mockImplementation(async () => searchesAnswer([search({ finds: [found('video_played')] })]))
      await mount()
      expect(inLarge().getByText(FAILED)).toBeTruthy()
      expect(inLarge().getByText(/^Of those who did this, 34% came back/)).toBeTruthy()
      expect(ideasRPC.get).toHaveBeenCalledOnce()
      expect(ideasRPC.listSearches).toHaveBeenCalledTimes(2)

      searchedAgain()
      await press('Retry')
      expect(inLarge().queryByText(FAILED)).toBeNull()
      expect(inLarge().getByText(/^Of those who did this, 28% came back/)).toBeTruthy()
      expect(months()).toBeTruthy()
    })

    it('has not failed because it had before', async () => {
      ideasRPC.get.mockRejectedValueOnce(down)
      const store = await mount()
      expect(inLarge().getByText(FAILED)).toBeTruthy()

      ideasRPC.get.mockReturnValue(held().call)
      searchedAgain()
      await act(async () => store.set(loadSearchesAtom))
      expect(inLarge().queryByText(FAILED)).toBeNull()
      expect(inLarge().getByText('Loading')).toBeTruthy()
    })

    it('waits for its own answer, whatever comes of the one before', async () => {
      const before = held()
      ideasRPC.get.mockReturnValueOnce(before.call)
      const store = await mount()
      const again = held()
      ideasRPC.get.mockReturnValueOnce(again.call)
      searchedAgain()
      await act(async () => store.set(loadSearchesAtom))
      await before.fail(down)
      expect(inLarge().queryByText(FAILED)).toBeNull()
      expect(inLarge().getByText('Loading')).toBeTruthy()

      await again.fail(down)
      expect(inLarge().getByText(FAILED)).toBeTruthy()
      expect(button('Retry').getAttribute('aria-disabled')).not.toBe('true')
    })

    // Nobody would ask again, and it would be loading without end.
    it('has still failed where the one before is answered after that', async () => {
      const before = held()
      ideasRPC.get.mockReturnValueOnce(before.call).mockRejectedValueOnce(down)
      const store = await mount()
      searchedAgain()
      await act(async () => store.set(loadSearchesAtom))
      expect(inLarge().getByText(FAILED)).toBeTruthy()

      await before.land(create(GetResponseSchema, { idea: whole(PLAYED) }))
      expect(inLarge().getByText(FAILED)).toBeTruthy()
      expect(inLarge().queryByText('Loading')).toBeNull()
    })
  })
})

// It keeps its id then. The page can still have it among what pug found, from before.
describe('what somebody has written down meanwhile', () => {
  beforeEach(() => {
    haveIdeas(idea({ ...whole(PLAYED), displayName: 'Watched the video' }))
    shown('video_played', 'open')
  })

  it('is an idea of the project', async () => {
    await mount()
    expect(large().textContent).toBe('Watched the video')
    expect(buttons()).toContain('Delete')
    expect(screen.queryByText('Video played')).toBeNull()
  })

  it('has the name that it was given, though pug had told everything about it before', async () => {
    haveIdeas()
    const store = await mount()
    expect(large().textContent).toBe('Video played')
    haveIdeas(idea({ ...whole(PLAYED), displayName: 'Watched the video' }))
    await act(async () => store.set(loadIdeasAtom))
    await press('Rename')
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' }).value).toBe('Watched the video')
  })

  // Pug doesn't have it any more until its next search.
  it('is gone once it is deleted', async () => {
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    await mount()
    haveIdeas()
    haveSearches(search({ finds: [found('help_read', Verdict.NO_DIFFERENCE)] }))
    await press('Delete')
    await press('Delete?')
    expect(large().textContent).not.toBe('Watched the video')
    expect(screen.queryByText('Video played')).toBeNull()
    expect(screen.getByText('Help read')).toBeTruthy()
  })
})
