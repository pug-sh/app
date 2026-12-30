import { createStore } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { jwtAtom } from '@/auth/jwt.atoms'
import { jwtFor } from '@/test/jwt'
import { watchedAtom } from './watched.atoms'

let store: ReturnType<typeof createStore>
beforeEach(() => {
  localStorage.clear()
  store = createStore()
  store.set(jwtAtom, jwtFor('ana'))
})

// Each change is written to the browser's storage.
it('keeps the furthest that a replay was watched, and changes once a second', () => {
  const change = vi.fn()
  store.sub(watchedAtom, change)
  for (let at = 0; at <= 2500; at += 16) store.set(watchedAtom, 's1', at)
  store.set(watchedAtom, 's1', 400)
  expect(store.get(watchedAtom)).toEqual({ s1: 3 })
  expect(change).toHaveBeenCalledTimes(3)
  expect(JSON.parse(localStorage.getItem('pug:replaysWatched')!).upTo).toEqual({ s1: 3 })
})

it("is one person's own", () => {
  store.set(watchedAtom, 's1', 1000)
  store.set(jwtAtom, jwtFor('ben'))
  expect(store.get(watchedAtom)).toEqual({})
  store.set(watchedAtom, 's2', 1000)
  expect(store.get(watchedAtom)).toEqual({ s2: 1 })
  store.set(jwtAtom, '')
  store.set(watchedAtom, 's3', 1000)
  expect(store.get(watchedAtom)).toEqual({})
})

it('forgets those watched longest ago', () => {
  for (let i = 0; i < 501; i++) store.set(watchedAtom, `s${i}`, 1000)
  store.set(watchedAtom, 's1', 2000)
  store.set(watchedAtom, 'last', 1000)
  const kept = Object.keys(store.get(watchedAtom))
  expect(kept).toHaveLength(500)
  expect(kept.slice(-2)).toEqual(['s1', 'last'])
  expect(kept).not.toContain('s2')
})
