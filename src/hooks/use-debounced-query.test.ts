import { Code, ConnectError } from '@connectrpc/connect'
import { renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import unknownType from '@/pages/routegen/overview/__fixtures__/session-stats-unknown-type.json'
import { errorFromBody, refusedBecause, refusedOn } from '@/test/rpc-errors'
import { useDebouncedQuery } from './use-debounced-query'

const pendingQuery = (signals: AbortSignal[]) => (signal: AbortSignal) => {
  signals.push(signal)
  return new Promise<never>(() => {})
}

it('aborts the request a new key replaces', async () => {
  const signals: AbortSignal[] = []
  const { rerender } = renderHook(
    ({ queryKey }) => useDebouncedQuery(queryKey, pendingQuery(signals), { debounceMs: 0 }),
    {
      initialProps: { queryKey: 'a' },
    },
  )
  await waitFor(() => expect(signals).toHaveLength(1))

  rerender({ queryKey: 'b' })

  expect(signals[0].aborted).toBe(true)
  await waitFor(() => expect(signals).toHaveLength(2))
  expect(signals[1].aborted).toBe(false)
})

it('keeps retry stable across renders, so memoized consumers can skip', () => {
  const { result, rerender } = renderHook(() => useDebouncedQuery('a', pendingQuery([]), { enabled: false }))
  const first = result.current.retry

  rerender()

  expect(result.current.retry).toBe(first)
})

it("shows a refused query in the server's own words, without its code", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const refusal = refusedBecause('INVALID_INSIGHT_QUERY')
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(refusal), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe('refused'))
})

const measureRefused = (where: string) =>
  new ConnectError(
    `validation error: spec: SUM/AVG/MIN/MAX aggregation types are only supported for ${where}`,
    Code.InvalidArgument,
  )

it.each([
  [
    'a sum in Retention that it is too old for',
    measureRefused('trends and segmentation'),
    "This server doesn't support this kind of chart yet",
  ],
  [
    'an average there, which no server takes',
    measureRefused('trends and segmentation, and SUM for the second event of retention'),
    'validation error: spec: SUM/AVG/MIN/MAX aggregation types are only supported for trends and segmentation, and SUM for the second event of retention',
  ],
  [
    'a kind of chart that it has never heard of',
    errorFromBody(unknownType),
    "This server doesn't support this kind of chart yet",
  ],
  ['anything else in a chart', refusedOn(Code.InvalidArgument, 'spec.events'), 'validation errors'],
])('says why a server refuses %s', async (_, refusal, message) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(refusal), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe(message))
})

it("says a reason in the app's words, without its code", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const busy = refusedBecause('TOO_MANY_QUERIES', Code.ResourceExhausted)
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(busy), { debounceMs: 0 }))

  await waitFor(() =>
    expect(result.current.error).toBe('This project has too many queries running. Try again in a moment.'),
  )
})

it.each([
  [
    'a request that got no answer',
    ConnectError.from(new TypeError('Failed to fetch')),
    "Couldn't reach the server. Check your connection and try again.",
  ],
  [
    'an outage',
    new ConnectError('upstream connect error', Code.Unavailable),
    "The server isn't available right now. Try again in a few minutes.",
  ],
  ['a server fault', new ConnectError('internal error', Code.Internal), 'Something went wrong. Please try again.'],
  // Every consumer reads an empty error as none, and would draw an empty chart or a link no longer shared.
  [
    'a refusal that says nothing',
    new ConnectError('', Code.InvalidArgument),
    'Something went wrong. Please try again.',
  ],
])('says what happened, without the code, for %s', async (_, failure, message) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(failure), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe(message))
})
