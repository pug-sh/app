import { create } from '@bufbuild/protobuf'
import { useAtomValue, useSetAtom } from 'jotai'
import { type ReactNode, useMemo } from 'react'
import { TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { type Granularity, QueryRequestSchema, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { queryInsights } from '@/api/insights-query'
import { insightsRPCAtom } from '@/api/rpc'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { alignRangeStart } from '@/lib/granularity'
import { toProtoTimeRange } from '@/lib/timestamp'
import { type CompareTo, comparisonRange } from '../dashboards/compare-query'
import { sessionMetricReadsAsZero } from '../insights/helpers'
import { sessionStatsRefusedAtom } from './overview.atoms'
import { comparisonFits, refusesInsightType } from './session-stats'
import { StatTileView, sparkPoints } from './stat-tile'
import {
  buildSessionStatsQuery,
  formatTrafficStatValue,
  type NavEvent,
  TRAFFIC_STATS,
  type TrafficStatId,
  trafficStatLabel,
} from './traffic-queries'
import { TrafficStatTile } from './traffic-stat-tile'

// The strip's six tiles, or the skeleton's. Six across goes by the strip's own width, since the sidebar takes its share
// of the window's: under 51rem even "Visit duration" would be cut.
export const TrafficStatGrid = ({ children }: { children: ReactNode }) => (
  <div className="@container">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 @min-[51rem]:grid-cols-6">{children}</div>
  </div>
)

// The six stat tiles. The four session stats share one SESSION_STATS request, which carries the comparison's totals
// too, where a tile of its own asks three questions. Visitors and Pageviews are event stats and ask their own.
export const TrafficStatStrip = ({
  nav,
  selectedStat,
  onSelectStat,
  range,
  granularity,
  filters,
  compareTo,
}: {
  nav: NavEvent
  selectedStat: TrafficStatId
  onSelectStat: (id: TrafficStatId) => void
  range: TimeRange
  granularity: Granularity
  filters: readonly ActiveFilter[]
  compareTo: CompareTo
}) => {
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const refused = useAtomValue(sessionStatsRefusedAtom)
  const setRefused = useSetAtom(sessionStatsRefusedAtom)

  // The window and the comparison a tile of its own would ask about (StatTile). Off compares with nothing.
  const queried = useMemo(
    () => ({ from: alignRangeStart(range, granularity, timeZone), to: range.to }),
    [range, granularity, timeZone],
  )
  const comparison = useMemo(() => {
    if (compareTo === 'off') return undefined
    return comparisonRange({ queried, selected: range, granularity, timeZone }, compareTo)
  }, [queried, range, granularity, timeZone, compareTo])
  // The server refuses a comparison that overlaps the window (comparison_before_window), as a week back does on a
  // month, or that starts more than 370 days before it (comparison_within_a_year), as the prior period of a longer
  // window does. Such a comparison asks per tile, as before: the limits are the server's rules, not ours.
  const together = !refused && (comparison === undefined || comparisonFits(queried, comparison))

  const query = useMemo(
    () =>
      create(QueryRequestSchema, {
        ...buildSessionStatsQuery(nav.name, filters),
        granularity,
        timeRange: create(TimeRangeSchema, toProtoTimeRange(queried)),
        comparisonTimeRange: comparison ? create(TimeRangeSchema, toProtoTimeRange(comparison)) : undefined,
      }),
    [nav.name, filters, granularity, queried, comparison],
  )
  const projectId = headers?.['x-project-id'] ?? ''
  const queryKey = useMemo(
    () => stringifyQueryKey({ prefix: 'overview-traffic-session-stats', projectId, query }),
    [projectId, query],
  )

  const { data, dataKey, error, retry } = useDebouncedQuery(
    queryKey,
    async signal => {
      try {
        const { result } = await queryInsights(insightsRPC, query, headers, signal)
        const metrics = result.case === 'sessionStats' ? result.value.metrics : []
        return { metrics, granularity: query.granularity, queried }
      } catch (err) {
        // Read here, since the hook keeps only the message. An older server's refusal is no failure: the tiles ask
        // it their own questions instead.
        if (!refusesInsightType(err)) throw err
        setRefused(true)
        return undefined
      }
    },
    { enabled: !!headers && together, debounceMs: 0 },
  )

  // Not resultFor's fill: the request names no single metric, which it reads as a count, so the averages would be
  // zero-filled too.
  const sparks = useMemo(() => {
    const byMetric = new Map<SessionMetric, ReturnType<typeof sparkPoints>>()
    for (const entry of data?.metrics ?? []) {
      const fillRange = sessionMetricReadsAsZero(entry.metric) ? data?.queried : undefined
      byMetric.set(entry.metric, sparkPoints(entry.points, data?.granularity ?? granularity, timeZone, fillRange))
    }
    return byMetric
  }, [data, granularity, timeZone])

  // The averages of a window with no sessions come back as 0, so the session count speaks for all four.
  const priorEmpty = data?.metrics.find(entry => entry.metric === SessionMetric.SESSIONS)?.comparisonTotal === 0

  return (
    <TrafficStatGrid>
      {TRAFFIC_STATS.map((stat, index) => {
        if (stat.measure.source === 'event' || !together) {
          return (
            <TrafficStatTile
              key={stat.id}
              statId={stat.id}
              nav={nav}
              selected={stat.id === selectedStat}
              onSelect={onSelectStat}
              range={range}
              granularity={granularity}
              filters={filters}
              compareTo={compareTo}
            />
          )
        }
        const metric = stat.measure.metric
        const entry = data?.metrics.find(candidate => candidate.metric === metric)
        return (
          <StatTileView
            key={stat.id}
            index={index}
            label={trafficStatLabel(stat.id, nav.kind)}
            formatValue={value => formatTrafficStatValue(stat.id, value)}
            lowerIsBetter={stat.lowerIsBetter}
            selected={stat.id === selectedStat}
            onSelect={() => onSelectStat(stat.id)}
            value={entry?.total}
            priorValue={entry?.comparisonTotal}
            priorEmpty={priorEmpty}
            compareTo={compareTo}
            pending={data === undefined}
            // The hook keeps its last answer when the request changes and marks it loading only in an effect, so a
            // delta waits for this request's own answer. Off draws none.
            settled={compareTo !== 'off' && dataKey === queryKey}
            spark={sparks.get(metric) ?? []}
            sparkGranularity={data?.granularity ?? granularity}
            failed={error}
            onRetry={retry}
          />
        )
      })}
    </TrafficStatGrid>
  )
}
