import { create } from '@bufbuild/protobuf'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import type { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { type Granularity, type QueryRequest, QueryRequestSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { queryInsights } from '@/api/insights-query'
import { insightsRPCAtom } from '@/api/rpc'
import type { TimeRange } from '@/components/date-range-picker'
import { activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { alignRangeStart } from '@/lib/granularity'
import { toProtoTimeRange } from '@/lib/timestamp'
import { countryCountsFromTopKRows } from '../insights/map'
import { getInitialGranularity, getProtoRange } from './query'

type ActivityMapDataProps = {
  query: QueryRequest | undefined
  defaultTimeRange: TimeRangePreset | undefined
  timeRangeOverride?: TimeRange
  granularityOverride?: Granularity
  queryKeyPrefix: string
}

export const useActivityMapData = ({
  query,
  defaultTimeRange,
  timeRangeOverride,
  granularityOverride,
  queryKeyPrefix,
}: ActivityMapDataProps) => {
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)

  // Key the memo on the embedded range's *content* (primitive millis), not on `query`'s identity. Callers rebuild
  // `query` inline each render, so keying on identity would resolve the preset again with a new Date() every render.
  // timeRange.to would move on, the stringified queryKey with it, and useDebouncedQuery would refetch without end.
  const embeddedRange = query ? getProtoRange(query.timeRange) : undefined
  const embeddedFromMs = embeddedRange?.from.getTime()
  const embeddedToMs = embeddedRange?.to.getTime()
  const effectiveTimeRange = useMemo(
    () =>
      timeRangeOverride ??
      resolveDashboardTimeRangePreset(
        defaultTimeRange,
        embeddedFromMs !== undefined && embeddedToMs !== undefined
          ? { from: new Date(embeddedFromMs), to: new Date(embeddedToMs) }
          : undefined,
      ),
    [defaultTimeRange, timeRangeOverride, embeddedFromMs, embeddedToMs],
  )
  const effectiveGranularity = useMemo(
    () => granularityOverride ?? getInitialGranularity(query),
    [granularityOverride, query],
  )
  const effectiveQuery = useMemo(() => {
    if (!query) return undefined
    // Aligned the same way as useTrafficQuery / DashboardInsightContent so the map's window matches
    // the sibling tiles' exactly.
    return create(QueryRequestSchema, {
      ...query,
      granularity: effectiveGranularity,
      timeRange: create(
        TimeRangeSchema,
        toProtoTimeRange({
          from: alignRangeStart(effectiveTimeRange, effectiveGranularity, timeZone),
          to: effectiveTimeRange.to,
        }),
      ),
    })
  }, [effectiveGranularity, effectiveTimeRange, query, timeZone])

  const projectId = headers?.['x-project-id'] ?? ''
  const queryKey = stringifyQueryKey({
    prefix: queryKeyPrefix,
    projectId,
    query: effectiveQuery,
  })

  const { data, dataKey, error, retry } = useDebouncedQuery(
    queryKey,
    async signal => {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      if (!effectiveQuery) throw new Error('Missing activity map query')
      const { result } = await queryInsights(insightsRPC, effectiveQuery, headers, signal)
      return { result, query: effectiveQuery }
    },
    { enabled: !!effectiveQuery && !!headers, debounceMs: 0 },
  )

  const countries = useMemo(
    () => (data?.result.case === 'topK' ? countryCountsFromTopKRows(data.result.value.rows) : []),
    [data],
  )

  return {
    countries,
    // What they were asked with, which stays theirs while the next answer loads.
    asked: data?.query,
    // Not the hook's own flag, which is still false on the first render: the map would say there is no data.
    loading: !error && dataKey !== queryKey,
    error,
    retry,
  }
}
