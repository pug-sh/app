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

const onTouchDevice = (userAgent: string) => {
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(5)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

it.each([
  [
    'an iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  ],
  ['an Android phone', 'Mozilla/5.0 (Android 16; Mobile; rv:147.0) Gecko/147.0 Firefox/147.0'],
  ['an iPad', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'],
])('keeps its hold through the first tap on %s', (_device, userAgent) => {
  onTouchDevice(userAgent)
  const held = open()
  wait(1000)

  fire('focus')
  expect(held()).toBe(true)
})

// Its windows overlap like a laptop's, whether or not it has a mouse.
it.each([
  [
    'a Windows tablet',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  ],
  [
    'an Android tablet',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
  ],
])('starts over on %s, too', (_device, userAgent) => {
  onTouchDevice(userAgent)
  const held = open()
  wait(1000)

  fire('focus')
  expect(held()).toBe(false)
})

// An iPad calls itself a Mac as well, and touch points don't tell them apart: a MacBook can have a touch screen.
it.each([
  ['a Mac', 0],
  ['a MacBook with a touch screen', 5],
])('starts over on %s', (_device, touchPoints) => {
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(touchPoints)
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:147.0) Gecko/20100101 Firefox/147.0',
  )
  // The trackpad hovers. happy-dom would say that nothing does next to a touch screen.
  vi.spyOn(window, 'matchMedia').mockImplementation(
    query => ({ matches: query.includes('hover: hover') }) as MediaQueryList,
  )
  const held = open()
  wait(1000)

  fire('focus')
  expect(held()).toBe(false)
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
