import { Code, ConnectError } from '@connectrpc/connect'
import { renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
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

const TOO_LARGE = 'the query is larger than 256 KiB; use fewer events, filters or values'

it("shows a refused query in the server's own words, without its code", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const refusal = new ConnectError(TOO_LARGE, Code.InvalidArgument)
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(refusal), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe(TOO_LARGE))
})

// Every consumer reads an empty error as none, and would draw an empty chart or a link no longer shared.
it('keeps the code on a refusal that says nothing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const refusal = new ConnectError('', Code.InvalidArgument)
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(refusal), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe('[invalid_argument]'))
})

it('keeps the code on any other failure', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const outage = new ConnectError('upstream connect error', Code.Unavailable)
  const { result } = renderHook(() => useDebouncedQuery('a', () => Promise.reject(outage), { debounceMs: 0 }))

  await waitFor(() => expect(result.current.error).toBe('[unavailable] upstream connect error'))
})
