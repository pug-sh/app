import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useRef } from 'react'
import { isKindUnseen } from '@/lib/event-names'
import { isSavedKind, kindsOf } from '@/lib/saved-events'
import { askForEventsAtom, knownEventsAtom } from '@/pages/routegen/events/filter-schema.atoms'
import { useSavedEvents } from './use-saved-events'

const ASK_EVERY_MS = 60_000
const NONE: readonly string[] = []

// Once a minute, and as somebody comes back to the tab. Never while nobody looks at it.
const everyMinuteInFront = (run: () => void) => {
  const runInFront = () => {
    if (!document.hidden) run()
  }
  const timer = setInterval(runInFront, ASK_EVERY_MS)
  document.addEventListener('visibilitychange', runInFront)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', runInFront)
  }
}

/** The same list for as long as it holds the same names. */
export const useStable = (names: string[]) => {
  const key = JSON.stringify(names)
  return useMemo<readonly string[]>(() => JSON.parse(key), [key])
}

/**
 * Those of a page's events that haven't come in, for the page to say so. While it does, it asks for them once a minute,
 * and never in a tab that nobody looks at. There are none where nobody can tell. A saved event is one of them until one
 * of the events that it counts is in.
 */
export const useUnseen = (
  kinds: readonly string[],
  {
    drawn = NONE,
    before = NONE,
    answer,
    loading,
    onArrival,
  }: {
    // The events that the page's own answer has something of. It can have it before the list of names does.
    drawn?: readonly string[]
    // Those that something else shows to have been in before. That answer can still lack what came in since.
    before?: readonly string[]
    // That answer. An event that comes in after it is still missing from it, and so stays until the next one is there.
    answer?: object
    // Whether the next one is on its way, from a page that says nothing of one that failed. It is asked for again then.
    loading?: boolean
    // Asks for the next one. Runs once an event has come in that this one lacks.
    onArrival?: () => void
  } = {},
) => {
  const known = useAtomValue(knownEventsAtom)
  const ask = useSetAtom(askForEventsAtom)
  const { events: saved } = useSavedEvents(kinds.some(isSavedKind))
  const missing = useStable([...new Set(kinds)].filter(kind => isKindUnseen(known, kind, saved)))
  const awaited = useStable([...new Set(missing.flatMap(kind => kindsOf(kind, saved) ?? []))])

  const said = useRef({ answer, kinds: NONE })
  const stays = (kind: string) => !!answer && said.current.answer === answer && said.current.kinds.includes(kind)
  const isIn = (kind: string) => drawn.includes(kind) || before.includes(kind)
  const unseen = useStable([...new Set(kinds)].filter(kind => (missing.includes(kind) || stays(kind)) && !isIn(kind)))
  useEffect(() => {
    said.current = { answer, kinds: unseen }
  }, [answer, unseen])

  useEffect(() => {
    if (awaited.length === 0) return
    const askNow = () => void ask(awaited)
    if (!document.hidden) askNow()
    return everyMinuteInFront(askNow)
  }, [awaited, ask])

  // In by now, though the page's answer is still the one from before.
  const isLate = unseen.some(kind => !missing.includes(kind))
  const askAgain = useRef(onArrival)
  askAgain.current = onArrival
  useEffect(() => {
    if (!isLate || loading !== false) return
    return everyMinuteInFront(() => askAgain.current?.())
  }, [isLate, loading])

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
