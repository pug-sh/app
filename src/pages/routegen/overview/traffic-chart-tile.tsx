import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { useCallback, useMemo, useState } from 'react'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity, QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { queryInsights } from '@/api/insights-query'
import { insightsRPCAtom } from '@/api/rpc'
import type { TimeRange } from '@/components/date-range-picker'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { toHex } from '@/lib/color/oklch'
import { cn } from '@/lib/utils'
import { seriesColor } from '@/theme/data-palette'
import { statTileAt } from '@/theme/style'
import { type CompareTo, compareOffsetText, lineCompareTo, noDataText } from '../dashboards/compare-query'
import { DashboardInsightContent, type UsualBand } from '../dashboards/insight-tile-content'
import { NO_WASH } from '../insights/charts/area-chart'
import { COMPARE_CAPTIONS, type CompareCaption } from '../insights/content'
import { hadUsualAtom, usualRangeRefusedAtom } from './overview.atoms'
import { OverviewTileShell } from './overview-tile-shell'
import { refusesInsightType } from './session-stats'
import { OverviewTileMenu } from './tile-menu'
import { getTrafficStat, type TrafficStatId } from './traffic-queries'
import { USUAL_EXPLAINED, usualHours, usualRangeQuery, usualSentence, usualWindow } from './usual-range'

type Props = {
  // The place in its row of the stat tile the chart draws, whose color it takes.
  tileIndex: number
  // The stat the chart draws, to say what is usual for it. The crawler charts draw none of them.
  statId?: TrafficStatId
  statLabel: string
  navName: string
  query: QueryRequest
  range: TimeRange
  granularity: Granularity
  queryKeyPrefix: string
  compareTo: CompareTo
}

const compareText = (compareTo: Exclude<CompareTo, 'off'>, caption: CompareCaption) => {
  if (compareTo === 'prior') return COMPARE_CAPTIONS[caption].toLowerCase()
  return caption === 'empty' ? noDataText(compareTo) : `dashed line is ${compareOffsetText(compareTo)} earlier`
}

// Its own component so the compare caption's state flip re-renders this tile alone, held one level
// up it also re-rendered the six stat tiles, both breakdown panels and the MapLibre map beside it.
export const TrafficChartTile = ({
  tileIndex,
  statId,
  statLabel,
  navName,
  query,
  range,
  granularity,
  queryKeyPrefix,
  compareTo,
}: Props) => {
  // The chart reports what its caption says, a line it drew or a window with no data; the caption rides
  // the shell's own footer rather than stacking under the chart as a second faint line.
  const [reported, setReported] = useState<{ request: object; caption: CompareCaption }>()
  // The picked stat tile's: page_view's own colour is fitted duller than its blue on light.
  const { tokens, style } = useAtomValue(compiledThemeAtom)
  const chartOne = tokens['chart-1']
  const tileColor = statTileAt(style, tileIndex)?.color
  const color = useMemo(() => tileColor ?? seriesColor(toHex(chartOne)), [tileColor, chartOne])
  const lineTo = lineCompareTo(compareTo, granularity)
  const request = useMemo(() => ({ query, range, granularity, lineTo }), [query, range, granularity, lineTo])
  const reportCaption = useCallback(
    (caption: CompareCaption | undefined) => setReported(caption && { request, caption }),
    [request],
  )

  // What is usual is a second question. The chart doesn't wait for it, and shows nothing of one that fails.
  const headers = useAtomValue(projectHeaderAtom)
  const insightsRPC = useAtomValue(insightsRPCAtom)
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const refused = useAtomValue(usualRangeRefusedAtom)
  const setRefused = useSetAtom(usualRangeRefusedAtom)
  // By the range's ends, as the chart asks: today picked again gets no new line, and a band asked for again would count
  // up to a later minute.
  const fromMs = range.from.getTime()
  const toMs = range.to.getTime()
  const question = useMemo(() => {
    if (!statId || getTrafficStat(statId).format !== 'count') return undefined
    const picked = { from: new Date(fromMs), to: new Date(toMs) }
    const window = usualWindow(picked, granularity, timeZone)
    return window && { stat: { id: statId, label: statLabel }, picked, window, query: usualRangeQuery(query, window) }
  }, [statId, statLabel, query, fromMs, toMs, granularity, timeZone])
  const projectId = headers?.['x-project-id'] ?? ''
  const [{ had }, remember] = useAtom(hadUsualAtom(projectId))
  const usualKey = useMemo(
    () => stringifyQueryKey({ prefix: `${queryKeyPrefix}::usual`, projectId, query: question?.query }),
    [queryKeyPrefix, projectId, question],
  )
  const asksUsual = !!headers && !!question && !refused
  const unfiltered = query.spec?.filterGroups.length === 0
  const {
    data: usual,
    dataKey,
    error: usualError,
  } = useDebouncedQuery(
    usualKey,
    async signal => {
      if (!question) return undefined
      try {
        const { result } = await queryInsights(insightsRPC, question.query, headers, signal)
        if (result.case !== 'usualRange') return undefined
        const sentence = usualSentence(result.value, question.stat, question.window, timeZone)
        // A filter can leave too few visitors to say, which tells nothing of the project.
        if (unfiltered && had !== !!sentence) remember({ had: !!sentence })
        return {
          // Under the chart's own spec and range, by which the chart knows it for the line on screen.
          band: query.spec && {
            spec: query.spec,
            range: question.picked,
            hours: usualHours(result.value.points),
          },
          sentence,
        }
      } catch (err) {
        if (!refusesInsightType(err)) throw err
        setRefused(true)
        return undefined
      }
    },
    { enabled: asksUsual, debounceMs: 0 },
  )
  const [bandDrawn, setBandDrawn] = useState(false)
  // The band that goes with the line on the chart. Held as itself, since a flag would still stand for the last one in
  // the render that brings the next.
  const [matched, setMatched] = useState<UsualBand>()
  const saysUsual = dataKey === usualKey && !!usual?.band && usual.band === matched

  // It lands after the chart, which would shrink for the sentence, and on a phone for a second line of the footer. A
  // sentence already there holds the room for the next. Without one, the project's last tells, though past the first
  // answer only for a question with no filter: the filter may be why there is none.
  const usualComing = asksUsual && dataKey !== usualKey && !usualError
  const leavesRoom = usualComing && had && (dataKey === undefined || unfiltered)
  const roomForBand = leavesRoom || (usual?.band?.hours.size ?? 0) > 1

  const footer = (caption: CompareCaption | undefined, band: boolean) => {
    const legend = [lineTo !== 'off' && caption && compareText(lineTo, caption), band && 'shaded band is a usual day']
    const words = legend.filter(Boolean).join(', ')
    return `via ${navName}${words && ` · ${words}`}`
  }
  // Matched to the request: the chart reports a replaced comparison gone a render later.
  const shown = footer(reported?.request === request ? reported.caption : undefined, bandDrawn)

  return (
    <OverviewTileShell
      title={statLabel}
      footer={
        roomForBand ? (
          <span className="grid grid-cols-1 *:[grid-area:1/1]">
            <span>{shown}</span>
            <span className="invisible">{footer('line', true)}</span>
          </span>
        ) : (
          shown
        )
      }
      menu={<OverviewTileMenu title={statLabel} query={query} range={range} granularity={granularity} />}
      contentClassName="flex flex-col"
      className="h-[420px]"
    >
      <div className={cn('min-h-0 flex-1', leavesRoom && NO_WASH)}>
        <DashboardInsightContent
          query={query}
          defaultTimeRange={undefined}
          timeRangeOverride={range}
          granularityOverride={granularity}
          viewMode={DashboardTileViewMode.AREA}
          queryKeyPrefix={queryKeyPrefix}
          compareTo={lineTo}
          onComparisonCaption={reportCaption}
          usual={usual?.band}
          onBandDrawn={setBandDrawn}
          onUsualMatch={setMatched}
          compact
          lightMetrics
          hideSummary
          seriesLabel={statLabel}
          seriesColor={color}
        />
      </div>
      {leavesRoom && !usual?.sentence && (
        <Skeleton className="mt-2.5 -mb-0.5 h-3 w-56 shrink-0 bg-muted-foreground/15" />
      )}
      {usual?.sentence && (
        <Tooltip>
          <TooltipTrigger
            aria-description={USUAL_EXPLAINED}
            className={cn(
              'mt-2 -mb-1 shrink-0 cursor-help self-start text-left text-xs text-muted-foreground tabular-nums',
              // Held blank while the next answer loads, and until the chart draws the line it is about, so the chart
              // changes height once.
              !saysUsual && 'invisible',
            )}
          >
            {usual.sentence}
          </TooltipTrigger>
          <TooltipContent align="start">{USUAL_EXPLAINED}</TooltipContent>
        </Tooltip>
      )}
    </OverviewTileShell>
  )
}
