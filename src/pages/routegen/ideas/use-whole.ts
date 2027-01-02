import { useAtomValue, useSetAtom } from 'jotai'
import { useCallback, useEffect, useState } from 'react'
import type { Thing } from './piles'
import { loadWholeAtom, wholeOf, wholesAtom } from './searches.atoms'

/**
 * Everything about what stands large. What pug tried by itself comes without its months and systems, so those are asked
 * for at once: they are there before somebody opens it. After a failure it goes on with what is known.
 */
export const useWhole = ({ idea, isFound }: Thing<unknown>) => {
  const load = useSetAtom(loadWholeAtom)
  const whole = wholeOf(idea, useAtomValue(wholesAtom))
  const isMissing = isFound && !whole
  const [hasFailed, setHasFailed] = useState(false)
  const [isAsking, setIsAsking] = useState(false)

  const ask = useCallback(async () => {
    setIsAsking(true)
    setHasFailed(!(await load(idea)))
    setIsAsking(false)
  }, [load, idea])

  useEffect(() => {
    if (isMissing) void ask()
  }, [isMissing, ask])

  return { idea: whole ?? idea, isLoading: isMissing && !hasFailed, hasFailed: isMissing && hasFailed, isAsking, ask }
}
