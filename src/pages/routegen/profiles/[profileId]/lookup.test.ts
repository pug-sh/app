import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'

const { getByExternalId, get } = vi.hoisted(() => ({ getByExternalId: vi.fn(), get: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ getByExternalId, get }), activityRPCAtom: atom({}) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, projectHeaderAtom: atom({ 'x-project-id': 'p1' }) }
})

const { profileFamilyAtom } = await import('./_data')

const notFound = () => new ConnectError('profile not found', Code.NotFound)
const found = (profile: { id: string; externalId?: string }) => ({ profile: create(ProfileSchema, profile) })
// atomFamily caches by id, so every test looks up its own.
const find = (id: string) => createStore().get(profileFamilyAtom(id))

beforeEach(() => {
  getByExternalId.mockReset()
  get.mockReset()
})

// Both calls ask for bots: `bot` is only set on a read that did, and the header's chip, avatar and platform mark need it.
describe('looking a person up by the id in the URL', () => {
  // Any id on a server whose Get matches external ids too, any other kind on an older one.
  it('asks once for a person Get knows', async () => {
    get.mockResolvedValue(found({ id: 'd5kq0prof' }))

    expect((await find('known'))?.id).toBe('d5kq0prof')

    expect(get.mock.calls.map(([req]) => req)).toEqual([{ id: 'known', includeBots: true }])
    expect(getByExternalId).not.toHaveBeenCalled()
  })

  it('finds an external id on an older server, whose Get matches none', async () => {
    get.mockRejectedValue(notFound())
    getByExternalId.mockResolvedValue(found({ id: 'd5kq0prof', externalId: 'user_42' }))

    expect((await find('user_42'))?.id).toBe('d5kq0prof')

    expect(get).toHaveBeenCalledOnce()
    expect(getByExternalId.mock.calls.map(([req]) => req)).toEqual([{ externalId: 'user_42', includeBots: true }])
  })

  it('goes on when Get answers with no profile', async () => {
    get.mockResolvedValue({})
    getByExternalId.mockResolvedValue(found({ id: 'd5kq0prof' }))

    expect((await find('empty'))?.id).toBe('d5kq0prof')
  })

  it('finds nobody when neither lookup does', async () => {
    get.mockRejectedValue(notFound())
    getByExternalId.mockRejectedValue(notFound())

    expect(await find('nobody')).toBeNull()

    expect(get).toHaveBeenCalledOnce()
    expect(getByExternalId).toHaveBeenCalledOnce()
  })

  it('throws a Get that fails, with no second call', async () => {
    get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    getByExternalId.mockResolvedValue(found({ id: 'd5kq0prof' }))

    await expect(find('down')).rejects.toMatchObject({ code: Code.Unavailable })

    expect(getByExternalId).not.toHaveBeenCalled()
  })

  it('throws a second lookup that fails, instead of finding nobody', async () => {
    get.mockRejectedValue(notFound())
    getByExternalId.mockRejectedValue(new ConnectError('too slow', Code.DeadlineExceeded))

    await expect(find('slow')).rejects.toMatchObject({ code: Code.DeadlineExceeded })
  })
})
