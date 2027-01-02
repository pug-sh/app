import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetResponseSchema, Verdict } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { globex, HEADERS, held, inAcme } from '@/test/goals'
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

    expect(ideasRPC.listSearches).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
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
})

// A search leaves out what nobody sees before they open it.
describe('everything about one thing that it tried', () => {
  const tested = (day: string) => test(Verdict.HOLDS_UP, { comparison: SHARES, testTime: at(day) })
  const FIND = idea({ id: 'f1', event: { kind: 'video_played' }, test: tested('2026-09-18') })
  const answers = (day: string) =>
    ideasRPC.get.mockResolvedValue(create(GetResponseSchema, { idea: { ...FIND, test: tested(day) } }))

  it('is kept once somebody has asked', async () => {
    answers('2026-09-18')
    const store = inAcme()
    expect(wholeOf(FIND, store.get(wholesAtom))).toBeUndefined()
    expect(await store.set(loadWholeAtom, FIND)).toBe(true)

    expect(ideasRPC.get).toHaveBeenCalledExactlyOnceWith({ id: 'f1' }, HEADERS)
    expect(wholeOf(FIND, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
    expect(wholeOf(INVITED, store.get(wholesAtom))).toBeUndefined()
  })

  // Its months would stand beside the numbers of another test.
  it('is asked for again after another search', async () => {
    answers('2026-09-18')
    const store = inAcme()
    await store.set(loadWholeAtom, FIND)
    const since = idea({ ...FIND, test: tested('2026-09-25') })
    expect(wholeOf(since, store.get(wholesAtom))).toBeUndefined()
    answers('2026-09-25')
    await store.set(loadWholeAtom, since)
    expect(wholeOf(since, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
    // That search can have run after the page was opened.
    expect(wholeOf(FIND, store.get(wholesAtom))).toMatchObject({ id: 'f1' })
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
