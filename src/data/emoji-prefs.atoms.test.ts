import { createStore } from 'jotai'
import { afterEach, expect, it, vi } from 'vitest'
import { emojiPrefsAtom, withRecent } from './emoji-prefs.atoms'

const e = (...codePoints: number[]) => String.fromCodePoint(...codePoints)
const ROCKET = e(0x1f680)
const PACKAGE = e(0x1f4e6)
const DOG_JOINED_TO_A_ROCKET = e(0x1f436, 0x200d, 0x1f680)

// One atom a person for the page's life, so each test is another person.
let person = 0
const nextPerson = () => `cust-${person++}`

afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps each person their own', () => {
  const store = createStore()
  const [ada, grace] = [nextPerson(), nextPerson()]

  store.set(emojiPrefsAtom(ada), { skinTone: 'medium', recent: [ROCKET] })
  store.set(emojiPrefsAtom(ada), { skinTone: 'dark' })

  expect(store.get(emojiPrefsAtom(ada))).toEqual({ skinTone: 'dark', recent: [ROCKET] })
  expect(store.get(emojiPrefsAtom(grace))).toEqual({ skinTone: 'none', recent: [] })
  expect(JSON.parse(localStorage.getItem(`pug:emoji:${ada}`) ?? '')).toEqual({ skinTone: 'dark', recent: [ROCKET] })
})

it.each([
  ['nothing it knows', '"rocket"', { skinTone: 'none', recent: [] }],
  [
    'a tone and emoji it does not know',
    JSON.stringify({ skinTone: 'green', recent: [7, 'x', ROCKET, DOG_JOINED_TO_A_ROCKET] }),
    { skinTone: 'none', recent: [ROCKET] },
  ],
])('reads %s as unset', (_name, stored, prefs) => {
  const customerId = nextPerson()
  localStorage.setItem(`pug:emoji:${customerId}`, stored)

  expect(createStore().get(emojiPrefsAtom(customerId))).toEqual(prefs)
})

it('holds for the session when the browser refuses to store it', () => {
  const store = createStore()
  const prefs = emojiPrefsAtom(nextPerson())
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

  store.set(prefs, { skinTone: 'light' })

  expect(store.get(prefs).skinTone).toBe('light')
})

it('puts a used emoji first, once however it is spelled, and keeps 16', () => {
  expect(withRecent([ROCKET, PACKAGE + e(0xfe0f)], PACKAGE)).toEqual([PACKAGE, ROCKET])

  const faces = Array.from({ length: 16 }, (_, i) => e(0x1f600 + i))
  expect(withRecent(faces, ROCKET)).toEqual([ROCKET, ...faces.slice(0, 15)])
})
