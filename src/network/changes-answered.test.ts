import { createClient } from '@connectrpc/connect'
import { getDefaultStore } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IdeasService } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ProjectsService } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { JWT_KEY, jwtAtom, REFRESH_KEY, readStored, refreshTokenAtom } from '@/auth/jwt.atoms'
import { jwtFor } from '@/test/jwt'
import { changesAnswered, transportAtom } from './transport'

// The rules engine only has to stay out of the way here.
vi.mock('./load-validator', () => ({ loadValidator: async () => undefined }))

const store = getDefaultStore()
const projects = () => createClient(ProjectsService, store.get(transportAtom))

// Every request, waiting for the test to answer it.
let requests: { method?: string; answer: (body?: object) => void; fail: () => void }[] = []
const sent = async (method: string) => {
  await vi.waitFor(() => expect(requests.at(-1)?.method).toBe(method))
  return requests.at(-1)!
}
// Long enough for anything already answered to be noticed.
const settledYet = async (promise: Promise<unknown>) =>
  Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(resolve, 20, false))])

describe('changesAnswered', () => {
  beforeEach(() => {
    requests = []
    store.set(jwtAtom, jwtFor('customer'))
    store.set(refreshTokenAtom, 'refresh-1')
    vi.stubGlobal(
      'fetch',
      (url: string) =>
        new Promise((resolve, reject) => {
          const answer = (body = {}) =>
            resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }))
          requests.push({ method: url.split('/').at(-1), answer, fail: () => reject(new TypeError('Failed to fetch')) })
        }),
    )
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    store.set(jwtAtom, '')
    store.set(refreshTokenAtom, '')
  })

  it.each(['answer', 'fail'] as const)('waits for the %s of a change', async outcome => {
    const change = projects()
      .updateMeta({ displayName: 'Shop' })
      .catch(() => {})
    const request = await sent('UpdateMeta')
    const answered = changesAnswered()
    expect(await settledYet(answered)).toBe(false)

    request[outcome]()
    await change
    expect(await settledYet(answered)).toBe(true)
  })

  it('waits for the change that follows the first', async () => {
    const both = projects()
      .updateMeta({ displayName: 'Shop' })
      .then(() => projects().delete({}))
    const first = await sent('UpdateMeta')
    const answered = changesAnswered()
    first.answer()
    const second = await sent('Delete')
    expect(await settledYet(answered)).toBe(false)

    second.answer()
    await both
    expect(await settledYet(answered)).toBe(true)
  })

  it('leaves out a read, which can be asked again', async () => {
    const read = projects().batchGet({ orgId: 'org' })
    const request = await sent('BatchGet')
    expect(await settledYet(changesAnswered())).toBe(true)
    request.answer()
    await read
  })

  // The server stores what it finds, and stops when nobody waits for it any more.
  it('waits for the test of an idea', async () => {
    const test = createClient(IdeasService, store.get(transportAtom)).test({ id: 'i1' })
    const request = await sent('Test')
    const answered = changesAnswered()
    expect(await settledYet(answered)).toBe(false)

    request.answer()
    await test
    expect(await settledYet(answered)).toBe(true)
  })

  // Plain http has no Web Locks to tell of one. Cut short twice, a refresh ends the session.
  it('waits until a refreshed token is stored', async () => {
    vi.spyOn(navigator, 'locks', 'get').mockReturnValue(undefined as unknown as LockManager)
    store.set(jwtAtom, jwtFor('customer', 1))
    const read = projects().batchGet({ orgId: 'org' })
    const refresh = await sent('RefreshSession')
    let storedByThen = ''
    const answered = changesAnswered().then(() => {
      storedByThen = readStored(REFRESH_KEY)
    })
    expect(await settledYet(answered)).toBe(false)

    refresh.answer({ token: jwtFor('customer'), refreshToken: 'refresh-2' })
    await answered
    expect(storedByThen).toBe('refresh-2')
    expect(readStored(JWT_KEY)).toBe(jwtFor('customer'))
    ;(await sent('BatchGet')).answer()
    await read
  })
})
