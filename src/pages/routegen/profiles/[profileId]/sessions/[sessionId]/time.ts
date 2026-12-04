import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { tsToDate } from '@/lib/timestamp'

// An event's time in ms. The feed always sends one.
export const msOf = (event: ActivityEvent) => tsToDate(event.occurTime)?.getTime() ?? 0

export const formatDuration = (ms: number) => {
  if (ms < 1000) return '< 1s'
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

const twoDigits = (n: number) => String(n).padStart(2, '0')

// A time into the session, as a replay's clock reads it: `0:12`, `1:10`, `1:02:03`.
export const replayClock = (ms: number) => {
  const s = Math.floor(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor(s / 60) % 60
  if (h > 0) return `${h}:${twoDigits(m)}:${twoDigits(s % 60)}`
  return `${m}:${twoDigits(s % 60)}`
}
