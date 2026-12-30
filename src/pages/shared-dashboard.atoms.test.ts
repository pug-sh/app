import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { Code } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { refusedBecause } from '@/test/rpc-errors'

const { unlock } = vi.hoisted(() => ({ unlock: vi.fn() }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { sharedDashboardsRPCAtom: atom({ unlock }) }
})
const { unlockSharedAtom, viewerTokensAtom } = await import('./shared-dashboard.atoms')

const KEY = 'pug:viewerTokens'
const DAY_MS = 24 * 60 * 60 * 1000
const inDays = (days: number) => Date.now() + days * DAY_MS

// The page reads the tokens for as long as it is open.
const visit = () => {
  const store = createStore()
  onTestFinished(store.sub(viewerTokensAtom, () => {}))
  return store
}
const give = (token: string, until: number) =>
  unlock.mockResolvedValue({ viewerToken: token, expireTime: timestampFromMs(until) })

beforeEach(() => {
  localStorage.clear()
  unlock.mockReset()
})

it('keeps what the right password gives, beside what other links gave', async () => {
  const earlier = { token: 'token-a', until: inDays(3) }
  const until = inDays(7)
  localStorage.setItem(KEY, JSON.stringify({ a: earlier }))
  give('token-b', until)
  await visit().set(unlockSharedAtom, { shareId: 'b', password: 'open sesame' })

  expect(unlock).toHaveBeenCalledExactlyOnceWith({ shareId: 'b', password: 'open sesame' })
  expect(visit().get(viewerTokensAtom)).toEqual({ a: earlier, b: { token: 'token-b', until } })
})

// This browser's clock can be wrong, so what has ended by it still goes to the server, which knows.
it('drops what has ended only when it keeps something new', async () => {
  const ended = { token: 'token-a', until: inDays(-1) }
  localStorage.setItem(KEY, JSON.stringify({ a: ended }))
  const store = visit()
  expect(store.get(viewerTokensAtom)).toEqual({ a: ended })

  const until = inDays(7)
  give('token-b', until)
  await store.set(unlockSharedAtom, { shareId: 'b', password: 'open sesame' })
  expect(store.get(viewerTokensAtom)).toEqual({ b: { token: 'token-b', until } })
})

it('replaces the token of the same link', async () => {
  localStorage.setItem(KEY, JSON.stringify({ a: { token: 'before', until: inDays(3) } }))
  const until = inDays(7)
  give('after', until)
  const store = visit()
  await store.set(unlockSharedAtom, { shareId: 'a', password: 'open sesame' })
  expect(store.get(viewerTokensAtom)).toEqual({ a: { token: 'after', until } })
})

it.each([
  ['nothing', null],
  ['a text', '"junk"'],
  ['a list', '[1, 2]'],
  ['no JSON', '{'],
  ['other values', '{"a": "token", "b": {"token": 1, "until": 1}, "c": {"token": "c"}, "d": null}'],
])('reads %s in storage as no token', (_, stored) => {
  if (stored) localStorage.setItem(KEY, stored)
  expect(visit().get(viewerTokensAtom)).toEqual({})
})

it('keeps the token for this visit when storage refuses it', async () => {
  const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  onTestFinished(() => refusal.mockRestore())
  const until = inDays(7)
  give('token-a', until)
  const store = visit()
  await store.set(unlockSharedAtom, { shareId: 'a', password: 'open sesame' })
  expect(store.get(viewerTokensAtom)).toEqual({ a: { token: 'token-a', until } })
})

it('hands a refusal on and keeps nothing', async () => {
  const refusal = refusedBecause('SHARE_PASSWORD_WRONG', Code.PermissionDenied)
  unlock.mockRejectedValue(refusal)
  const store = visit()
  await expect(store.set(unlockSharedAtom, { shareId: 'a', password: 'guess' })).rejects.toBe(refusal)
  expect(localStorage.getItem(KEY)).toBeNull()
})
