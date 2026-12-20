import { create, equals } from '@bufbuild/protobuf'
import { durationFromMs } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { useAtomValue } from 'jotai'
import { Clock } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { type TimeRangePreset, TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
import { InsightTileContentSchema, type RenderedTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  SharedDashboardsServiceQueryRequestSchema,
  type SharedDashboardsServiceQueryResponse,
} from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { sharedDashboardsRPCAtom } from '@/api/rpc'
import { DateRangePicker, type TimeRange } from '@/components/date-range-picker'
import LoadingSpinner from '@/components/loading-spinner'
import { OptionChip } from '@/components/option-chip'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { resolveDashboardTimeRangePreset, todayRange } from '@/lib/date-presets'
import { alignRangeStart, clampGranularity, clampRange, granularityDisabledReason } from '@/lib/granularity'
import { useRouteParams } from '@/lib/route-params'
import { toProtoTimeRange } from '@/lib/timestamp'
import { floorToZoneBucket } from '@/lib/timezone'
import { GLOBAL_DASHBOARD_GRANULARITIES } from './routegen/dashboards/[dashboardId]/controls-helpers'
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

// This route renders standalone, outside the <main> that carries the marker in App.tsx, and it is
// entirely a customer's data: their dashboard, tile titles, and event names, shown to the public.
// It needs its own boundary or click capture would read all of it back out.
const Shell = ({ children }: { children: ReactNode }) => (
  <div className="min-h-screen overflow-auto" data-pug-no-capture>
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-8 flex items-center gap-3">
        <img src="/logo.svg" alt="" className="size-9" />
        <span className="text-lg font-medium tracking-tight">Pug</span>
      </div>
      {children}
    </div>
  </div>
)

const DAY_MS = 24 * 60 * 60 * 1000

// What the server makes of a saved range: that many of the project's days, today included. The app's own range is a day
// longer and in the visitor's days, which would rule out granularities that fit: hours over 2 weeks, days over a year.
// A range of a day or less is the same in both.
const serverRange = (preset: TimeRangePreset, timeZone: string): TimeRange => {
  const { from, to } = resolveDashboardTimeRangePreset(preset)
  const days = Math.round((todayRange(to).from.getTime() - from.getTime()) / DAY_MS)
  if (days < 2) return { from, to }
  return { from: floorToZoneBucket(new Date(to.getTime() - (days - 1) * DAY_MS), Granularity.DAY, timeZone), to }
}

// A response stays up while the next loads, so it carries the granularity and range it was drawn at.
const sharedAnswer = (
  { dashboard }: SharedDashboardsServiceQueryResponse,
  drawnAt: { timeZone: string; granularity: Granularity; timeRange: TimeRange | undefined; live: boolean },
) => {
  const { timeZone, granularity, timeRange, live } = drawnAt
  const ages = new Map(
    (dashboard?.tiles ?? []).map(({ tile, outcome }) => [
      tile?.id ?? '',
      outcome.case === 'result' ? answerAge(outcome.value.computedAt, granularity, live, timeZone) : undefined,
    ]),
  )
  return { dashboard, timeZone, granularity, timeRange, ages, age: oldestAge([...ages.values()]) }
}

type SharedAnswer = ReturnType<typeof sharedAnswer>

const sameQuestion = (a: RenderedTile, b: RenderedTile) => {
  const [x, y] = [a, b].map(({ tile }) => (tile?.content.case === 'insight' ? tile.content.value : undefined))
  return !!x && !!y && equals(InsightTileContentSchema, x, y)
}

// The server fails a tile inside an answer for the whole dashboard, so a tile whose newer run failed keeps its old
// answer, unless the tile was edited or the project's zone moved in between.
const keepAnswered = (old: SharedDashboardsServiceQueryResponse, next: SharedDashboardsServiceQueryResponse) => {
  if (!next.dashboard || next.reportingTimezone !== old.reportingTimezone) return next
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

  const [timeRange, setTimeRange] = useState<TimeRange | undefined>(undefined)
  const [granularity, setGranularity] = useState(Granularity.UNSPECIFIED)

  // Keep granularity and range within the backend's per-granularity caps so an
  // over-cap pair never reaches SharedDashboardsService.Query (mirrors the authed
  // dashboard header; see src/lib/granularity.ts). Clearing the range brings the saved one back.
  const handleTimeRangeChange = (range: TimeRange | undefined) => {
    const clamped = clampRange(range)
    setTimeRange(clamped)
    setGranularity(g => clampGranularity(g, clamped ?? savedRange))
  }

  const queryKey = stringifyQueryKey({ shareId, granularity, timeRange })
  const { data, error, loading } = useDebouncedQuery<SharedAnswer | null>(
    queryKey,
    async (signal, show) => {
      try {
        const live = !timeRange || endsNow(timeRange.to)
        const ask = (granularity: Granularity, maxAgeMs: number): Promise<SharedDashboardsServiceQueryResponse> =>
          sharedRPC.query({ ...request, granularity, maxAge: durationFromMs(maxAgeMs) }, { signal })
        let resp = await ask(request.granularity, ANY_AGE_MS)
        if (!resp.dashboard) return null
        const reportingZone = resp.reportingTimezone || 'UTC'
        // An author can save a granularity too fine for the saved range. Only the answer shows it, with every tile
        // refused, so ask again with one that fits.
        const drawn = askedGranularity || resp.dashboard.defaultGranularity
        const fitted = clampGranularity(drawn, timeRange ?? serverRange(resp.dashboard.defaultTimeRange, reportingZone))
        if (fitted !== drawn) resp = await ask(fitted, ANY_AGE_MS)
        const drawnAt = (answered: SharedDashboardsServiceQueryResponse) => ({
          timeZone: answered.reportingTimezone || 'UTC',
          granularity: fitted,
          timeRange,
          live,
        })
        // Awaited, so the catch below sees a not found from the second ask.
        return await replaceIfOld(
          sharedAnswer(resp, drawnAt(resp)),
          async () => {
            const next = await ask(fitted, oldAfterMs(fitted))
            return sharedAnswer(keepAnswered(resp, next), drawnAt(next))
          },
          { signal, show },
        )
      } catch (err) {
        // The server's answer to a link that is wrong or no longer shared. Any other failure may pass.
        if (err instanceof ConnectError && err.code === Code.NotFound) return null
        throw err
      }
    },
    { enabled: !!shareId, debounceMs: 0 },
  )
  const dashboard = data?.dashboard
  const timeZone = data?.timeZone ?? 'UTC'
  const savedRange = dashboard && serverRange(dashboard.defaultTimeRange, timeZone)
  const defaultGranularity = dashboard?.defaultGranularity ?? Granularity.UNSPECIFIED
  // Until a granularity is picked the server draws at the dashboard's own, whatever the range, and refuses every tile
  // when the range is too long for it. So a picked range goes out with one that fits.
  const askedGranularity: Granularity = timeRange
    ? clampGranularity(granularity || defaultGranularity, timeRange)
    : granularity

  // A picked range starts on one of the share's buckets, as in-app tiles' ranges do, or the first comes back partial.
  // It needs the response, so it follows the query that sends it: the picker only renders once a response is in.
  const request = useMemo(() => {
    const range = timeRange && { from: alignRangeStart(timeRange, askedGranularity, timeZone), to: timeRange.to }
    return create(SharedDashboardsServiceQueryRequestSchema, {
      shareId: shareId ?? '',
      granularity: askedGranularity,
      timeRange: range ? create(TimeRangeSchema, toProtoTimeRange(range)) : undefined,
    })
  }, [shareId, askedGranularity, timeRange, timeZone])

  // Tiles paired with their pre-rendered results, keyed for the grid's renderTile.
  const { tiles, renderedById } = useMemo(() => {
    const rendered = (dashboard?.tiles ?? []).filter(entry => entry.tile !== undefined)
    return {
      tiles: rendered.map(entry => entry.tile!),
      renderedById: new Map(rendered.map(entry => [entry.tile!.id, entry])),
    }
  }, [dashboard])

  if (loading && !data) {
    return (
      <Shell>
        <LoadingSpinner />
      </Shell>
    )
  }

  if (error) {
    return (
      <Shell>
        <DashboardEmptyState title="Failed to load dashboard" description="Try reloading this dashboard." />
      </Shell>
    )
  }

  if (!dashboard) {
    return (
      <Shell>
        <DashboardEmptyState
          title="Dashboard not available"
          description="This link may be invalid or the dashboard is no longer shared."
        />
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl tracking-tight">{dashboard.displayName}</h1>
          {dashboard.description ? (
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{dashboard.description}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {data?.age ? <AnswerTime computedAt={data.age.computedAt} /> : null}
          <DateRangePicker value={timeRange} onChange={handleTimeRangeChange} allowUnset unsetLabel="Default range" />
          <OptionChip
            label="granularity"
            icon={Clock}
            options={GLOBAL_DASHBOARD_GRANULARITIES}
            value={granularity}
            onChange={setGranularity}
            isOptionDisabled={v => granularityDisabledReason(v, timeRange ?? savedRange)}
          />
        </div>
      </div>

      {tiles.length === 0 ? (
        <DashboardEmptyState title="No tiles yet" description="This dashboard has no tiles to display." />
      ) : (
        <DashboardGrid
          mode="view"
          tiles={tiles}
          renderTile={tile => {
            const rendered = renderedById.get(tile.id)
            if (!rendered) return null
            const age = data?.ages.get(tile.id)
            return (
              <SharedTileBody
                renderedTile={rendered}
                granularity={data?.granularity ?? defaultGranularity}
                timeZone={timeZone}
                timeRange={data?.timeRange}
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
