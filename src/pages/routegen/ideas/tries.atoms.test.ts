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
// The next list, which comes when the test says so.
const nextList = () => {
  const list = held()
  ideasRPC.list.mockReturnValueOnce(list.call)
  return { land: (...ideas: Idea[]) => list.land(ideasAnswer(ideas)) }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('beginning to try an idea', () => {
  it('waits for the list, which says what runs', async () => {
    const store = await loaded(INVITED, EXPORTED)
    const answer = held()
    const list = nextList()
    ideasRPC.startTry.mockReturnValue(answer.call)
    const starting = store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
    expect(ideasRPC.list).not.toHaveBeenCalled()

    await answer.land(started(INVITED))
    expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
    expect(pressed(store, INVITED)).toEqual({ is: 'starting' })
    expect(running(store)).toEqual([])

    await list.land(withTries(INVITED, NOW), EXPORTED)
    await starting
    expect(pressed(store, INVITED)).toBeUndefined()
    expect(running(store)).toEqual(['i1'])
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith({ featureId: 'ideas.try', featureName: 'Try an idea' })
  })

  it('is asked for once, however often it is pressed', async () => {
    const store = await loaded(INVITED)
    ideasRPC.startTry.mockReturnValue(held().call)
    void store.set(startTryAtom, INVITED)
    void store.set(startTryAtom, INVITED)
    expect(ideasRPC.startTry).toHaveBeenCalledOnce()
  })

  it('names the one that it ends', async () => {
    const store = await loaded(INVITED, withTries(EXPORTED, THEIRS))
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    await store.set(startTryAtom, INVITED, 'theirs')
    expect(ideasRPC.startTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1', replacedTryId: 'theirs' }, HEADERS)
  })

  // The answer can be from before that, and knows of nothing else.
  it.each<[string, Idea[]]>([
    ['nobody knows yet when the other one has ended', [INVITED, withTries(EXPORTED, THEIRS)]],
    ['pug has found out something since', [withTries(INVITED, attempt({ ...NOW, result: TryResult.WORKS })), EXPORTED]],
    ['somebody has deleted it since', [EXPORTED]],
    ['somebody has ended it since', [withTries(INVITED, attempt({ ...NOW, endTime: at('2026-09-22') })), EXPORTED]],
  ])('changes nothing by its answer where %s', async (_, known) => {
    const store = await loaded(INVITED, EXPORTED)
    const answer = held()
    ideasRPC.startTry.mockReturnValue(answer.call)
    void store.set(startTryAtom, INVITED)
    haveIdeas(...known)
    await store.set(loadIdeasAtom)
    nextList()
    await answer.land(started(INVITED))
    expect(ideasIn(store)).toEqual(known)
  })

  // Whoever pressed would take the other button for a fault.
  it('says so where a colleague has begun something else by the time that the list comes', async () => {
    const store = await loaded(INVITED, EXPORTED)
    ideasRPC.startTry.mockImplementation(async () => {
      haveIdeas(withTries(INVITED, attempt({ ...NOW, endTime: at('2026-09-22') })), withTries(EXPORTED, THEIRS))
      return started(INVITED)
    })
    await store.set(startTryAtom, INVITED)
    expect(running(store)).toEqual(['i2'])
    expect(pressed(store, INVITED)).toMatchObject({ is: 'late' })
  })

  // The one that it has ended still runs by the last list.
  it('can be pressed again where the list fails', async () => {
    const store = await loaded(INVITED, withTries(EXPORTED, THEIRS))
    ideasRPC.startTry.mockResolvedValue(started(INVITED))
    ideasRPC.list.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await store.set(startTryAtom, INVITED, 'theirs')
    expect(store.get(ideasAtom)?.failed).toBe(true)
    expect(running(store)).toEqual(['i2'])
    expect(pressed(store, INVITED)).toBeUndefined()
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

    it('has failed where nothing runs any more by then', async () => {
      const store = await loaded(INVITED, EXPORTED)
      refuse(INVITED, withTries(EXPORTED, attempt({ ...THEIRS, endTime: at('2026-09-22') })))
      await store.set(startTryAtom, INVITED)
      expect(pressed(store, INVITED)).toMatchObject({ is: 'failed', error: refused })
    })

    // As when somebody renames an idea meanwhile.
    it('goes by the last list where another one is asked for before its own is there', async () => {
      const store = await loaded(INVITED, EXPORTED)
      const [own, last] = [nextList(), nextList()]
      ideasRPC.startTry.mockRejectedValue(refused)
      const starting = store.set(startTryAtom, INVITED)
      await vi.waitFor(() => expect(ideasRPC.list).toHaveBeenCalledOnce())
      void store.set(loadIdeasAtom)
      await own.land(INVITED, withTries(EXPORTED, THEIRS))
      expect(pressed(store, INVITED)).toEqual({ is: 'starting' })
      await last.land(INVITED, withTries(EXPORTED, THEIRS))
      await starting
      expect(pressed(store, INVITED)).toMatchObject({ is: 'late' })
    })

    // The page still has what it showed, and that is the one thing that the server says doesn't run.
    it.each<[string, Try[]]>([
      ['nothing', []],
      ['one that is over', [THEIRS]],
    ])('has failed where nobody can say what runs, and the page shows %s', async (_, tries) => {
      const store = await loaded(INVITED, withTries(EXPORTED, ...tries))
      ideasRPC.startTry.mockRejectedValue(refused)
      ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
      await store.set(startTryAtom, INVITED, tries[0]?.id)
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

  it('names the one that the page shows, and waits for the list', async () => {
    const store = await loaded(TRIED)
    const answer = held()
    const list = nextList()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    const stopping = store.set(stopTryAtom, TRIED, THEIRS)
    expect(ideasRPC.stopTry).toHaveBeenCalledExactlyOnceWith({ id: 'i1', tryId: 'theirs' }, HEADERS)
    await store.set(stopTryAtom, TRIED, THEIRS)
    expect(ideasRPC.stopTry).toHaveBeenCalledOnce()

    await answer.land(stopped(INVITED, ENDED))
    expect(pressed(store, INVITED)).toEqual({ is: 'stopping' })
    expect(running(store)).toEqual(['i1'])

    await list.land(withTries(INVITED, ENDED))
    expect(await stopping).toBe(true)
    expect(running(store)).toEqual([])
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

  it('says so too where the page knew that before the answer, which is from earlier', async () => {
    const store = await loaded(TRIED)
    const answer = held()
    ideasRPC.stopTry.mockReturnValue(answer.call)
    const stopping = store.set(stopTryAtom, TRIED, THEIRS)
    haveIdeas(withTries(INVITED, NOW, ENDED))
    await store.set(loadIdeasAtom)
    await answer.land(stopped(INVITED, ENDED))
    expect(await stopping).toBe(false)
    expect(running(store)).toEqual(['i1'])
    expect(pressed(store, INVITED)).toMatchObject({ is: 'late' })
  })

  // It is over with this one, and there is something to go on to.
  it('has nothing to say where a colleague has begun something else since', async () => {
    const store = await loaded(TRIED, EXPORTED)
    ideasRPC.stopTry.mockImplementation(async () => {
      haveIdeas(withTries(INVITED, ENDED), withTries(EXPORTED, NOW))
      return stopped(INVITED, ENDED)
    })
    expect(await store.set(stopTryAtom, TRIED, THEIRS)).toBe(true)
    expect(running(store)).toEqual(['i2'])
    expect(pressed(store, INVITED)).toBeUndefined()
  })

  // Nobody has begun it anew: it is the one that was there before.
  it('says nothing of that where the list fails', async () => {
    const store = await loaded(TRIED)
    ideasRPC.stopTry.mockResolvedValue(stopped(INVITED, ENDED))
    ideasRPC.list.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    expect(await store.set(stopTryAtom, TRIED, THEIRS)).toBe(false)
    expect(store.get(ideasAtom)?.failed).toBe(true)
    expect(pressed(store, INVITED)).toBeUndefined()
  })

  it('goes by the last list where another one is asked for before its own is there', async () => {
    const store = await loaded(TRIED)
    const [own, last] = [nextList(), nextList()]
    ideasRPC.stopTry.mockResolvedValue(stopped(INVITED, ENDED))
    const stopping = store.set(stopTryAtom, TRIED, THEIRS)
    await vi.waitFor(() => expect(ideasRPC.list).toHaveBeenCalledOnce())
    void store.set(loadIdeasAtom)
    await own.land(withTries(INVITED, ENDED))
    expect(pressed(store, INVITED)).toEqual({ is: 'stopping' })
    await last.land(withTries(INVITED, ENDED))
    expect(await stopping).toBe(true)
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
