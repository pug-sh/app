import { type Timestamp, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, MonitorPlay } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { RecordingStream } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { EventExplorerSortDirection } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom, recordingsRPCAtom } from '@/api/rpc'
import Page from '@/components/layout/page'
import NoProject from '@/components/no-project'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { useRouteParams } from '@/lib/route-params'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { goalsAtom, loadGoalNamesAtom } from '../../goals/goals.atoms'
import { loadSession } from '../../profiles/[profileId]/sessions/[sessionId]/load'
import { Notice } from '../notice'
import { Events } from './events'
import { type Moment, ReplayHeader } from './header'
import { loadEvents } from './load'
import { PageLoads } from './page-loads'
import { Player } from './player'
import { loadReached } from './reached'
import { goalsOf, happenedIn, LEAD_MS, type Reached, TAIL_MS } from './steps'

const msOf = (time: Timestamp | undefined) => (time ? timestampMs(time) : 0)
const lengthOf = (stream: RecordingStream | undefined) => msOf(stream?.endTime) - msOf(stream?.startTime)

const NONE: Reached[] = []

const Replay = ({ sessionId }: { sessionId: string }) => {
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const activityRPC = useAtomValue(activityRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  // The page load that plays, and the moment in it that somebody asked for.
  const [picked, setPicked] = useState<{ page: number; jump?: { at: number } }>({ page: 0 })
  const [broken, setBroken] = useState<string>()
  const [row, setRow] = useState(-1)
  const playerRef = useRef<HTMLDivElement>(null)

  const recording = useDebouncedQuery(
    sessionId,
    signal => recordingsRPC.getRecording({ sessionId }, { headers, signal }),
    { debounceMs: 0 },
  )
  const streams = recording.data?.streams
  const stream = streams?.[picked.page]
  const start = streams?.[0]?.startTime
  // Two tabs overlap, so the last to open isn't always the last to close.
  const end = Math.max(...(streams ?? []).map(s => msOf(s.endTime)))

  // A recording doesn't say whose it is. The list does, and it can be asked for the millisecond this one starts at.
  const listed = useDebouncedQuery(
    stringifyQueryKey({ listed: sessionId }),
    async signal => {
      const from = msOf(start)
      const timeRange = { from: timestampFromMs(from), to: timestampFromMs(from + 1) }
      const { recordings } = await recordingsRPC.listRecordings(
        { filter: { timeRange, includeBots: true } },
        { headers, signal },
      )
      return recordings.find(r => r.sessionId === sessionId) ?? null
    },
    { enabled: !!start, debounceMs: 0 },
  )

  const visitQuery = () => ({
    sessionId,
    timeRange: { from: timestampFromMs(msOf(start) - LEAD_MS), to: timestampFromMs(end + TAIL_MS) },
    includeBots: true,
    sortDirection: EventExplorerSortDirection.ASCENDING,
  })
  // What the person did meanwhile, and with which browser. A replay plays without it too.
  const tracked = useDebouncedQuery(
    stringifyQueryKey({ events: sessionId }),
    async signal => {
      const { events } = await loadSession((pageToken, pageSize) =>
        activityRPC.getEventExplorer({ ...visitQuery(), pageToken, pageSize }, { headers, signal }),
      )
      return events
    },
    { enabled: !!start, debounceMs: 0 },
  )

  const streamId = stream?.streamId ?? ''
  const chunks = useDebouncedQuery(
    streamId,
    signal =>
      loadEvents(pageToken =>
        recordingsRPC.listRecordingChunks({ sessionId, streamId, pageToken }, { headers, signal }),
      ),
    { enabled: !!stream, debounceMs: 0 },
  )
  // The stream before is kept while the next one loads.
  const events = chunks.dataKey === streamId ? chunks.data : undefined

  const loadGoals = useSetAtom(loadGoalNamesAtom)
  useEffect(() => void loadGoals(), [loadGoals])
  const goals = useAtomValue(goalsAtom)?.goals
  const goalHits = useDebouncedQuery(
    stringifyQueryKey({ goals: goals?.map(({ id, etag }) => [id, etag]) }),
    signal =>
      loadReached(goals ?? [], tracked.data ?? [], visitQuery(), query =>
        activityRPC.getEventExplorer(query, { headers, signal }),
      ),
    { enabled: !!goals?.length && !!tracked.data?.length, debounceMs: 0 },
  )
  const reached = goalHits.data ?? NONE

  const pages = useMemo(() => {
    const { data } = tracked
    return data && streams?.map(({ startTime, endTime }) => happenedIn(data, msOf(startTime), msOf(endTime), reached))
  }, [tracked.data, streams, reached])
  const { steps, rows } = pages?.[picked.page] ?? {}

  const follow = useCallback((at: number) => setRow(rows?.findLastIndex(row => row.at <= at) ?? -1), [rows])
  const goTo = useCallback((from: 'event' | 'goal', page: number, at: number) => {
    setPicked({ page, jump: { at } })
    playerRef.current?.scrollIntoView({ block: 'nearest' })
    trackFeature({ featureId: 'replays.go_to', featureName: 'Go to a moment of a replay' }, { from })
  }, [])
  const goToRow = useCallback((at: number) => goTo('event', picked.page, at), [goTo, picked.page])

  if (recording.error) {
    return (
      <Page title={t`Replay`}>
        <Notice icon={AlertCircle} text={recording.error} retry={recording.retry} />
      </Page>
    )
  }

  const startedAt = tsToDate(start)
  // The first moment of each goal that a replay shows.
  const moments = reached.flatMap((each): Moment[] => {
    for (const [page, { steps }] of pages?.entries() ?? []) {
      const step = steps.find(step => goalsOf([step], [each]).length > 0)
      if (step) return [{ id: each.goal.id, name: each.goal.displayName, page, at: step.at }]
    }
    return []
  })
  const isLast = !streams || picked.page === streams.length - 1
  const cantPlay = events?.length === 0 || broken === streamId

  return (
    <Page
      title={t`Replay`}
      header={
        <ReplayHeader
          sessionId={sessionId}
          summary={listed.error ? null : listed.data}
          visit={startedAt ? { startedAt, length: end - msOf(start), firstUrl: streams?.[0].pageUrl ?? '' } : undefined}
          made={tracked.data || tracked.error ? (tracked.data?.[0]?.autoProperties ?? null) : undefined}
          goals={moments}
          onGoal={({ page, at }) => goTo('goal', page, at)}
        />
      }
    >
      {/* The player is as wide as it can be with all of it in the window. The events beside it take the rest. */}
      <div className="grid grid-cols-1 gap-x-6 gap-y-8 [--player:calc(max(20rem,100dvh-14rem)*16/9)] xl:grid-cols-[minmax(0,var(--player))_minmax(20rem,1fr)]">
        <div ref={playerRef} className="max-w-(--player) scroll-mt-4">
          {chunks.error && <Notice icon={AlertCircle} text={chunks.error} retry={chunks.retry} />}
          {!chunks.error && cantPlay && <Notice icon={MonitorPlay} text={t`This replay can't be played.`} />}
          {!chunks.error && !cantPlay && (
            <Player
              events={events ?? null}
              steps={steps}
              reached={reached}
              duration={lengthOf(stream)}
              jump={events && picked.jump}
              onTime={follow}
              onEnd={isLast ? undefined : () => setPicked({ page: picked.page + 1 })}
              onBroken={() => setBroken(streamId)}
            />
          )}
        </div>
        {streams && streams.length > 1 && (
          <PageLoads streams={streams} playing={picked.page} onPick={page => setPicked({ page })} />
        )}
        <Events
          key={streamId}
          // Below the player, it waits to hear whether page loads come between them.
          className={cn(!stream && 'max-xl:hidden')}
          page={streams && streams.length > 1 ? stream?.pageUrl : undefined}
          rows={rows}
          error={tracked.error}
          onRetry={tracked.retry}
          reached={reached}
          playing={row}
          onSeek={goToRow}
        />
      </div>
    </Page>
  )
}

// Keyed, so one session's replay never plays under another's address.
const ReplayPage = () => {
  const { sessionId = '' } = useRouteParams<{ sessionId: string }>()
  const project = useAtomValue(activeProjectAtom)
  if (!project) return <NoProject title={t`Replay`} icon={MonitorPlay} />
  // A link that was cut short, which the server would only call "not a valid UUID".
  if (!/^[\da-f-]{36}$/i.test(sessionId)) {
    return (
      <Page title={t`Replay`}>
        <Notice icon={AlertCircle} text={t`Invalid link`} />
      </Page>
    )
  }
  return <Replay key={sessionId} sessionId={sessionId} />
}

export default ReplayPage
