import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { dedupeVisitors, LIVE_POLL_MS, LIVE_WINDOW_MS } from '@/components/live-map/live-visitors'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { fetchLiveEventsAtom } from './live.atoms'

// An event never changes once it is in, so one already here keeps its object, and nothing drawn from it draws again.
const keepKnown = (known: ActivityEvent[], next: ActivityEvent[]) => {
  const byId = new Map(known.map(event => [event.eventId, event]))
  const kept = next.map(event => (event.eventId && byId.get(event.eventId)) || event)
  return kept.length === known.length && kept.every((event, i) => event === known[i]) ? known : kept
}

// Polls every event kind in the active window.
// `arrivals` is the count of visitors that appeared since the previous successful poll, used
// for the "+N" liveness cue.
export const useLiveEvents = () => {
  const project = useAtomValue(activeProjectAtom)
  const projectId = project?.id
  const fetchEvents = useSetAtom(fetchLiveEventsAtom)
  const [includeBots, setIncludeBots] = useIncludeBots()

  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [answered, setAnswered] = useState('')
  const [windowMs, setWindowMs] = useState(LIVE_WINDOW_MS)
  const [arrivals, setArrivals] = useState(0)

  const windowRef = useRef(windowMs)
  windowRef.current = windowMs
  const seenRef = useRef<Set<string> | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(async () => {
    if (!projectId) return
    const seq = ++requestRef.current
    const asked = `${windowRef.current}/${includeBots}`
    try {
      const resp = await fetchEvents({ projectId, windowMs: windowRef.current, includeBots })
      // Flipping the bot toggle re-issues mid-poll; without this the older answer can land last
      // and paint bot rows under a "Bots hidden" label.
      if (seq !== requestRef.current) return
      setError(null)
      setEvents(known => keepKnown(known, resp.events))
      setAnswered(asked)
      setLastUpdated(new Date())

      const ids = new Set(dedupeVisitors(resp.events).map(v => v.distinctId))
      const prev = seenRef.current
      if (prev) {
        let added = 0
        for (const id of ids) if (!prev.has(id)) added++
        setArrivals(added)
      }
      seenRef.current = ids
    } catch (err) {
      if (seq !== requestRef.current) return
      console.error('activity.getEventExplorer failed:', err)
      setError(rpcErrorMessage(err, t`Failed to load live activity`))
    } finally {
      if (seq === requestRef.current) setLoading(false)
    }
  }, [fetchEvents, projectId, includeBots])

  // Re-poll on mount and whenever the window or the bot toggle changes. Both are different
  // questions, not a slow refresh. The reset matters for the flag too: without it every newly
  // visible bot would register as a "+N" arrival on the next poll.
  useEffect(() => {
    if (!project) return
    setLoading(true)
    setError(null)
    seenRef.current = null
    setArrivals(0)

    let id: number | undefined
    const start = () => {
      load()
      id = window.setInterval(load, LIVE_POLL_MS)
    }
    const stop = () => {
      window.clearInterval(id)
      id = undefined
    }
    // A background tab's timers are throttled, never stopped, so the interval itself has to go while
    // nobody is looking. Coming back polls at once rather than leaving the map stale for a tick, and
    // forgets the last poll like any other new question: everyone who turned up meanwhile would
    // otherwise register as a "+N" arrival.
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop()
      } else if (id === undefined) {
        seenRef.current = null
        setArrivals(0)
        start()
      }
    }

    if (!document.hidden) start()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stop()
    }
  }, [load, project, windowMs])

  return {
    events,
    loading,
    error,
    // Null until answered. Visitors stay up while a changed window loads, but none would read as its answer.
    lastUpdated: events.length > 0 || answered === `${windowMs}/${includeBots}` ? lastUpdated : null,
    windowMs,
    setWindowMs,
    arrivals,
    reload: () => {
      setError(null)
      load()
    },
    includeBots,
    setIncludeBots,
  }
}
