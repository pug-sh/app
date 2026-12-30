import { create, equals } from '@bufbuild/protobuf'
import { durationFromMs } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { Clock } from 'lucide-react'
import { useMemo, useState } from 'react'
import { type TimeRangePreset, TimeRangeSchema } from '@/api/genproto/common/v1/time_pb'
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
import { resolveDashboardTimeRangePreset, todayRange } from '@/lib/date-presets'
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
import { viewerTokensAtom } from './shared-dashboard.atoms'
import { SharedDashboardSkeleton, Shell } from './shared-dashboard-skeleton'
import { SharedPassword } from './shared-password'

const DAY_MS = 24 * 60 * 60 * 1000

// What the server makes of a saved range: that many of the project's days, today included. The app's own range is a day
// longer and in the visitor's days, which would rule out granularities that fit: hours over 2 weeks, days over a year.
// A range of a day or less is the same in both.
const serverRange = (preset: TimeRangePreset, timeZone: string, at?: Date): TimeRange => {
  const { from, to } = resolveDashboardTimeRangePreset(preset)
  const days = Math.round((todayRange(to).from.getTime() - from.getTime()) / DAY_MS)
  const end = at ?? to
  if (days < 2) return { from: new Date(end.getTime() - (to.getTime() - from.getTime())), to: end }
  return { from: floorToZoneBucket(new Date(end.getTime() - (days - 1) * DAY_MS), Granularity.DAY, timeZone), to: end }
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

  // A new token asks again. Its end stands for it here, since a failure writes the key to the console.
  const queryKey = stringifyQueryKey({ shareId, granularity, timeRange, viewerUntil: viewer?.until })
  const { data, dataKey, error, loading, retry } = useDebouncedQuery(
    queryKey,
    async (signal, show): Promise<SharedAnswer | null> => {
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
            return sharedAnswer(keepAnswered(resp, next, timeRange), drawnAt(next))
          },
          { signal, show },
        )
      } catch (err) {
        // The server's answer to a link that is wrong or no longer shared. Any other failure may pass.
        if (err instanceof ConnectError && err.code === Code.NotFound) return null
        // Keeps the project's zone, for the dates picked before.
        if (errorReason(err) === 'SHARE_PASSWORD_REQUIRED') return { ...data, locked: true }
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
      viewerToken: viewer?.token,
    })
  }, [shareId, askedGranularity, timeRange, timeZone, viewer?.token])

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
    return <SharedPassword shareId={shareId ?? ''} onGone={retry} />
  }

  // Null is the server's answer for a link that shows nothing, so only undefined is still on its way.
  if ((data === undefined || data?.locked) && !error) {
    return <SharedDashboardSkeleton />
  }

  if (error) {
    return (
      <Shell>
        <DashboardEmptyState title={t`Failed to load dashboard`} description={t`Try reloading this dashboard.`} />
      </Shell>
    )
  }

  if (!dashboard) {
    return (
      <Shell>
        <DashboardEmptyState
          title={t`Dashboard not available`}
          description={t`This link may be invalid or the dashboard is no longer shared.`}
        />
      </Shell>
    )
  }

  return (
    <Shell>
      <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1">
          <h1 translate="no" className="text-3xl tracking-tight">
            {dashboard.displayName}
          </h1>
          {dashboard.description ? (
            <p translate="no" className="mt-2 max-w-3xl text-sm text-muted-foreground">
              {dashboard.description}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {data?.age ? <AnswerTime computedAt={data.age.computedAt} /> : null}
          <DateRangePicker
            value={timeRange}
            onChange={handleTimeRangeChange}
            allowUnset
            unsetLabel={t`Default range`}
          />
          <OptionChip
            label={t`granularity`}
            icon={Clock}
            options={globalGranularities()}
            value={granularity}
            onChange={setGranularity}
            isOptionDisabled={v => granularityDisabledReason(v, timeRange ?? savedRange)}
          />
        </div>
      </div>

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
            return (
              <SharedTileBody
                renderedTile={rendered}
                granularity={data?.granularity ?? defaultGranularity}
                timeZone={timeZone}
                timeRange={data?.timeRange}
                // As it stood when the answer was made: a stored one can be from the day before.
                savedRange={serverRange(dashboard.defaultTimeRange, timeZone, age?.computedAt)}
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
