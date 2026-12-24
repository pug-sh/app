import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { dateFormat } from './intl'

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

export const formatClock = (d: Date) =>
  dateFormat({ hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d)

// For usage-period bounds, which the server anchors in UTC; a local zone dates them a day off.
export const formatUTCDate = (d: Date) =>
  dateFormat({ month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(d)

// For instants that are not calendar boundaries, which UTC would date a day off.
export const formatLocalDate = (d: Date) => dateFormat({ month: 'short', day: 'numeric', year: 'numeric' }).format(d)

// Joined here, since a browser may put its own mark between the two.
export const formatDateTime = (d: Date) => {
  const day = dateFormat({ month: 'short', day: 'numeric' }).format(d)
  const time = dateFormat({ hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  return t`${day}, ${time}`
}

export const toProtoTimeRange = (range: { from: Date; to: Date } | undefined) =>
  range ? { from: timestampFromDate(range.from), to: timestampFromDate(range.to) } : undefined
