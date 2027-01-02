import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useCopyToClipboard } from './use-copy-to-clipboard'

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
})
afterEach(() => {
  vi.useRealTimers()
})

const mount = () => {
  const { result, unmount } = renderHook(() => useCopyToClipboard())
  const press = () => act(async () => void (await result.current.copy('a text')))
  const wait = (ms: number) => act(async () => void vi.advanceTimersByTime(ms))
  return { result, unmount, press, wait }
}

it('says that it was copied for two seconds after the last press', async () => {
  const { result, press, wait } = mount()
  expect(result.current.copied).toBe(false)
  await press()
  await wait(1500)
  await press()
  await wait(1999)
  expect(result.current.copied).toBe(true)
  await wait(1)
  expect(result.current.copied).toBe(false)
})

// Both land in one render.
it.each(['just after', 'just before'])(
  "gives a copy its own two seconds that lands %s the last one's ran out",
  async when => {
    const { result, press, wait } = mount()
    await press()
    await act(async () => {
      if (when === 'just after') vi.advanceTimersByTime(2000)
      await result.current.copy('a text')
      if (when === 'just before') vi.advanceTimersByTime(2000)
    })
    expect(result.current.copied).toBe(true)
    await wait(2000)
    expect(result.current.copied).toBe(false)
  },
)

it('leaves no timer behind', async () => {
  const { unmount, press } = mount()
  await press()
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('starts none for a text that comes once it is gone', async () => {
  let arrive = (_text: string) => {}
  const { result, unmount } = mount()
  const copying = result.current.copy(new Promise<string>(resolve => (arrive = resolve)))
  unmount()
  arrive('a text')
  expect(await copying).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
