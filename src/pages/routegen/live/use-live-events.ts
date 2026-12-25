import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import {
  dedupeVisitors,
  LIVE_PAGE_SIZE,
  LIVE_POLL_MS,
  LIVE_WINDOW_MS,
  liveTimeRange,
} from '@/components/live-map/live-visitors'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { toProtoTimeRange } from '@/lib/timestamp'

// Polls every event kind in the active window. No `events` filter is sent: the backend
// has no live stream (all RPCs are unary), so we pull the whole window and filter client-side.
// `arrivals` is the count of visitors that appeared since the previous successful poll, used
// for the "+N" liveness cue.
export const useLiveEvents = () => {
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const activityRPC = useAtomValue(activityRPCAtom)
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
    if (!headers) return
    const seq = ++requestRef.current
    const asked = `${windowRef.current}/${includeBots}`
    try {
      const range = liveTimeRange(windowRef.current)
      const resp = await activityRPC.getEventExplorer(
        {
          timeRange: create(TimeRangeSchema, toProtoTimeRange(range)),
          pageSize: LIVE_PAGE_SIZE,
          pageToken: '',
          events: [],
          includeBots,
        },
        { headers },
      )
      // Flipping the bot toggle re-issues mid-poll; without this the older answer can land last
      // and paint bot rows under a "Bots hidden" label.
      if (seq !== requestRef.current) return
      setError(null)
      setEvents(resp.events)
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
  }, [activityRPC, headers, includeBots])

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
