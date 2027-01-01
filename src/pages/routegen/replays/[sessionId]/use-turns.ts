import { useEffect, useMemo, useRef, useState } from 'react'
import { useDebouncedQuery } from '@/hooks/use-debounced-query'
import type { PageLoad, Part, Turn } from './turns'

// How long the slider has to rest on a part before it is loaded.
const REST_MS = 150

const keyOf = (part: Part | undefined) => part?.loads.map(({ streamId }) => streamId).join() ?? ''

// The turns of the part that plays, undefined until they are loaded. The next part is loaded ahead, and the one before
// is kept. `shown` is what is in sight over the whole visit: in a part that isn't loaded yet, all of its page loads.
export const useTurns = (parts: Part[], index: number, load: (part: Part, signal: AbortSignal) => Promise<Turn[]>) => {
  const { current: kept } = useRef(new Map<string, { turns: Promise<Turn[]>; stop: AbortController }>())
  const [seen, setSeen] = useState<Record<string, PageLoad[]>>({})

  const get = (part: Part) => {
    const key = keyOf(part)
    const found = kept.get(key)
    if (found) return found.turns
    const stop = new AbortController()
    const turns = load(part, stop.signal)
    kept.set(key, { turns, stop })
    turns.then(
      turns => setSeen(seen => ({ ...seen, [key]: turns.map(({ load, from, to }) => ({ ...load, from, to })) })),
      () => {
        // One that was stopped can fail after it was asked for again.
        if (kept.get(key)?.turns === turns) kept.delete(key)
      },
    )
    return turns
  }
  const dropBut = (near: string[]) => {
    for (const [key, { stop }] of kept) {
      if (near.includes(key)) continue
      stop.abort()
      kept.delete(key)
    }
  }
  useEffect(() => () => dropBut([]), [])

  const part = parts[index]
  const [before, key, next] = [parts[index - 1], part, parts[index + 1]].map(keyOf)
  const { data, dataKey, error, retry } = useDebouncedQuery(
    key,
    async signal => {
      if (kept.size > 0 && !kept.has(key)) await new Promise(resolve => setTimeout(resolve, REST_MS))
      signal.throwIfAborted()
      dropBut([before, key, next])
      return get(part)
    },
    { enabled: !!part, debounceMs: 0 },
  )
  const turns = dataKey === key ? data : undefined

  // If this fails, it is asked for again once the replay gets there.
  useEffect(() => {
    if (turns && next) void get(parts[index + 1])
  }, [turns, next])

  const shown = useMemo(() => parts.flatMap(part => seen[keyOf(part)] ?? part.loads), [parts, seen])

  return { turns, shown, error, retry }
}
