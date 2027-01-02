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
import {
  at,
  attempt,
  EXPORTED,
  haveIdeas,
  haveSearches,
  INVITED,
  idea,
  ideasAnswer,
  reaching,
  search,
  WAITING,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { refusedBecause } from '@/test/rpc-errors'
import { ideasAtom, loadIdeasAtom } from './ideas.atoms'
import { loadSearchesAtom, searchesAtom } from './searches.atoms'
import { runningFor, runningTry } from './tries'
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
const pressed = (store: Store, each: Idea) =>
  pressOf(store.get(pressesAtom), each.id, runningFor(each, ideasIn(store))?.attempt.id)
// The first answer of the list, and then none, so that it can't be what shows the change.
const listOnce = (...ideas: Idea[]) => {
  ideasRPC.list.mockImplementationOnce(async () => ideasAnswer(ideas))
  ideasRPC.list.mockImplementation(() => held().call)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('beginning to try an idea', () => {
  it('asks for the list first, and shows it before the list is read again', async () => {
    const store = await loaded(INVITED, EXPORTED)
    listOnce(INVITED, EXPORTED)
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const starting = store.set(startTryAtom, INVITED)
    await vi.waitFor(() => expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS))
    expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
    expect(pressed(store, INVITED)).toEqual({ is: 'starting' })
    expect(running(store)).toEqual([])

    await answer.land(started(INVITED))
    await starting
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toBeUndefined()
    expect(ideasRPC.list).toHaveBeenCalledTimes(2)
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'ideas.try', featureName: 'Try an idea' })
  })

  it('is asked for once, however often it is pressed', async () => {
    const store = await loaded(INVITED)
    ideasRPC.startTry.mockReturnValue(held().call)
    void store.set(startTryAtom, INVITED)
    void store.set(startTryAtom, INVITED)
    await vi.waitFor(() => expect(ideasRPC.startTry).toHaveBeenCalledOnce())
    expect(ideasRPC.list).toHaveBeenCalledOnce()
  })

  // The server ends that one, and two of them would seem to run until the list comes.
  it('ends what was tried for the same, and nothing else', async () => {
    const other = withTries(EXPORTED, attempt({ id: 'other' }))
    const forCall = withTries(idea({ ...WAITING, outcome: reaching(CALL.event ?? {}) }), attempt({ id: 'call' }))
    const store = await loaded(INVITED, other, forCall)
    listOnce(INVITED, other, forCall)
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED, 'other')

    expect(running(store)).toEqual(['i1', 'i3'])
    expect(ideasIn(store)[1].tries[0].endTime).toEqual(NOW.startTime)
    // What the page has read already is never changed in its place.
    expect(other.tries[0].endTime).toBeUndefined()
  })

  it('makes an idea of what pug had found', async () => {
    const store = await loaded(EXPORTED)
    listOnce(EXPORTED)
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED)
    expect(ideasIn(store).map(({ id }) => id)).toEqual(['i1', 'i2'])
    expect(running(store)).toEqual(['i1'])
  })

  // The page is from before, and the server would end it.
  it('begins nothing where a colleague tries something else meanwhile', async () => {
    const store = await loaded(INVITED, EXPORTED)
    haveIdeas(INVITED, withTries(EXPORTED, THEIRS))
    await store.set(startTryAtom, INVITED)

    expect(ideasRPC.startTry).not.toHaveBeenCalled()
    expect(running(store)).toEqual(['i2'])
    expect(pressed(store, INVITED)).toEqual({ is: 'late', beside: 'theirs' })
    expect(trackFeature).not.toHaveBeenCalled()

    // Who presses again knows of it.
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED, 'theirs')
    expect(ideasRPC.startTry).toHaveBeenCalledOnce()
  })

  it('has nothing to begin where a colleague has begun the same', async () => {
    const store = await loaded(INVITED)
    haveIdeas(withTries(INVITED, THEIRS))
    await store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).not.toHaveBeenCalled()
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toBeUndefined()
  })

  it('begins nothing where nobody knows what runs', async () => {
    const store = await loaded(INVITED)
    const down = new ConnectError('down', Code.Unavailable)
    ideasRPC.list.mockRejectedValueOnce(down)
    await store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).not.toHaveBeenCalled()
    expect(pressed(store, INVITED)).toEqual({ is: 'failed', error: down, beside: undefined })
  })

  describe('that fails', () => {
    const slow = refusedBecause('QUERY_TOO_SLOW', Code.ResourceExhausted)

    it('says so until something else runs', async () => {
      const store = await loaded(INVITED, EXPORTED)
      ideasRPC.startTry.mockRejectedValue(slow)
      await store.set(startTryAtom, INVITED)
      expect(pressed(store, INVITED)).toEqual({ is: 'failed', error: slow, beside: undefined })
      expect(trackFeature).not.toHaveBeenCalled()

      haveIdeas(INVITED, withTries(EXPORTED, THEIRS))
      await store.set(loadIdeasAtom)
      expect(pressed(store, INVITED)).toBeUndefined()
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

  // Somebody can go to another project while the list is on its way.
  it('goes to the project in which it was pressed', async () => {
    const store = await loaded(INVITED)
    const list = held()
    ideasRPC.list.mockReturnValueOnce(list.call)
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    const starting = store.set(startTryAtom, INVITED)
    store.set(activeProjectAtom, globex)
    await list.land(ideasAnswer([INVITED]))
    await starting
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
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
    expect(pressed(store, INVITED)).toEqual({ is: 'late', beside: 'now' })
  })

  it('still runs where that fails', async () => {
    const store = await loaded(TRIED)
    const down = new ConnectError('down', Code.Unavailable)
    ideasRPC.stopTry.mockRejectedValue(down)
    expect(await store.set(stopTryAtom, TRIED, THEIRS)).toBe(false)
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toEqual({ is: 'failed', error: down, beside: 'theirs' })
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
