import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CreateResponseSchema,
  DeleteResponseSchema,
  type Idea,
  TestResponseSchema,
  UpdateResponseSchema,
  Verdict,
} from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { acme, globex, HEADERS, held, inAcme } from '@/test/goals'
import { trackFeature } from '@/test/goals-rpc'
import {
  at,
  BACK,
  EXPORTED,
  haveIdeas,
  haveSearches,
  INVITED,
  idea,
  ideasAnswer,
  SHARES,
  search,
  searchesAnswer,
  test,
  UNTESTED,
} from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import {
  deleteIdeaAtom,
  ideasAtom,
  loadIdeasAtom,
  renameIdeaAtom,
  runOf,
  testIdeaAtom,
  testRunsAtom,
  writeIdeaAtom,
} from './ideas.atoms'
import { loadSearchesAtom, searchesAtom } from './searches.atoms'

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

const TESTED = idea({ ...UNTESTED, test: test(Verdict.HOLDS_UP, { comparison: SHARES }) })
const testAnswer = (tested: Idea) => create(TestResponseSchema, { idea: tested })

const loaded = async (...ideas: Idea[]) => {
  haveIdeas(...ideas)
  const store = inAcme()
  await store.set(loadIdeasAtom)
  return store
}
type Store = Awaited<ReturnType<typeof loaded>>
const ids = (store: Store) => store.get(ideasAtom)?.ideas?.map(({ id }) => id)
const stored = (store: Store, id: string) => store.get(ideasAtom)?.ideas?.find(each => each.id === id)
const run = (store: Store, of = UNTESTED) => runOf(stored(store, of.id) ?? of, store.get(testRunsAtom))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the list', () => {
  it('is not known until the answer, and belongs to its project', async () => {
    const store = await loaded(INVITED)
    expect(ideasRPC.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
    expect(store.get(ideasAtom)).toMatchObject({ projectId: 'p1', available: true, failed: false })
    expect(ids(store)).toEqual(['i1'])

    store.set(activeProjectAtom, globex)
    expect(store.get(ideasAtom)).toBeNull()
  })

  it('is not asked for before there is a project', async () => {
    const store = inAcme()
    store.set(activeProjectAtom, null)
    await store.set(loadIdeasAtom)
    expect(ideasRPC.list).not.toHaveBeenCalled()
  })

  it('never lands in the project opened after it was asked for', async () => {
    const list = held()
    ideasRPC.list.mockReturnValueOnce(list.call)
    const store = inAcme()
    const loading = store.set(loadIdeasAtom)
    store.set(activeProjectAtom, globex)
    haveIdeas(EXPORTED)
    await store.set(loadIdeasAtom)

    await list.land(ideasAnswer([INVITED]))
    await loading

    expect(store.get(ideasAtom)).toMatchObject({ projectId: 'p2' })
    expect(ids(store)).toEqual(['i2'])
  })

  // Whoever waits goes by what is there then, and the answer to an earlier one is dropped.
  it.each<[string, (first: ReturnType<typeof held>) => Promise<unknown>]>([
    ['has an answer', first => first.land(ideasAnswer([INVITED]))],
    ['fails', first => first.fail(new ConnectError('down', Code.Unavailable))],
  ])('is waited for to the last where an earlier one %s', async (_, answer) => {
    const store = await loaded(INVITED)
    const [first, last] = [held(), held()]
    ideasRPC.list.mockReturnValueOnce(first.call).mockReturnValueOnce(last.call)
    const isOver = vi.fn()
    const waiting = Promise.resolve(store.set(loadIdeasAtom)).then(isOver)
    void store.set(loadIdeasAtom)
    await answer(first)
    expect(isOver).not.toHaveBeenCalled()

    await last.land(ideasAnswer([EXPORTED]))
    await waiting
    expect(ids(store)).toEqual(['i2'])
  })

  it('stays when asking again fails', async () => {
    const store = await loaded(INVITED)
    ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await store.set(loadIdeasAtom)

    expect(ids(store)).toEqual(['i1'])
    expect(store.get(ideasAtom)).toMatchObject({ available: true, failed: true })
  })

  it('is still there on the way back to its project where that fails meanwhile', async () => {
    const store = await loaded(INVITED)
    const again = held()
    ideasRPC.list.mockReturnValueOnce(again.call)
    const loading = store.set(loadIdeasAtom)
    store.set(activeProjectAtom, globex)
    await again.fail(new ConnectError('down', Code.Unavailable))
    await loading

    store.set(activeProjectAtom, acme)
    expect(ids(store)).toEqual(['i1'])
    expect(store.get(ideasAtom)).toMatchObject({ available: true, failed: true })
  })

  it.each([
    ['whoever asks may not see it any more', Code.PermissionDenied, { available: true, failed: true }],
    ['an older server has taken over', Code.Unimplemented, { available: false, failed: false }],
  ])('goes once %s', async (_, code, rest) => {
    const store = await loaded(INVITED)
    ideasRPC.list.mockRejectedValue(new ConnectError('no', code))
    await store.set(loadIdeasAtom)
    expect(store.get(ideasAtom)).toEqual({ projectId: 'p1', ideas: null, nightlyTest: null, canTry: false, ...rest })
  })

  // An app is newer than its server for a while, and a button that is refused helps nobody.
  it('says whether the server can try one, also when asking again fails', async () => {
    const store = await loaded(INVITED)
    expect(store.get(ideasAtom)?.canTry).toBe(false)
    ideasRPC.list.mockResolvedValueOnce(ideasAnswer([INVITED], { supportsTries: true }))
    await store.set(loadIdeasAtom)
    expect(store.get(ideasAtom)?.canTry).toBe(true)
    ideasRPC.list.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await store.set(loadIdeasAtom)
    expect(store.get(ideasAtom)?.canTry).toBe(true)
  })

  it('tells a server without ideas from one that failed', async () => {
    ideasRPC.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    const store = inAcme()
    await store.set(loadIdeasAtom)

    expect(store.get(ideasAtom)).toMatchObject({ ideas: null, available: false, failed: false })
  })
})

describe('writing an idea', () => {
  const FIELDS = { event: { kind: 'tour_finished' }, outcome: BACK }

  it('shows it at once and tests it behind that', async () => {
    const store = await loaded(INVITED)
    const tested = held()
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: UNTESTED }))
    ideasRPC.test.mockReturnValue(tested.call)
    // The list itself doesn't answer any more, so that it can't be what shows the idea.
    ideasRPC.list.mockReturnValue(held().call)

    expect((await store.set(writeIdeaAtom, FIELDS))?.id).toBe('i4')

    expect(ideasRPC.create).toHaveBeenCalledExactlyOnceWith(FIELDS, HEADERS)
    expect(ideasRPC.test).toHaveBeenCalledExactlyOnceWith({ id: 'i4' }, HEADERS)
    expect(ids(store)).toEqual(['i4', 'i1'])
    expect(run(store)).toBe('running')

    await tested.land(testAnswer(TESTED))
    expect(stored(store, 'i4')?.test?.verdict).toBe(Verdict.HOLDS_UP)
    expect(run(store)).toBeUndefined()
  })

  // A test costs the server a read of up to a year.
  it('leads to the one that says the same, and tests nothing again', async () => {
    const store = await loaded(EXPORTED, INVITED)
    ideasRPC.create.mockResolvedValue(create(CreateResponseSchema, { idea: INVITED }))
    ideasRPC.list.mockReturnValue(held().call)

    expect((await store.set(writeIdeaAtom, FIELDS))?.id).toBe('i1')

    expect(ids(store)).toEqual(['i2', 'i1'])
    expect(ideasRPC.test).not.toHaveBeenCalled()
  })

  it('throws what the server refused with, and adds nothing', async () => {
    const store = await loaded(INVITED)
    ideasRPC.create.mockRejectedValue(new ConnectError('no room', Code.FailedPrecondition))

    await expect(store.set(writeIdeaAtom, FIELDS)).rejects.toThrow('no room')
    expect(ids(store)).toEqual(['i1'])
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('leaves the project alone that was opened meanwhile', async () => {
    const store = await loaded(INVITED)
    const written = held()
    ideasRPC.create.mockReturnValue(written.call)
    ideasRPC.test.mockResolvedValue(testAnswer(TESTED))
    const writing = store.set(writeIdeaAtom, FIELDS)
    store.set(activeProjectAtom, globex)
    haveIdeas(EXPORTED)
    await store.set(loadIdeasAtom)
    // The list itself doesn't answer any more, so that it can't put right what the idea did to it.
    ideasRPC.list.mockReturnValue(held().call)

    await written.land(create(CreateResponseSchema, { idea: UNTESTED }))
    await writing

    expect(ids(store)).toEqual(['i2'])
    // In the project it was written in.
    expect(ideasRPC.test).toHaveBeenCalledExactlyOnceWith({ id: 'i4' }, HEADERS)
  })
})

describe('testing an idea', () => {
  it('is asked for once, however often it is pressed', async () => {
    const store = await loaded(UNTESTED)
    ideasRPC.test.mockReturnValue(held().call)
    void store.set(testIdeaAtom, UNTESTED)
    void store.set(testIdeaAtom, UNTESTED)

    expect(ideasRPC.test).toHaveBeenCalledOnce()
  })

  it('goes on for one idea when another cannot be tested', async () => {
    const store = await loaded(UNTESTED, INVITED)
    ideasRPC.test.mockReturnValueOnce(held().call)
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    void store.set(testIdeaAtom, UNTESTED)
    await store.set(testIdeaAtom, INVITED)

    expect(run(store)).toBe('running')
    expect(run(store, INVITED)).toEqual({ failedAfter: Date.parse('2026-09-20T12:00:00Z') })
    // What it had found before still counts.
    expect(stored(store, 'i1')?.test?.verdict).toBe(Verdict.HOLDS_UP)
  })

  // The browser's clock can be ahead of the server's, by which its test is from before the failure.
  it.each([
    ['its first', UNTESTED],
    ['another', INVITED],
  ])('forgets a failure once pug has given the idea %s test by itself', async (_, each) => {
    const store = await loaded(each)
    ideasRPC.test.mockRejectedValueOnce(new ConnectError('too slow', Code.ResourceExhausted))
    await store.set(testIdeaAtom, each)
    expect(run(store, each)).toBeTruthy()

    haveIdeas(idea({ ...each, test: test(Verdict.HOLDS_UP, { testTime: at('2026-09-21') }) }))
    await store.set(loadIdeasAtom)
    expect(run(store, each)).toBeUndefined()
  })

  it('says nothing of a failure after which it has a newer test', async () => {
    const store = await loaded(INVITED)
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    const testing = store.set(testIdeaAtom, INVITED)
    haveIdeas(idea({ ...INVITED, test: test(Verdict.HOLDS_UP, { testTime: at('2026-09-21') }) }))
    await store.set(loadIdeasAtom)

    await tested.fail(new ConnectError('too slow', Code.ResourceExhausted))
    await testing
    expect(run(store, INVITED)).toBeUndefined()
  })

  // A list asked for before the test was done doesn't have it.
  it('is not undone by an older list', async () => {
    const store = await loaded(UNTESTED)
    const older = held()
    ideasRPC.list.mockReturnValueOnce(older.call)
    const loading = store.set(loadIdeasAtom)
    ideasRPC.test.mockResolvedValue(testAnswer(TESTED))
    haveIdeas(TESTED)
    await store.set(testIdeaAtom, UNTESTED)

    await older.land(ideasAnswer([UNTESTED]))
    await loading
    expect(stored(store, 'i4')?.test?.verdict).toBe(Verdict.HOLDS_UP)
  })

  it('never brings back an idea deleted meanwhile', async () => {
    const store = await loaded(UNTESTED, INVITED)
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    void store.set(testIdeaAtom, UNTESTED)
    haveIdeas(INVITED)
    await store.set(deleteIdeaAtom, UNTESTED)
    // The list itself doesn't answer any more, so that only the test's answer could bring it back.
    ideasRPC.list.mockReturnValue(held().call)

    await tested.land(testAnswer(TESTED))
    expect(ids(store)).toEqual(['i1'])
  })

  it('leaves the project alone that was opened meanwhile', async () => {
    const store = await loaded(UNTESTED)
    const tested = held()
    ideasRPC.test.mockReturnValue(tested.call)
    void store.set(testIdeaAtom, UNTESTED)
    store.set(activeProjectAtom, globex)
    haveIdeas(EXPORTED)
    await store.set(loadIdeasAtom)
    ideasRPC.list.mockClear()

    await tested.land(testAnswer(TESTED))
    expect(ids(store)).toEqual(['i2'])
    // Nothing in it has changed.
    expect(ideasRPC.list).not.toHaveBeenCalled()
  })
})

describe('renaming and deleting', () => {
  it('shows the new name before the list is read again', async () => {
    const store = await loaded(INVITED, EXPORTED)
    ideasRPC.update.mockResolvedValue(
      create(UpdateResponseSchema, { idea: idea({ ...INVITED, displayName: 'Invited a friend' }) }),
    )
    ideasRPC.list.mockReturnValue(held().call)
    await store.set(renameIdeaAtom, INVITED, 'Invited a friend')

    expect(ideasRPC.update).toHaveBeenCalledExactlyOnceWith({ id: 'i1', displayName: 'Invited a friend' }, HEADERS)
    expect(stored(store, 'i1')?.displayName).toBe('Invited a friend')
    expect(ids(store)).toEqual(['i1', 'i2'])
  })

  // Each answer holds the whole idea, as it was stored when that was asked for. The list itself doesn't answer any
  // more, so that it can't put right what the later one does to it.
  describe('while it is being tested', () => {
    const NAMED = idea({ ...UNTESTED, displayName: 'Took the tour' })

    it('keeps the new name when the test is done', async () => {
      const store = await loaded(UNTESTED)
      const tested = held()
      ideasRPC.test.mockReturnValue(tested.call)
      const testing = store.set(testIdeaAtom, UNTESTED)
      ideasRPC.update.mockResolvedValue(create(UpdateResponseSchema, { idea: NAMED }))
      ideasRPC.list.mockReturnValue(held().call)
      await store.set(renameIdeaAtom, UNTESTED, 'Took the tour')

      await tested.land(testAnswer(TESTED))
      await testing
      expect(stored(store, 'i4')?.displayName).toBe('Took the tour')
      expect(stored(store, 'i4')?.test?.verdict).toBe(Verdict.HOLDS_UP)
    })

    it('keeps what the test found when the new name is in', async () => {
      const store = await loaded(UNTESTED)
      const named = held()
      ideasRPC.update.mockReturnValue(named.call)
      const renaming = store.set(renameIdeaAtom, UNTESTED, 'Took the tour')
      ideasRPC.test.mockResolvedValue(testAnswer(TESTED))
      ideasRPC.list.mockReturnValue(held().call)
      await store.set(testIdeaAtom, UNTESTED)
      // Nothing it was sent without is missing from it.
      expect(stored(store, 'i4')?.displayName).toBe('')

      await named.land(create(UpdateResponseSchema, { idea: NAMED }))
      await renaming
      expect(stored(store, 'i4')?.displayName).toBe('Took the tour')
      expect(stored(store, 'i4')?.test?.verdict).toBe(Verdict.HOLDS_UP)
    })
  })

  it('takes a deleted one off before the list is read again', async () => {
    const store = await loaded(INVITED, EXPORTED)
    ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema))
    ideasRPC.list.mockReturnValue(held().call)
    await store.set(deleteIdeaAtom, INVITED)

    expect(ideasRPC.delete).toHaveBeenCalledExactlyOnceWith({ id: 'i1' }, HEADERS)
    expect(ids(store)).toEqual(['i2'])
  })

  // Pug had found it before somebody wrote it down, and doesn't have it any more until its next search.
  describe('what pug had found', () => {
    const names = (store: Store) => store.get(searchesAtom)?.searches.flatMap(({ finds }) => finds.map(({ id }) => id))
    beforeEach(() => void ideasRPC.delete.mockResolvedValue(create(DeleteResponseSchema)))

    it('does not come back with an answer from before it was deleted', async () => {
      const store = await loaded(INVITED)
      const before = held()
      ideasRPC.listSearches.mockReturnValueOnce(before.call)
      const loading = store.set(loadSearchesAtom)
      haveSearches(search({ finds: [EXPORTED] }))
      await store.set(deleteIdeaAtom, INVITED)
      await before.land(searchesAnswer([search({ finds: [INVITED] })]))
      await loading
      expect(names(store)).toEqual(['i2'])
    })

    it('goes before pug is asked again', async () => {
      const store = await loaded(INVITED)
      haveSearches(search({ finds: [INVITED, EXPORTED] }))
      await store.set(loadSearchesAtom)
      ideasRPC.listSearches.mockReturnValue(held().call)
      await store.set(deleteIdeaAtom, INVITED)
      expect(names(store)).toEqual(['i2'])
    })

    it('is not asked for in a project that was opened meanwhile', async () => {
      const store = await loaded(INVITED)
      const deleted = held()
      ideasRPC.delete.mockReturnValue(deleted.call)
      const deleting = store.set(deleteIdeaAtom, INVITED)
      store.set(activeProjectAtom, globex)
      await deleted.land(create(DeleteResponseSchema))
      await deleting
      expect(ideasRPC.listSearches).not.toHaveBeenCalled()
    })
  })

  // Somebody else can have deleted it, and the list says so.
  it('reads the list again when it was refused', async () => {
    const store = await loaded(INVITED, EXPORTED)
    const gone = new ConnectError('gone', Code.NotFound)
    ideasRPC.update.mockRejectedValue(gone)
    ideasRPC.delete.mockRejectedValue(gone)
    haveIdeas(EXPORTED)

    await expect(store.set(renameIdeaAtom, INVITED, 'Invited')).rejects.toBe(gone)
    await vi.waitFor(() => expect(ids(store)).toEqual(['i2']))
    haveIdeas()
    await expect(store.set(deleteIdeaAtom, EXPORTED)).rejects.toBe(gone)
    await vi.waitFor(() => expect(ids(store)).toEqual([]))
  })
})
