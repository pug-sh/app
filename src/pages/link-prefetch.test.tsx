import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { LinkPrefetch } from './link-prefetch'
import { routes } from './routes'

const prefetch = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers()
  for (const { component } of Object.values(routes)) vi.spyOn(component, 'prefetch').mockImplementation(prefetch)
  render(
    <Router hook={memoryLocation({ path: '/' }).hook}>
      <LinkPrefetch />
      <a href="/p/p1/events">
        <span>Events</span>
      </a>
      <a href="https://example.com/p/p1/members">Elsewhere</a>
      <p>Text</p>
    </Router>,
  )
})

afterEach(() => vi.useRealTimers())

const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms))

it.each([
  ['pointed at', fireEvent.pointerOver],
  ['focused', fireEvent.focusIn],
])("downloads a page's code once its link is %s for a moment", async (_, reach) => {
  reach(screen.getByText('Events'))
  await wait(50)
  expect(prefetch).not.toHaveBeenCalled()

  await wait(100)
  expect(vi.mocked(routes['/p/:projectId/events'].component.prefetch)).toHaveBeenCalledOnce()
  expect(prefetch).toHaveBeenCalledOnce()
})

it('downloads it at once when pressed', async () => {
  fireEvent.pointerDown(screen.getByText('Events'))
  await wait(0)
  expect(prefetch).toHaveBeenCalledOnce()
})

it('downloads nothing for a link the pointer only crosses, or one to another site', async () => {
  fireEvent.pointerOver(screen.getByText('Events'))
  fireEvent.pointerOver(screen.getByText('Text'))
  await wait(100)
  fireEvent.pointerOver(screen.getByText('Elsewhere'))
  await wait(100)
  expect(prefetch).not.toHaveBeenCalled()
})
