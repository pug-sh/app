import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import type { QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { insightsRPCAtom } from '@/api/rpc'
import type { TimeRange } from '@/components/date-range-picker'
import { projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { buildComparisonQuery, formatComparePeriodLabel, untilNow } from '../dashboards/compare-query'
import { drawnEvents } from './drawn-events'
import { resultFor } from './helpers'

export const usePriorPeriod = (
  current: QueryRequest | undefined,
  covered: TimeRange | undefined,
  selected: TimeRange | undefined,
  timeZone: string,
) => {
  const rpc = useAtomValue(insightsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  // The request can reach to the end of today. Compare only through the time the current answer covers.
  const compareWindow = useMemo(() => {
    if (!current || !covered || !selected) return undefined
    return {
      queried: untilNow(covered, Date.now()),
      selected,
      granularity: current.granularity,
      timeZone,
      byBucket: true,
    }
  }, [current, covered, selected, timeZone])
  const request = useMemo(
    () => compareWindow && buildComparisonQuery(current, compareWindow, 'prior'),
    [current, compareWindow],
  )
  const key = stringifyQueryKey({ project: headers?.['x-project-id'], request, timeZone })
  const { data, dataKey, error, loading, retry } = useDebouncedQuery(
    key,
    async signal => {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- the query is disabled without a request
      if (!request) throw new Error('Missing prior period query')
      return resultFor(request, await rpc.query(request, { headers, signal }))
    },
    { enabled: !!request, debounceMs: 0 },
  )
  return useMemo(() => {
    if (!request || !compareWindow) return {}
    const label = formatComparePeriodLabel(compareWindow)
    if (error) return { label, failed: { label, retry } }
    if (dataKey !== key || !data) return { label, loading }
    const { spec, result, granularity, fillRange, coveredRange } = data
    const drawn = drawnEvents(spec, result)
    if (result.case === 'funnel') return { label, funnel: data, drawn }
    if (result.case !== 'trends') return { label, loading }
    const { series } = result.value
    if (series.every(entry => entry.points.length === 0)) return { label, empty: true }
    return { label, trends: { series, label, granularity, fillRange, coveredRange }, drawn }
  }, [request, compareWindow, error, data, dataKey, key, loading, retry])
}
