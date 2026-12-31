import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useRef } from 'react'
import { isUnseen } from '@/lib/event-names'
import { askForEventsAtom, knownEventsAtom } from '@/pages/routegen/events/filter-schema.atoms'

const ASK_EVERY_MS = 60_000
const NONE: readonly string[] = []

// The same list for as long as it holds the same names.
const useStable = (names: string[]) => {
  const key = JSON.stringify(names)
  return useMemo<readonly string[]>(() => JSON.parse(key), [key])
}

/**
 * Those of a page's events that haven't come in, for the page to say so. While it does, it asks for them once a minute,
 * and never in a tab that nobody looks at. There are none where nobody can tell.
 */
export const useUnseen = (
  kinds: readonly string[],
  {
    drawn = NONE,
    answer,
    onArrival,
  }: {
    // The events that the page's own answer has something of. It can have it before the list of names does.
    drawn?: readonly string[]
    // That answer. An event that comes in after it is still missing from it, and so stays until the next one is there.
    answer?: object
    // Asks for the next one. Runs once an event has come in that the page said was missing.
    onArrival?: () => void
  } = {},
) => {
  const known = useAtomValue(knownEventsAtom)
  const ask = useSetAtom(askForEventsAtom)
  const missing = useStable(known ? [...new Set(kinds)].filter(kind => isUnseen(known, kind)) : [])

  const said = useRef({ answer, kinds: NONE })
  const stays = (kind: string) => !!answer && said.current.answer === answer && said.current.kinds.includes(kind)
  const unseen = useStable(
    [...new Set(kinds)].filter(kind => (missing.includes(kind) || stays(kind)) && !drawn.includes(kind)),
  )
  useEffect(() => {
    said.current = { answer, kinds: unseen }
  }, [answer, unseen])

  useEffect(() => {
    if (missing.length === 0) return
    const askInFront = () => {
      if (!document.hidden) void ask(missing)
    }
    askInFront()
    const timer = setInterval(askInFront, ASK_EVERY_MS)
    document.addEventListener('visibilitychange', askInFront)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', askInFront)
    }
  }, [missing, ask])

  const waitedFor = useRef(NONE)
  useEffect(() => {
    // The list is read again now and then, and nothing has come in meanwhile.
    if (!known) return
    const hasComeIn = (kind: string) => kinds.includes(kind) && !missing.includes(kind) && !drawn.includes(kind)
    const isArrival = waitedFor.current.some(hasComeIn)
    waitedFor.current = missing
    if (isArrival) onArrival?.()
  })

  return unseen
}
