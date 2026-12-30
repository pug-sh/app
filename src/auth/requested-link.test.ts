import { beforeEach, expect, it, vi } from 'vitest'

const KEY = 'pug:requested-link'
const ago = (minutes: number) => JSON.stringify({ email: 'you@example.com', at: Date.now() - minutes * 60_000 })

// As on a new visit, which runs the module again.
const visit = () => {
  vi.resetModules()
  return import('./requested-link')
}

beforeEach(() => localStorage.clear())

it('clears an address away on the first visit after its link stopped working', async () => {
  localStorage.setItem(KEY, ago(14))
  await visit()
  expect(localStorage.getItem(KEY)).not.toBeNull()

  localStorage.setItem(KEY, ago(15))
  await visit()
  expect(localStorage.getItem(KEY)).toBeNull()
})

it.each([
  ['nothing', null],
  ['something else', '"you@example.com"'],
  ['no JSON', 'you@example.com'],
  ['no time', JSON.stringify({ email: 'you@example.com' })],
  ['no address', JSON.stringify({ at: Date.now() })],
  // By a clock that was set back since.
  ['a time to come', ago(-1)],
])('knows no address from %s', async (_, stored) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { isRequestedLink } = await visit()
  if (stored) localStorage.setItem(KEY, stored)

  expect(isRequestedLink('you@example.com')).toBe(false)
})

it('goes on where the browser stores nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const blocked = () => {
    throw new DOMException('blocked', 'SecurityError')
  }
  for (const call of ['getItem', 'setItem', 'removeItem'] as const) {
    vi.spyOn(localStorage, call).mockImplementation(blocked)
  }
  const { forgetRequestedLink, isRequestedLink, rememberRequestedLink } = await visit()

  rememberRequestedLink('you@example.com')
  expect(isRequestedLink('you@example.com')).toBe(false)
  forgetRequestedLink()
})
