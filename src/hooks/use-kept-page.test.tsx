import { renderHook } from '@testing-library/react'
import { expect, it } from 'vitest'
import { chartEntry } from '@/lib/page-entry'
import { useKeptPage } from './use-kept-page'

const visit = () => renderHook(() => useKeptPage<string>()).result.current

it('gives a page what it kept at this entry of the history, and nothing at another', () => {
  const first = chartEntry()
  window.history.pushState(first, '', '/p/p1/events')
  const [none, keep] = visit()
  expect(none).toBeUndefined()
  keep('u-1')
  expect(visit()[0]).toBe('u-1')

  window.history.pushState({ openedChart: first.openedChart + 1 }, '', '/p/p1/events')
  expect(visit()[0]).toBeUndefined()
})

// A reload forgets what was kept and leaves the entries, so two without a key can be on filters of their own.
it('gives nothing at an entry with another address', () => {
  window.history.pushState(null, '', '/p/p1/events')
  visit()[1]('u-1')
  window.history.pushState(null, '', '/p/p1/events?bots=1')
  expect(visit()[0]).toBeUndefined()
})

// The click that starts the open page afresh changes the entry at once, and an effect of the old page can still follow.
it('keeps nothing at an entry that is no longer its own', () => {
  window.history.pushState(null, '', '/p/p1/events')
  const [, keep] = visit()
  window.history.pushState(chartEntry(), '', '/p/p1/events')
  keep('u-1')
  expect(visit()[0]).toBeUndefined()
})
