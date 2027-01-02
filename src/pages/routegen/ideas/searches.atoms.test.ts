import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetResponseSchema, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { acme, globex, HEADERS, held, inAcme } from '@/test/goals'
import { at, EXPORTED, haveSearches, INVITED, idea, SHARES, search, searchesAnswer, test } from '@/test/ideas'
import { ideasRPC } from '@/test/ideas-rpc'
import { loadSearchesAtom, loadWholeAtom, searchesAtom, wholeOf, wholesAtom } from './searches.atoms'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { ideasRPC } = await import('@/test/ideas-rpc')
  return { ideasRPCAtom: atom(ideasRPC) }
})

type Store = ReturnType<typeof inAcme>
const found = (store: Store) => store.get(searchesAtom)?.searches.map(({ finds }) => finds.map(({ id }) => id))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('what pug tried by itself', () => {
  it('is not known until the answer, and belongs to its project', async () => {
    haveSearches(search({ finds: [INVITED] }))
    const store = inAcme()
    expect(store.get(searchesAtom)).toBeNull()
    await store.set(loadSearchesAtom)

    // The page waits for it, and has the project's own ideas to show without it.
    expect(ideasRPC.listSearches).toHaveBeenCalledExactlyOnceWith({}, { ...HEADERS, timeoutMs: 10_000 })
    expect(found(store)).toEqual([['i1']])
    expect(store.get(searchesAtom)).toMatchObject({ searching: true, failed: false })

    store.set(activeProjectAtom, globex)
    expect(store.get(searchesAtom)).toBeNull()
  })

  it('never lands in the project opened after it was asked for', async () => {
    const first = held()
    ideasRPC.listSearches.mockReturnValueOnce(first.call)
    const store = inAcme()
    const loading = store.set(loadSearchesAtom)
    store.set(activeProjectAtom, globex)
    haveSearches(search({ finds: [EXPORTED] }))
    await store.set(loadSearchesAtom)

    await first.land(searchesAnswer([search({ finds: [INVITED] })]))
    await loading
    expect(found(store)).toEqual([['i2']])
  })

  it('stays when asking again fails', async () => {
    haveSearches(search({ finds: [INVITED] }))
    const store = inAcme()
    await store.set(loadSearchesAtom)
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await store.set(loadSearchesAtom)

    expect(found(store)).toEqual([['i1']])
    expect(store.get(searchesAtom)).toMatchObject({ searching: true, failed: true })
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('is still there on the way back to its project where that fails meanwhile', async () => {
    haveSearches(search({ finds: [INVITED] }))
    const store = inAcme()
    await store.set(loadSearchesAtom)
    const again = held()
    ideasRPC.listSearches.mockReturnValueOnce(again.call)
    const loading = store.set(loadSearchesAtom)
    store.set(activeProjectAtom, globex)
    await again.fail(new ConnectError('down', Code.Unavailable))
    await loading

    expect(store.get(searchesAtom)).toBeNull()
    store.set(activeProjectAtom, acme)
    expect(found(store)).toEqual([['i1']])
    expect(store.get(searchesAtom)).toMatchObject({ failed: true })
  })

  it('is nothing of another project where the first request of this one fails', async () => {
    haveSearches(search({ finds: [INVITED] }))
    const store = inAcme()
    await store.set(loadSearchesAtom)
    store.set(activeProjectAtom, globex)
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await store.set(loadSearchesAtom)
    expect(store.get(searchesAtom)).toEqual({ projectId: 'p2', searches: [], searching: false, failed: true })
  })

  it('has not failed where only an earlier request did, and later than that', async () => {
    const first = held()
    ideasRPC.listSearches.mockReturnValueOnce(first.call)
    const store = inAcme()
    const loading = store.set(loadSearchesAtom)
    haveSearches(search({ finds: [INVITED] }))
    await store.set(loadSearchesAtom)

    await first.fail(new ConnectError('down', Code.Unavailable))
    await loading
    expect(found(store)).toEqual([['i1']])
    expect(store.get(searchesAtom)).toMatchObject({ failed: false })
  })

  // That one can't help it, and nobody has to hear of it.
  it('is nothing on a server that never looks, which is no failure', async () => {
    ideasRPC.listSearches.mockRejectedValue(new ConnectError('unknown procedure', Code.Unimplemented))
    const store = inAcme()
    await store.set(loadSearchesAtom)

    expect(store.get(searchesAtom)).toMatchObject({ searches: [], searching: false, failed: false })
    expect(console.error).not.toHaveBeenCalled()
  })

  it.each([
    ['whoever asks may not see it any more', Code.PermissionDenied, true],
    ['an older server has taken over', Code.Unimplemented, false],
  ])('goes, with everything about it, once %s', async (_, code, failed) => {
    haveSearches(search({ finds: [INVITED] }))
    ideasRPC.get.mockResolvedValue(create(GetResponseSchema, { idea: INVITED }))
    const store = inAcme()
    await store.set(loadSearchesAtom)
    await store.set(loadWholeAtom, INVITED)
    expect(store.get(wholesAtom).size).toBe(1)

    ideasRPC.listSearches.mockRejectedValue(new ConnectError('no', code))
    await store.set(loadSearchesAtom)
    expect(store.get(searchesAtom)).toEqual({ projectId: 'p1', searches: [], searching: false, failed })
    expect(store.get(wholesAtom).size).toBe(0)
  })
})

// A search leaves out what nobody sees before they open it.
describe('everything about one thing that it tried', () => {
  const tested = (day: string) => test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at(day) })
  const FIND = idea({ id: 'f1', event: { kind: 'video_played' }, test: tested('2026-09-18') })
  const SINCE = idea({ ...FIND, test: tested('2026-09-25') })
  const answer = (day: string) => create(GetResponseSchema, { idea: { ...FIND, test: tested(day) } })
  const answers = (day: string) => ideasRPC.get.mockResolvedValue(answer(day))

  it('is kept once somebody has asked', async () => {
    answers('2026-09-18')
    const store = inAcme()
    expect(wholeOf(FIND, store.get(wholesAtom))).toBeUndefined()
    expect(await store.set(loadWholeAtom, FIND)).toBe(true)

    expect(ideasRPC.get).toHaveBeenCalledExactlyOnceWith({ id: 'f1' }, HEADERS)
    expect(wholeOf(FIND, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
    expect(wholeOf(INVITED, store.get(wholesAtom))).toBeUndefined()
    // Those that the page has are of the same test.
    expect(ideasRPC.listSearches).not.toHaveBeenCalled()
  })

  // Its months would stand beside the numbers of another test.
  it('is asked for again after another search', async () => {
    answers('2026-09-18')
    const store = inAcme()
    await store.set(loadWholeAtom, FIND)
    expect(wholeOf(SINCE, store.get(wholesAtom))).toBeUndefined()
    answers('2026-09-25')
    expect(await store.set(loadWholeAtom, SINCE)).toBe(true)
    expect(wholeOf(SINCE, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
  })

  it('stays where an answer from before that comes in late', async () => {
    const before = held()
    ideasRPC.get.mockReturnValueOnce(before.call)
    const store = inAcme()
    const asking = store.set(loadWholeAtom, FIND)
    answers('2026-09-25')
    await store.set(loadWholeAtom, SINCE)
    await before.land(answer('2026-09-18'))
    await asking
    expect(wholeOf(SINCE, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
  })

  describe('where pug has looked again since the page was opened', () => {
    it('comes with what that search says of the rest', async () => {
      haveSearches(search({ finds: [FIND] }))
      const store = inAcme()
      await store.set(loadSearchesAtom)
      haveSearches(search({ finds: [SINCE] }))
      answers('2026-09-25')
      // Not for the numbers that it was asked for.
      expect(await store.set(loadWholeAtom, FIND)).toBe(false)
      expect(wholeOf(FIND, store.get(wholesAtom))).toBeUndefined()

      expect(ideasRPC.listSearches).toHaveBeenCalledTimes(2)
      const [shown] = store.get(searchesAtom)?.searches[0].finds ?? []
      expect(shown).toEqual(SINCE)
      expect(wholeOf(shown, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
    })

    it('asks for nothing in a project that was opened meanwhile', async () => {
      const asked = held()
      ideasRPC.get.mockReturnValue(asked.call)
      const store = inAcme()
      const asking = store.set(loadWholeAtom, FIND)
      store.set(activeProjectAtom, globex)
      await asked.land(answer('2026-09-25'))
      await asking
      expect(ideasRPC.listSearches).not.toHaveBeenCalled()
    })
  })

  // From a copy of the database that is behind, and the page would wait for it without end.
  it('has not come with an answer from before the last search', async () => {
    answers('2026-09-11')
    const store = inAcme()
    expect(await store.set(loadWholeAtom, FIND)).toBe(false)
    expect(wholeOf(FIND, store.get(wholesAtom))).toBeUndefined()
  })

  it('can fail, and come the next time', async () => {
    ideasRPC.get.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    const store = inAcme()
    expect(await store.set(loadWholeAtom, FIND)).toBe(false)
    expect(wholeOf(FIND, store.get(wholesAtom))).toBeUndefined()
    expect(console.error).toHaveBeenCalledOnce()

    answers('2026-09-18')
    expect(await store.set(loadWholeAtom, FIND)).toBe(true)
    expect(wholeOf(FIND, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
  })
})
