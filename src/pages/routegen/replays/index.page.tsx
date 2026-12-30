import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, Loader2, MonitorPlay, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import {
  type GetRecordingStatusResponse,
  type RecordingSummary,
  UnavailableReason,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { recordingsRPCAtom } from '@/api/rpc'
import HoverSwap from '@/components/hover-swap'
import IncludeBotsToggle from '@/components/include-bots-toggle'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { useIncludeBots } from '@/hooks/use-include-bots'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow, useRelativeTime } from '@/hooks/use-relative-time'
import { refreshTimeRange } from '@/lib/date-presets'
import { i18n } from '@/lib/language'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, formatDay, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { loadGoalNamesAtom } from '../goals/goals.atoms'
import { TextPlaceholder } from '../profiles/_header'
import { FilterBar } from './filter-bar'
import { filterRequest, isFiltered, type ReplayFilters, readFilters, writeFilters } from './filters'
import { Notice } from './notice'
import { ReplayRow, ReplayRowSkeleton } from './replay-row'
import { forgetFailed, listAtom } from './visit.atoms'
import { watchedAtom } from './watched.atoms'

const PAGE_SIZE = 50

const countOf = (count: number, isAll: boolean) =>
  isAll
    ? plural(count, { one: '# replay', other: '# replays' })
    : plural(count, { one: '#+ replay', other: '#+ replays' })

type Way = 'clearFilters' | 'includeBots'

// Why there are none, and what would show some. A project or an org that records nothing now can still have older ones,
// so a filter is named first.
const whyEmpty = (
  { reason, projectFlaggedRecordingCount }: GetRecordingStatusResponse,
  { filtered, includeBots, enabled }: { filtered: boolean; includeBots: boolean; enabled: boolean },
): { text: string; way?: Way } => {
  if (reason === UnavailableReason.NO_STORAGE) return { text: t`Replays need file storage, and this server has none.` }
  if (filtered) return { text: t`No replays match these filters`, way: 'clearFilters' }
  if (!includeBots && projectFlaggedRecordingCount > 0) {
    return { text: t`No replays of real visitors yet.`, way: 'includeBots' }
  }
  if (reason === UnavailableReason.ORG_NOT_ENABLED) return { text: t`Replays aren't turned on for this organization.` }
  if (!enabled) return { text: t`Replays are off for this project.` }
  return { text: t`No replays yet. A visit shows up here a few minutes after it's recorded.` }
}

// The visits of one day under each other, newest first.
const byDay = (replays: RecordingSummary[]) => {
  const days: { day: string; replays: RecordingSummary[] }[] = []
  for (const replay of replays) {
    const day = formatDay(tsToDate(replay.startTime) ?? new Date(0))
    const last = days.at(-1)
    if (last?.day === day) last.replays.push(replay)
    else days.push({ day, replays: [replay] })
  }
  return days
}

const Replays = () => {
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const [filters, setFilters] = useState(() => readFilters())
  const [includeBots, setIncludeBots] = useIncludeBots()
  const { time, ...others } = filters
  const query = stringifyQueryKey({
    projectId: headers?.['x-project-id'],
    ...others,
    // A preset by its name, since its dates move with the clock.
    time: time?.label ?? time,
    includeBots,
  })
  const { rows, isCurrent, nextToken, lastUpdated, setAnswer } = useLastAnswer<RecordingSummary>('replays', query)
  // Asked for with an empty list, and null until then.
  const [status, setStatus] = useState<GetRecordingStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ message: string; pageToken: string; retryToken: string } | null>(null)
  const requestRef = useRef(0)
  const watched = useAtomValue(watchedAtom)
  const lastUpdatedLabel = useRelativeTime(lastUpdated) || formatRelative(new Date())
  const now = useNow()

  const loadGoals = useSetAtom(loadGoalNamesAtom)
  useEffect(() => void loadGoals(), [loadGoals, headers])
  useEffect(() => writeFilters(filters), [filters])
  const setList = useSetAtom(listAtom)
  useEffect(() => setList(rows && { projectId: project?.id, replays: rows }), [setList, rows, project?.id])

  const fetchReplays = useCallback(
    async (pageToken = '') => {
      if (!headers) return
      setLoading(true)
      setError(null)
      const seq = ++requestRef.current
      try {
        const filter = filterRequest(
          { ...filters, time: refreshTimeRange(filters.time, { exactEnd: true }) },
          includeBots,
        )
        const resp = await recordingsRPC.listRecordings({ filter, pageSize: PAGE_SIZE, pageToken }, { headers })
        const { recordings, nextPageToken: nextToken } = resp
        // Asked before the page says there are none, or its reason would change under the reader.
        const isEmpty = !pageToken && recordings.length === 0
        const status = isEmpty ? await recordingsRPC.getRecordingStatus({}, { headers }) : null
        if (seq !== requestRef.current) return
        setStatus(status)
        if (pageToken) setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...recordings], nextToken })
        else setAnswer({ query, rows: recordings, nextToken, updated: new Date() })
      } catch (err) {
        if (seq !== requestRef.current) return
        toastRPCError(err, t`Failed to load replays`)
        // A refused page token is refused again, so Retry starts from the top.
        const retryToken = errorReason(err) === 'INVALID_PAGE_TOKEN' ? '' : pageToken
        setError({ message: rpcErrorMessage(err, t`Failed to load replays`), pageToken, retryToken })
      } finally {
        if (seq === requestRef.current) setLoading(false)
      }
    },
    [headers, recordingsRPC, filters, includeBots, query, setAnswer],
  )

  useEffect(() => {
    fetchReplays()
  }, [fetchReplays])

  const barRef = useRef<HTMLDivElement>(null)
  const [barHeight, setBarHeight] = useState(0)
  useEffect(() => {
    const bar = barRef.current
    if (!bar) return
    const observer = new ResizeObserver(() => setBarHeight(bar.offsetHeight))
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  // At midnight today becomes yesterday.
  const days = useMemo(() => byDay(rows ?? []), [rows, now])

  const title = i18n._(SECTION_LABELS.replays)
  if (!project) return <NoProject title={title} icon={MonitorPlay} />

  const change = (next: Partial<ReplayFilters>) => {
    const [filter] = Object.keys(next)
    trackFeature({ featureId: 'replays.filter', featureName: 'Filter replays' }, { filter })
    setFilters(prev => ({ ...prev, ...next }))
  }
  const refresh = () => {
    trackFeature({ featureId: 'replays.refresh', featureName: 'Refresh replays' })
    forgetFailed()
    fetchReplays()
  }

  const count = rows?.length ?? 0

  let body = (
    <>
      <div className="@container space-y-6">
        {!count && (
          <div role="status">
            <span className="sr-only">
              <Trans>Loading</Trans>
            </span>
            <div className="pt-1">
              <SectionHeader title={<TextPlaceholder line="h-4" block="h-2.5 w-20" />} />
            </div>
            <div className="divide-y divide-border/50">
              {Array.from({ length: 10 }, (_, i) => (
                <ReplayRowSkeleton key={i} />
              ))}
            </div>
          </div>
        )}
        {days.map(({ day, replays }) => (
          <section key={day}>
            {/* As wide as a row's hover, which would stick out from under it. */}
            <div className="sticky z-9 -mx-2 flow-root bg-background px-2 pt-1" style={{ top: barHeight }}>
              <SectionHeader title={day} />
            </div>
            <ul className="divide-y divide-border/50">
              {replays.map(replay => (
                <li key={replay.sessionId}>
                  <ReplayRow replay={replay} watched={watched[replay.sessionId] ?? 0} now={now} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {error?.pageToken && (
        <LoadError
          className="mt-4 mb-2 justify-center"
          message={error.message}
          retry={() => fetchReplays(error.retryToken)}
        />
      )}

      {!error && nextToken && (
        <div className="my-4">
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => fetchReplays(nextToken)}
            disabled={loading}
          >
            {loading ? <Loader2 className="animate-spin" /> : t`Load more replays`}
          </Button>
        </div>
      )}
    </>
  )
  if (!count && error) body = <Notice icon={AlertCircle} text={error.message} retry={() => fetchReplays()} />
  else if (rows?.length === 0 && status) {
    const enabled = !!project.recording?.enabled
    const { text, way } = whyEmpty(status, { filtered: isFiltered(filters), includeBots, enabled })
    body = (
      <Notice icon={MonitorPlay} text={text}>
        {way && (
          <button
            type="button"
            className="mt-2 text-xs text-link hover:underline underline-offset-4"
            onClick={() => (way === 'includeBots' ? setIncludeBots(true) : setFilters({}))}
          >
            {way === 'includeBots' ? <Trans>Include bots</Trans> : <Trans>Clear filters</Trans>}
          </button>
        )}
      </Notice>
    )
  }

  return (
    <Page title={title} description={sectionDescription('replays')}>
      <div
        ref={barRef}
        className="sticky top-0 z-10 -mx-page-gutter -mt-4 mb-4 flex flex-wrap items-center gap-2 border-b border-border/50 bg-background px-page-gutter pt-1 pb-2"
      >
        <FilterBar filters={filters} onChange={change} />
        <IncludeBotsToggle includeBots={includeBots} onChange={setIncludeBots} />
        <div className="ml-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={refresh}
            disabled={loading}
            aria-label={t`Refresh replays`}
            className="text-muted-foreground"
          >
            {loading && count ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          </Button>
          <span className={cn('inline-grid', !lastUpdated && 'invisible')}>
            <HoverSwap primary={t`Updated ${lastUpdatedLabel}`} secondary={formatDateTime(lastUpdated ?? new Date())} />
          </span>
          {error && !error.pageToken && !!count && <LoadError message={error.message} retry={() => fetchReplays()} />}
        </div>
        {/* Holds its room while the answer is on its way, or the bar could take a line more and move the list. */}
        <span
          className={cn('ml-auto text-xs text-muted-foreground tabular-nums', !(count && isCurrent) && 'invisible')}
        >
          {count ? countOf(count, !nextToken) : countOf(PAGE_SIZE, false)}
        </span>
      </div>
      {body}
    </Page>
  )
}

export default Replays
