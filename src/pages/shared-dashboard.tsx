import { create, equals } from '@bufbuild/protobuf'
import { durationFromMs } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { Clock } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { InsightTileContentSchema, type RenderedTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  SharedDashboardsServiceQueryRequestSchema,
  type SharedDashboardsServiceQueryResponse,
} from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { sharedDashboardsRPCAtom } from '@/api/rpc'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import { OptionChip } from '@/components/option-chip'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { pickedRangeIn, resolveDashboardTimeRangePreset, todayRange } from '@/lib/date-presets'
import { alignRangeStart, clampGranularity, clampRange, granularityDisabledReason } from '@/lib/granularity'
import { useRouteParams } from '@/lib/route-params'
import { errorReason } from '@/lib/rpc-error'
import { toProtoTimeRange } from '@/lib/timestamp'
import { floorToZoneBucket } from '@/lib/timezone'
import { globalGranularities } from './routegen/dashboards/[dashboardId]/controls-helpers'
import { AnswerTime } from './routegen/dashboards/answer-age'
import { DashboardGrid } from './routegen/dashboards/grid'
import { SharedTileBody } from './routegen/dashboards/shared-tile-body'
import {
  ANY_AGE_MS,
  answerAge,
  endsNow,
  oldAfterMs,
  oldestAge,
  replaceIfOld,
} from './routegen/dashboards/stored-answers'
import { DashboardEmptyState } from './routegen/dashboards/tiles'
import { barsOver, firstBar } from './routegen/insights/bars'
import { daysOf } from './routegen/insights/retention-days'
import { linkRange, SharedChart, specOf } from './shared-chart'
import { viewerTokensAtom } from './shared-dashboard.atoms'
import { SharedDashboardSkeleton, Shell } from './shared-dashboard-skeleton'
import { SharedHeader } from './shared-header'
import { SharedPassword } from './shared-password'

const DAY_MS = 24 * 60 * 60 * 1000

// What the server makes of a saved range: that many of the project's days, today included. The app's own range is a day
// longer and in the visitor's days, which would rule out granularities that fit: hours over 2 weeks, days over a year.
// A range of a day or less is the same in both.
const serverRange = (preset: TimeRangePreset, timeZone: string, at?: Date): TimeRange => {
  const { from, to, label } = resolveDashboardTimeRangePreset(preset)
  const days = Math.round((todayRange(to).from.getTime() - from.getTime()) / DAY_MS)
  const end = at ?? to
  if (days < 2) return { from: new Date(end.getTime() - (to.getTime() - from.getTime())), to: end, label }
  const first = floorToZoneBucket(new Date(end.getTime() - (days - 1) * DAY_MS), Granularity.DAY, timeZone)
  return { from: first, to: end, label }
}

type Shared = Pick<SharedDashboardsServiceQueryResponse, 'dashboard' | 'singleChart'>

/** The dates there are until a visitor picks some. The server names a chart's. */
const ownRange = ({ dashboard, singleChart }: Shared, timeZone: string) => {
  if (singleChart) return linkRange(singleChart)
  return dashboard && serverRange(dashboard.defaultTimeRange, timeZone)
}

/** How a range is asked for: one chart as Insights asks for it, a dashboard's by its one granularity. */
const askingFor = ({ dashboard, singleChart }: Shared) => {
  const spec = singleChart && specOf(dashboard?.tiles[0])
  if (!spec) return { fit: clampGranularity, start: alignRangeStart }
  const { insightType } = spec
  return {
    fit: (picked: Granularity, range: TimeRange | undefined) =>
      barsOver({ insightType, ...daysOf(spec) }, picked, range),
    start: (range: TimeRange, granularity: Granularity, timeZone: string) =>
      firstBar(insightType, range, granularity, timeZone),
  }
}

// A response stays up while the next loads, so it carries the granularity and range it was drawn at.
const sharedAnswer = (
  { dashboard, singleChart }: SharedDashboardsServiceQueryResponse,
  drawnAt: { timeZone: string; granularity: Granularity; timeRange: TimeRange | undefined; live: boolean },
) => {
  const { timeZone, granularity, timeRange, live } = drawnAt
  const ages = new Map(
    (dashboard?.tiles ?? []).map(({ tile, outcome }) => [
      tile?.id ?? '',
      outcome.case === 'result' ? answerAge(outcome.value.computedAt, granularity, live, timeZone) : undefined,
    ]),
  )
  return { dashboard, singleChart, timeZone, granularity, timeRange, ages, age: oldestAge([...ages.values()]) }
}

// Locked, it is what the page knew before the server asked for a password, and none of it shows.
type SharedAnswer = Partial<ReturnType<typeof sharedAnswer>> & { locked?: boolean }

const sameQuestion = (a: RenderedTile, b: RenderedTile) => {
  const [x, y] = [a, b].map(({ tile }) => (tile?.content.case === 'insight' ? tile.content.value : undefined))
  return !!x && !!y && equals(InsightTileContentSchema, x, y)
}

// The server fails a tile inside an answer for the whole dashboard, so a tile whose newer run failed keeps its old
// answer, unless the tile was edited, or the project's zone or the range moved in between.
const keepAnswered = (
  old: SharedDashboardsServiceQueryResponse,
  next: SharedDashboardsServiceQueryResponse,
  picked: TimeRange | undefined,
) => {
  if (!next.dashboard || next.reportingTimezone !== old.reportingTimezone) return next
  if (!picked && next.dashboard.defaultTimeRange !== old.dashboard?.defaultTimeRange) return next
  const answered = new Map(old.dashboard?.tiles.filter(t => t.outcome.case === 'result').map(t => [t.tile?.id, t]))
  const tiles = next.dashboard.tiles.map(t => {
    const kept = t.outcome.case === 'errorMessage' ? answered.get(t.tile?.id) : undefined
    return kept && sameQuestion(kept, t) ? { ...t, outcome: kept.outcome } : t
  })
  return { ...next, dashboard: { ...next.dashboard, tiles } }
}

const SharedDashboard = () => {
  const { shareId } = useRouteParams<{ shareId: string }>()
  const sharedRPC = useAtomValue(sharedDashboardsRPCAtom)
  const viewer = useAtomValue(viewerTokensAtom)[shareId ?? '']

  // What the visitor picked, in the days of their browser.
  const [picked, setPicked] = useState<TimeRange | undefined>(undefined)
  const [granularity, setGranularity] = useState(Granularity.UNSPECIFIED)
  const isChanged = !!(picked || granularity)

  // Keep granularity and range within the backend's per-granularity caps so an
  // over-cap pair never reaches SharedDashboardsService.Query (mirrors the authed
  // dashboard header; see src/lib/granularity.ts). Clearing the range brings the saved one back.
  const handleTimeRangeChange = (range: TimeRange | undefined) => {
    const clamped = clampRange(range)
    setPicked(clamped)
    setGranularity(g => (g ? fit(g, clamped ?? savedRange) : g))
  }

  // A new token asks again. Its end stands for it here, since a failure writes the key to the console.
  const queryKey = stringifyQueryKey({ shareId, granularity, picked, viewerUntil: viewer?.until })
  const { data, dataKey, error, loading, retry } = useDebouncedQuery(
    queryKey,
    async (signal, show): Promise<SharedAnswer | null> => {
      try {
        const ask = (granularity: Granularity, maxAgeMs: number): Promise<SharedDashboardsServiceQueryResponse> =>
          sharedRPC.query({ ...request, granularity, maxAge: durationFromMs(maxAgeMs) }, { signal })
        let resp = await ask(request.granularity, ANY_AGE_MS)
        if (!resp.dashboard) return null
        const reportingZone = resp.reportingTimezone || 'UTC'
        // An author can save a granularity too fine for the saved range. Only the answer shows it, with every tile
        // refused, so ask again with one that fits.
        const drawn = askedGranularity || resp.dashboard.defaultGranularity
        // A link to a chart answers with bars that fit, and it refuses to be asked for any while its dates are fixed.
        const asIs = !!resp.singleChart && !timeRange && !askedGranularity
        const range = timeRange ?? ownRange(resp, reportingZone)
        const fitted = asIs ? drawn : askingFor(resp).fit(drawn, range)
        if (fitted !== drawn) resp = await ask(fitted, ANY_AGE_MS)
        const drawnAt = (answered: SharedDashboardsServiceQueryResponse) => ({
          timeZone: answered.reportingTimezone || 'UTC',
          granularity: fitted,
          timeRange,
          live: !range || endsNow(range.to),
        })
        // Awaited, so the catch below sees a not found from the second ask.
        return await replaceIfOld(
          sharedAnswer(resp, drawnAt(resp)),
          async () => {
            const next = await ask(asIs ? request.granularity : fitted, oldAfterMs(fitted))
            return sharedAnswer(keepAnswered(resp, next, timeRange), drawnAt(next))
          },
          { signal, show },
        )
      } catch (err) {
        // The server's answer to a link that is wrong or no longer shared. Any other failure may pass.
        if (err instanceof ConnectError && err.code === Code.NotFound) return null
        // Keeps the project's zone, for the dates picked before.
        if (errorReason(err) === 'SHARE_PASSWORD_REQUIRED') return { ...data, locked: true }
        // Its owner has just fixed the dates. Without any picked it asks again, and that answer has no controls.
        if (errorReason(err) === 'SHARE_DATES_FIXED') {
          setPicked(undefined)
          setGranularity(Granularity.UNSPECIFIED)
          return data ?? null
        }
        throw err
      }
    },
    { enabled: !!shareId, debounceMs: 0 },
  )
  const dashboard = data?.dashboard
  const timeZone = data?.timeZone ?? 'UTC'
  const savedRange = data ? ownRange(data, timeZone) : undefined
  const { fit, start } = askingFor(data ?? {})
  // A chart's page names its dates in the project's days, so it asks for them in those, too.
  const timeRange = picked && data?.singleChart ? pickedRangeIn(picked, timeZone) : picked
  const defaultGranularity = dashboard?.defaultGranularity ?? Granularity.UNSPECIFIED
  // Until a granularity is picked the server draws at the dashboard's own, whatever the range, and refuses every tile
  // when the range is too long for it. So a picked range goes out with one that fits.
  const askedGranularity: Granularity = timeRange ? fit(granularity || defaultGranularity, timeRange) : granularity

  // A picked range starts on one of the share's buckets, as in-app tiles' ranges do, or the first comes back partial.
  // It needs the response, so it follows the query that sends it: the picker only renders once a response is in.
  const request = create(SharedDashboardsServiceQueryRequestSchema, {
    shareId: shareId ?? '',
    granularity: askedGranularity,
    timeRange: toProtoTimeRange(timeRange && { from: start(timeRange, askedGranularity, timeZone), to: timeRange.to }),
    viewerToken: viewer?.token,
  })

  // Tiles paired with their pre-rendered results, keyed for the grid's renderTile.
  const { tiles, renderedById } = useMemo(() => {
    const rendered = (dashboard?.tiles ?? []).filter(entry => entry.tile !== undefined)
    return {
      tiles: rendered.map(entry => entry.tile!),
      renderedById: new Map(rendered.map(entry => [entry.tile!.id, entry])),
    }
  }, [dashboard])

  // The right password asks again, and the page is on its way from then on.
  if (data?.locked && dataKey === queryKey) {
    return <SharedPassword shareId={shareId ?? ''} isChanged={isChanged} onGone={retry} />
  }

  // Null is the server's answer for a link that shows nothing, so only undefined is still on its way.
  if ((data === undefined || data?.locked) && !error) {
    return <SharedDashboardSkeleton />
  }

  if (error) {
    return (
      <Shell>
        <DashboardEmptyState title={t`Couldn't load this page`} description={t`Try reloading it.`} />
      </Shell>
    )
  }

  if (!dashboard) {
    return (
      <Shell>
        <DashboardEmptyState
          title={t`This page isn't available`}
          description={t`The link may be wrong, or the page is no longer shared.`}
        />
      </Shell>
    )
  }

  // What the answer on screen was drawn at. It stays up while the next one loads.
  const drawnAt = { granularity: data?.granularity ?? defaultGranularity, timeRange: data?.timeRange, timeZone }

  if (data?.singleChart) {
    return (
      <SharedChart
        dashboard={dashboard}
        chart={data.singleChart}
        drawnAt={drawnAt}
        age={data.age}
        loading={loading}
        picked={{ timeRange, granularity: askedGranularity }}
        onTimeRangeChange={handleTimeRangeChange}
        onGranularityChange={setGranularity}
      />
    )
  }

  return (
    <Shell isChanged={isChanged}>
      <SharedHeader
        title={dashboard.displayName}
        about={
          dashboard.description ? (
            <p translate="no" className="mt-2 max-w-3xl text-sm text-muted-foreground">
              {dashboard.description}
            </p>
          ) : null
        }
      >
        {data?.age ? <AnswerTime computedAt={data.age.computedAt} /> : null}
        <DateRangePicker value={picked} onChange={handleTimeRangeChange} allowUnset unsetLabel={t`Default range`} />
        <OptionChip
          label={t`granularity`}
          icon={Clock}
          options={globalGranularities()}
          value={granularity}
          onChange={setGranularity}
          isOptionDisabled={v => granularityDisabledReason(v, timeRange ?? savedRange)}
        />
      </SharedHeader>

      {tiles.length === 0 ? (
        <DashboardEmptyState title={t`No tiles yet`} description={t`This dashboard has no tiles to display.`} />
      ) : (
        <DashboardGrid
          mode="view"
          tiles={tiles}
          renderTile={tile => {
            const rendered = renderedById.get(tile.id)
            if (!rendered) return null
            const age = data?.ages?.get(tile.id)
            const { granularity, timeRange: range } = drawnAt
            return (
              <SharedTileBody
                renderedTile={rendered}
                granularity={granularity}
                timeZone={timeZone}
                asked={
                  range
                    ? { ...range, from: alignRangeStart(range, granularity, timeZone) }
                    : // As it stood when the answer was made: a stored one can be from the day before.
                      serverRange(dashboard.defaultTimeRange, timeZone, age?.computedAt)
                }
                isGuess={!range}
                age={age && { ...age, updating: loading }}
              />
            )
          }}
        />
      )}
    </Shell>
  )
}

export default SharedDashboard
