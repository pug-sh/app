import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Idea,
  StartTryResponseSchema,
  StopTryResponseSchema,
  type Try,
  TryResult,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { CALL, globex, HEADERS, held, inAcme } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import { at, attempt, EXPORTED, haveIdeas, haveSearches, INVITED, idea, reaching, search, WAITING } from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { refusedBecause } from '@/test/rpc-errors'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { loadSearchesAtom, searchesAtom } from './searches.atoms'
import { runningTry, turnsFor } from './tries'
import { pressesAtom, pressOf, startTryAtom, stopTryAtom } from './tries.atoms'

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

const NOW = attempt({ id: 'now', startTime: at('2026-09-21') })
const THEIRS = attempt({ id: 'theirs' })
const withTries = (each: Idea, ...tries: Try[]) => idea({ ...each, tries })
const started = (each: Idea, ...tries: Try[]) =>
  create(StartTryResponseSchema, { idea: withTries(each, ...(tries.length > 0 ? tries : [NOW])) })
const stopped = (each: Idea, ...tries: Try[]) => create(StopTryResponseSchema, { idea: withTries(each, ...tries) })

const loaded = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  const store = inAcme()
  await store.set(loadIdeasAtom)
  ideasRPC.list.mockClear()
  return store
}
type Store = Awaited<ReturnType<typeof loaded>>
const ideasIn = (store: Store) => store.get(ideasAtom)?.ideas ?? []
// What runs, as the names of the ideas.
const running = (store: Store) => ideasIn(store).flatMap(each => (runningTry(each) ? [each.id] : []))
const pressed = (store: Store, each: Idea) => pressOf(store.get(pressesAtom), each.id, turnsFor(each, ideasIn(store)))
// No answer of the list from now on, so that it can't be what shows the change.
const holdList = () => void ideasRPC.list.mockImplementation(() => held().call)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('beginning to try an idea', () => {
  it('shows it before the list is read again', async () => {
    const store = await loaded(INVITED, EXPORTED)
    holdList()
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const starting = store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
    expect(ideasRPC.list).not.toHaveBeenCalled()
    expect(pressed(store, INVITED)).toEqual({ is: 'starting' })
    expect(running(store)).toEqual([])

    await answer.land(started(INVITED))
    await starting
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toBeUndefined()
    expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'ideas.try', featureName: 'Try an idea' })
  })

  it('is asked for once, however often it is pressed', async () => {
    const store = await loaded(INVITED)
    ideasRPC.startTry.mockReturnValue(held().call)
    void store.set(startTryAtom, INVITED)
    void store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).toHaveBeenCalledOnce()
  })

  // The server ends that one, and two of them would seem to run until the list comes.
  it('names and ends what was tried for the same, and nothing else', async () => {
    const other = withTries(EXPORTED, attempt({ id: 'other' }))
    const forCall = withTries(idea({ ...WAITING, outcome: reaching(CALL.event ?? {}) }), attempt({ id: 'call' }))
    const store = await loaded(INVITED, other, forCall)
    holdList()
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED, 'other')

    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1', replacedTryId: 'other' }, HEADERS)
    expect(running(store)).toEqual(['i1', 'i3'])
    expect(ideasIn(store)[1].tries[0].endTime).toEqual(NOW.startTime)
    // What the page has read already is never changed in its place.
    expect(other.tries[0].endTime).toBeUndefined()
  })

  // More has become of that one than of this one, which says nothing about what the list knows of this one.
  it('shows it beside something that was tried twice before', async () => {
    const ended = [attempt({ id: 'a', endTime: at('2026-09-10') }), attempt({ id: 'b', endTime: at('2026-09-05') })]
    const store = await loaded(INVITED, withTries(EXPORTED, ...ended))
    holdList()
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED)
    expect(running(store)).toEqual(['i1'])
  })

  it('makes an idea of what pug had found', async () => {
    const store = await loaded(EXPORTED)
    holdList()
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED)
    expect(ideasIn(store).map(({ id }) => id)).toEqual(['i1', 'i2'])
    expect(running(store)).toEqual(['i1'])
  })

  // The list can come in behind an answer that it knows more of.
  it.each<[string, Idea[], string[], string]>([
    ['ended it', [withTries(INVITED, attempt({ ...NOW, endTime: at('2026-09-22') })), EXPORTED], [], '2026-09-22'],
    [
      'begun something else',
      [
        withTries(INVITED, attempt({ ...NOW, endTime: at('2026-09-22') })),
        withTries(EXPORTED, attempt({ id: 'theirs', startTime: at('2026-09-22') })),
      ],
      ['i2'],
      '2026-09-22',
    ],
  ])('keeps a later list, which knows that a colleague has %s since', async (_, since, runs, end) => {
    const store = await loaded(INVITED, EXPORTED)
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const starting = store.set(startTryAtom, INVITED)
    haveIdeas(...since)
    await store.set(loadIdeasAtom)
    holdList()
    await answer.land(started(INVITED))
    await starting
    expect(running(store)).toEqual(runs)
    expect(ideasIn(store)[0].tries[0].endTime).toEqual(at(end))
  })

  // The page was from before, and the server has refused to end that one.
  describe('where something else runs than the page shows', () => {
    const refused = refusedBecause('IDEA_TRY_RUNNING', Code.Aborted)
    // What the list says by then.
    const refuse = (...ideas: Idea[]) =>
      ideasRPC.startTry.mockImplementationOnce(async () => {
        haveIdeas(...ideas)
        throw refused
      })

    it('says so once the list has come, and knows of it from then on', async () => {
      const store = await loaded(INVITED, EXPORTED)
      refuse(INVITED, withTries(EXPORTED, THEIRS))
      await store.set(startTryAtom, INVITED)
      expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
      expect(running(store)).toEqual(['i2'])
      expect(pressed(store, INVITED)).toMatchObject({ is: 'late' })
      expect(trackFeature).not.toHaveBeenCalled()

      // It is over with that one.
      haveIdeas(INVITED, withTries(EXPORTED, attempt({ ...THEIRS, endTime: at('2026-09-22') })))
      await store.set(loadIdeasAtom)
      expect(pressed(store, INVITED)).toBeUndefined()
    })

    it('has nothing to say where it is this very one by then', async () => {
      const store = await loaded(INVITED, EXPORTED)
      refuse(withTries(INVITED, THEIRS), EXPORTED)
      await store.set(startTryAtom, INVITED)
      expect(running(store)).toEqual(['i1'])
      expect(pressed(store, INVITED)).toBeUndefined()
    })

    it('has failed where nobody can say what runs', async () => {
      const store = await loaded(INVITED, EXPORTED)
      ideasRPC.startTry.mockRejectedValue(refused)
      ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
      await store.set(startTryAtom, INVITED)
      expect(pressed(store, INVITED)).toMatchObject({ is: 'failed', error: refused })
    })

    // The other project's ideas come back too, and one of them can run.
    it('takes nothing for it from a project that was opened meanwhile', async () => {
      const store = await loaded(INVITED)
      const answer = held()
      ideasRPC.startTry.mockReturnValue(answer.call)
      const starting = store.set(startTryAtom, INVITED)
      store.set(activeProjectAtom, globex)
      haveIdeas(withTries(EXPORTED, THEIRS))
      await store.set(loadIdeasAtom)
      ideasRPC.list.mockClear()
      await answer.fail(refused)
      await starting
      expect(ideasRPC.list).not.toHaveBeenCalled()
      expect(store.get(pressesAtom).get('i1')).toMatchObject({ is: 'failed' })
    })
  })

  describe('that fails', () => {
    const slow = refusedBecause('QUERY_TOO_SLOW', Code.ResourceExhausted)

    it('says so until something else runs', async () => {
      const store = await loaded(INVITED, EXPORTED)
      ideasRPC.startTry.mockRejectedValue(slow)
      await store.set(startTryAtom, INVITED)
      expect(pressed(store, INVITED)).toMatchObject({ is: 'failed', error: slow })
      expect(trackFeature).not.toHaveBeenCalled()

      // It doesn't come back either, once that has ended.
      for (const theirs of [THEIRS, attempt({ ...THEIRS, endTime: at('2026-09-22') })]) {
        haveIdeas(INVITED, withTries(EXPORTED, theirs))
        await store.set(loadIdeasAtom)
        expect(pressed(store, INVITED)).toBeUndefined()
      }
    })

    it('says so until the next press, and not of one whose answer is still to come', async () => {
      const forCall = idea({ ...WAITING, outcome: reaching(CALL.event ?? {}) })
      const store = await loaded(INVITED, EXPORTED, forCall)
      const answer = held()
      ideasRPC.startTry.mockReturnValueOnce(answer.call).mockRejectedValue(slow)
      const starting = store.set(startTryAtom, forCall)
      await store.set(startTryAtom, INVITED)
      await store.set(startTryAtom, EXPORTED)
      expect([INVITED, EXPORTED, forCall].map(each => pressed(store, each)?.is)).toEqual([
        undefined,
        'failed',
        'starting',
      ])
      await answer.land(started(forCall))
      await starting
      expect(pressed(store, EXPORTED)).toMatchObject({ is: 'failed' })
    })

    // The answer got lost on its way, and the list knows better.
    it('says nothing where it has begun all the same', async () => {
      const store = await loaded(INVITED)
      ideasRPC.startTry.mockImplementation(async () => {
        haveIdeas(withTries(INVITED, NOW))
        throw new ConnectError('lost', Code.Unavailable)
      })
      await store.set(startTryAtom, INVITED)
      await vi.waitFor(() => expect(running(store)).toEqual(['i1']))
      expect(pressed(store, INVITED)).toBeUndefined()
    })

    it('throws where there is no such idea any more, and takes it out of what pug had found', async () => {
      const store = await loaded(EXPORTED)
      haveSearches(search({ finds: [INVITED] }))
      await store.set(loadSearchesAtom)
      ideasRPC.listSearches.mockReturnValue(held().call)
      const gone = refusedBecause('IDEA_NOT_FOUND', Code.NotFound)
      ideasRPC.startTry.mockRejectedValue(gone)
      await expect(store.set(startTryAtom, INVITED)).rejects.toBe(gone)
      expect(store.get(searchesAtom)?.searches[0].finds).toEqual([])
      expect(store.get(pressesAtom).size).toBe(0)
    })
  })

  it('leaves the project alone that was opened meanwhile', async () => {
    const store = await loaded(INVITED)
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const starting = store.set(startTryAtom, INVITED)
    await vi.waitFor(() => expect(ideasRPC.startTry).toHaveBeenCalled())
    store.set(activeProjectAtom, globex)
    haveIdeas(EXPORTED)
    await store.set(loadIdeasAtom)
    ideasRPC.list.mockClear()
    await answer.land(started(INVITED))
    await starting
    expect(ideasIn(store).map(({ id }) => id)).toEqual(['i2'])
    expect(ideasRPC.list).not.toHaveBeenCalled()
  })
})

describe('ending a try', () => {
  const TRIED = withTries(INVITED, THEIRS)
  const ENDED = attempt({ ...THEIRS, endTime: at('2026-09-21') })

  it('names the one that the page shows, and shows what came back', async () => {
    const store = await loaded(TRIED)
    ideasRPC.list.mockReturnValue(held().call)
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    const stopping = store.set(stopTryAtom, TRIED, THEIRS)
    expect(ideasRPC.stopTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1', tryId: 'theirs' }, HEADERS)
    expect(pressed(store, INVITED)).toEqual({ is: 'stopping' })
    await store.set(stopTryAtom, TRIED, THEIRS)
    expect(ideasRPC.stopTry).toHaveBeenCalledOnce()

    await answer.land(stopped(INVITED, ENDED))
    expect(await stopping).toBe(true)
    expect(running(store)).toEqual([])
    expect(ideasIn(store)[0].tries[0].endTime).toEqual(ENDED.endTime)
    expect(pressed(store, INVITED)).toBeUndefined()
  })

  it('counts whether there was an answer', async () => {
    const answered = attempt({ ...THEIRS, result: TryResult.WORKS, verdict: Verdict.HOLDS_UP })
    const store = await loaded(TRIED)
    ideasRPC.stopTry.mockResolvedValue(stopped(INVITED, ENDED))
    await store.set(stopTryAtom, TRIED, THEIRS)
    await store.set(stopTryAtom, withTries(INVITED, answered), answered)
    expect(trackFeature.mock.calls.map(([{ featureId }]) => featureId)).toEqual(['ideas.stop_try', 'ideas.finish_try'])
  })

  // Whoever pressed would press again, and that would end the colleague's.
  it('says so where a colleague has begun it anew', async () => {
    const store = await loaded(TRIED)
    const answer = stopped(INVITED, NOW, ENDED)
    haveIdeas(withTries(INVITED, NOW, ENDED))
    ideasRPC.stopTry.mockResolvedValue(answer)
    expect(await store.set(stopTryAtom, TRIED, THEIRS)).toBe(false)
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toMatchObject({ is: 'late' })
  })

  it('keeps a later list, which knows that a colleague has begun it anew since', async () => {
    const store = await loaded(TRIED)
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    const stopping = store.set(stopTryAtom, TRIED, THEIRS)
    haveIdeas(withTries(INVITED, NOW, ENDED))
    await store.set(loadIdeasAtom)
    holdList()
    await answer.land(stopped(INVITED, ENDED))
    await stopping
    expect(ideasIn(store)[0].tries.map(({ id }) => id)).toEqual(['now', 'theirs'])
    expect(running(store)).toEqual(['i1'])
  })

  it('still runs where that fails', async () => {
    const store = await loaded(TRIED)
    const down = new ConnectError('down', Code.Unavailable)
    ideasRPC.stopTry.mockRejectedValue(down)
    expect(await store.set(stopTryAtom, TRIED, THEIRS)).toBe(false)
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toMatchObject({ is: 'failed', error: down })
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('throws where there is no such idea any more', async () => {
    const store = await loaded(TRIED)
    const gone = refusedBecause('IDEA_NOT_FOUND', Code.NotFound)
    ideasRPC.stopTry.mockRejectedValue(gone)
    await expect(store.set(stopTryAtom, TRIED, THEIRS)).rejects.toBe(gone)
    expect(store.get(pressesAtom).size).toBe(0)
  })
})
