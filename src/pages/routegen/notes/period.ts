import { t } from '@lingui/core/macro'
import type { TimeRange } from '@/components/date-range-picker'
import { readTimeGranularityQueryParams, writeTimeGranularityQueryParams } from '@/hooks/use-filter-query-params'
import { fmtDate, last3MonthsRange } from '@/lib/date-presets'

// The page's period, as its picker has it: undefined is all time.

// The server takes no note from before this.
const FIRST_NOTE = new Date(Date.UTC(2000, 0, 1))
// Where a period without an end is read up to, so that what is planned is in it.
const NO_END = new Date(Date.UTC(2100, 0, 1))

// What a period reads. One that ends today has no end. It is resolved as the period is picked: by the next day, the
// same end would read as one that is over.
export const noteWindow = (picked: TimeRange | undefined, now = new Date()) => {
  if (!picked) return { from: FIRST_NOTE, to: NO_END }
  const { from, to } = picked
  return { from, to: to.toDateString() === now.toDateString() ? NO_END : to }
}

// The address has what the period reads, as "Copy link" on a note writes it there too. So one without an end is told
// from its start, whichever day it is opened on.
export const readPeriod = (search?: string): TimeRange | undefined => {
  const { timeRange } = readTimeGranularityQueryParams(search)
  if (!timeRange) return last3MonthsRange()
  const { from, to } = timeRange
  if (to < NO_END) return timeRange
  if (from <= FIRST_NOTE) return undefined
  const day = fmtDate(from)
  return { from, to: new Date(), label: t`Since ${day}` }
}

// What tells one period in an address from another. The rest of the address can change by itself: a linked note goes
// from it once it is closed.
export const periodKey = (search: string) => {
  const { timeRange } = readTimeGranularityQueryParams(search)
  return timeRange ? `${timeRange.from.getTime()} ${timeRange.to.getTime()}` : ''
}

// The one the page opens on stays out of the address, or a shared link would hold on to today's three months.
export const writePeriod = (picked: TimeRange | undefined) => {
  const opensOnIt = picked?.label === last3MonthsRange().label
  writeTimeGranularityQueryParams({
    timeRange: opensOnIt ? undefined : { ...noteWindow(picked), label: picked?.label },
  })
}
