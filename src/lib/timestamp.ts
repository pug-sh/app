import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'

export const tsToDate = (ts: Timestamp | undefined) => {
  if (!ts) return null
  try {
    return timestampDate(ts)
  } catch (err) {
    console.error('Failed to parse timestamp:', ts, err)
    return null
  }
}

// protobuf-es returns an Invalid Date rather than throwing, so tsToDate's catch never fires and a
// bare null check passes it into Intl, which throws mid-render.
export const validDate = (d: Date | null) => {
  if (!d) return null
  if (Number.isNaN(d.getTime())) {
    console.error('dropping an out-of-range timestamp')
    return null
  }
  return d
}

// Built once: a toLocaleDateString or toLocaleTimeString call with options builds a new formatter each time (about
// 45µs), and every list row calls these.
const clockFormat = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})
const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const minuteFormat = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })

export const formatClock = (d: Date) => clockFormat.format(d)

// For usage-period bounds, which the server anchors in UTC; a local zone dates them a day off.
export const formatUTCDate = (d: Date) => {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

// For instants that are not calendar boundaries, which UTC would date a day off.
export const formatLocalDate = (d: Date) => {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export const formatDateTime = (d: Date) => `${dayFormat.format(d)}, ${minuteFormat.format(d)}`

export const toProtoTimeRange = (range: { from: Date; to: Date } | undefined) =>
  range ? { from: timestampFromDate(range.from), to: timestampFromDate(range.to) } : undefined
