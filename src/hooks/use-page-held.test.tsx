import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { usePageHeld } from './use-page-held'

let visibility: DocumentVisibilityState = 'visible'

beforeEach(() => {
  visibility = 'visible'
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => vi.useRealTimers())

const fire = (type: 'focus' | 'blur') => act(() => window.dispatchEvent(new Event(type)))

const setVisibility = (next: DocumentVisibilityState) =>
  act(() => {
    visibility = next
    document.dispatchEvent(new Event('visibilitychange'))
  })

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

const open = () => {
  const { result } = renderHook(() => usePageHeld(1000))
  return () => result.current
}

it('is held once the page has been in front for the whole time', () => {
  const held = open()

  expect(held()).toBe(false)
  wait(999)
  expect(held()).toBe(false)
  wait(1)
  expect(held()).toBe(true)
})

// Closing the window over this one gives it focus, and the click already on its way lands here.
it.each(['focus', 'blur'] as const)('starts over on %s', type => {
  const held = open()
  wait(1000)

  fire(type)
  expect(held()).toBe(false)
  wait(999)
  expect(held()).toBe(false)
  wait(1)
  expect(held()).toBe(true)
})

it('keeps its hold through the first tap on a phone', () => {
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5)
  const held = open()
  wait(1000)

  fire('focus')
  expect(held()).toBe(true)
})

it('counts nothing while the tab is hidden, and starts over when it shows', () => {
  visibility = 'hidden'
  const held = open()
  wait(60_000)
  expect(held()).toBe(false)

  setVisibility('visible')
  wait(999)
  expect(held()).toBe(false)
  wait(1)
  expect(held()).toBe(true)

  setVisibility('hidden')
  expect(held()).toBe(false)
  wait(60_000)
  expect(held()).toBe(false)
})

// Two short looks aren't one long one.
it("doesn't add up the time before a break and after it", () => {
  const held = open()
  wait(600)
  fire('blur')
  fire('focus')
  wait(600)

  expect(held()).toBe(false)
})
