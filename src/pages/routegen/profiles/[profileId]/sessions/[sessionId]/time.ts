import { t } from '@lingui/core/macro'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { tsToDate } from '@/lib/timestamp'

// An event's time in ms. The feed always sends one.
export const msOf = (event: ActivityEvent) => tsToDate(event.occurTime)?.getTime() ?? 0

export const formatDuration = (ms: number) => {
  if (ms < 1000) return t`< 1s`
  const total = Math.floor(ms / 1000)
  const seconds = total % 60
  if (total < 60) return t`${seconds}s`
  const minutes = Math.floor(total / 60) % 60
  if (total < 3600) return t`${minutes}m ${seconds}s`
  const hours = Math.floor(total / 3600)
  return t`${hours}h ${minutes}m`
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
