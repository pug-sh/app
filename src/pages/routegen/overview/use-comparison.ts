import { useAtomValue } from 'jotai'
import { useMemo, useState } from 'react'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { alignRangeStart } from '@/lib/granularity'
import { type CompareTo, comparisonRange, untilNow } from '../dashboards/compare-query'

// The window a stat asks about, in whole buckets from its start, and the one it is compared with, unless compare is
// off. The second is as long as the part of the first that had happened when the figure beside it was asked for. The
// first keeps its end, since the server answers fastest for one no earlier than its own now.
//
// `figure` names the request for that figure, and `renew` is for asking it again. Between the two, the comparison would
// run to another minute than the figure, which reads as a fall or a rise.
export const useComparison = (range: TimeRange, granularity: Granularity, compareTo: CompareTo, figure: string) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  // State, since React may drop a memo.
  const [asked, setAsked] = useState(() => ({ figure, at: Date.now() }))
  if (asked.figure !== figure) setAsked({ figure, at: Date.now() })

  // By its ends, since today picked again is a new range and asks for nothing.
  const fromMs = range.from.getTime()
  const toMs = range.to.getTime()
  const windows = useMemo(() => {
    const selected = { from: new Date(fromMs), to: new Date(toMs) }
    const queried = { from: alignRangeStart(selected, granularity, timeZone), to: selected.to }
    if (compareTo === 'off') return { queried, comparison: undefined }
    const happened = untilNow(queried, asked.at)
    return { queried, comparison: comparisonRange({ queried: happened, selected, granularity, timeZone }, compareTo) }
  }, [fromMs, toMs, granularity, timeZone, compareTo, asked.at])
  return { ...windows, renew: () => setAsked({ figure, at: Date.now() }) }
}
