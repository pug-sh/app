import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { reasonMessage } from '@/lib/error-reasons'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'

// Build a stable string key from an arbitrary query-input object. Proto fields are
// often bigint, which JSON.stringify rejects, so coerce those to strings.
export const stringifyQueryKey = (value: unknown) =>
  JSON.stringify(value, (_key, nextValue) => (typeof nextValue === 'bigint' ? nextValue.toString() : nextValue))

// How a server too old for a chart refuses it: one that can't add a retention up, whose newer words go on after these,
// and one that doesn't know the type, which it reads as none.
const TOO_OLD = /only supported for trends and segmentation$|insight_type: value is required$/m

const failureMessage = (err: unknown) => {
  if (err instanceof ConnectError) {
    // Fetch's own error, for a request that got no answer.
    if (err.cause instanceof TypeError) return t`Couldn't reach the server. Check your connection and try again.`
    if (TOO_OLD.test(err.rawMessage)) return t`This server doesn't support this kind of chart yet`
    // A refusal says what to change, so where we have no words for it, it shows as the server wrote it.
    if (err.code === Code.InvalidArgument && err.rawMessage) return reasonMessage(errorReason(err)) ?? err.rawMessage
    return rpcErrorMessage(err, t`Something went wrong. Please try again.`)
  }
  if (err instanceof Error) {
    const { message } = err
    return t`Unexpected error: ${message}`
  }
  return t`Query failed`
}

export const useDebouncedQuery = <T>(
  queryKey: string,
  // show puts an answer up before queryFn settles, for one it will replace.
  queryFn: (signal: AbortSignal, show: (data: T) => void) => Promise<T>,
  opts: { enabled?: boolean; debounceMs?: number } = {},
) => {
  const { enabled = true, debounceMs = 300 } = opts
  const [data, setData] = useState<T | undefined>(undefined)
  // The key `data` was fetched for. `data` deliberately survives a queryKey change so the previous
  // result stays on screen, and `loading` only flips in the effect below, so the render that
  // changes the query still reads stale data with loading false. Compare against the current key.
  const [dataKey, setDataKey] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryCount, setRetryCount] = useState(0)
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const queryFnRef = useRef(queryFn)
  queryFnRef.current = queryFn

  useEffect(() => {
    if (!enabled) {
      setData(undefined)
      setDataKey(undefined)
      setLoading(false)
      setError(null)
      return
    }

    let cancelled = false
    const controller = new AbortController()
    const show = (shown: T) => {
      if (cancelled) return
      setData(shown)
      setDataKey(queryKey)
    }
    setLoading(true)
    setError(null)
    clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(async () => {
      try {
        show(await queryFnRef.current(controller.signal, show))
      } catch (err) {
        if (!cancelled) {
          console.error(`Query failed [${queryKey.slice(0, 80)}]:`, err)
          setData(undefined)
          setDataKey(undefined)
          setError(failureMessage(err))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }, debounceMs)
    return () => {
      cancelled = true
      clearTimeout(debounceRef.current)
      controller.abort()
    }
  }, [queryKey, enabled, retryCount, debounceMs])

  const retry = useCallback(() => setRetryCount(c => c + 1), [])

  return { data, dataKey, loading, error, retry }
}
