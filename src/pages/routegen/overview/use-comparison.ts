import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { alignRangeStart } from '@/lib/granularity'
import { type CompareTo, comparisonRange, untilNow } from '../dashboards/compare-query'

// The window a stat asks about, in whole buckets from its start, and the one it is compared with, unless compare is
// off. The second is as long as the part of the first that has happened. The first keeps its end, since the server
// answers fastest for one no earlier than its own now.
export const useComparison = (range: TimeRange, granularity: Granularity, compareTo: CompareTo) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  // By its ends, since today picked again is a new range: its comparison would run to a later minute than the figure
  // beside it, which isn't asked for again.
  const fromMs = range.from.getTime()
  const toMs = range.to.getTime()
  return useMemo(() => {
    const selected = { from: new Date(fromMs), to: new Date(toMs) }
    const queried = { from: alignRangeStart(selected, granularity, timeZone), to: selected.to }
    if (compareTo === 'off') return { queried, comparison: undefined }
    const comparison = comparisonRange({ queried: untilNow(queried), selected, granularity, timeZone }, compareTo)
    return { queried, comparison }
  }, [fromMs, toMs, granularity, timeZone, compareTo])
}
