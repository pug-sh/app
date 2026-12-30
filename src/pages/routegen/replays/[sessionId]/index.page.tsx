import { type Timestamp, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, MonitorPlay } from 'lucide-react'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { RecordingStream } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { recordingsRPCAtom } from '@/api/rpc'
import Page from '@/components/layout/page'
import NoProject from '@/components/no-project'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { useProjectNavigate } from '@/lib/project-path'
import { useRouteParams } from '@/lib/route-params'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { loadGoalNamesAtom } from '../../goals/goals.atoms'
import { Notice } from '../notice'
import {
  forgetFailed,
  listAtom,
  pendingAtom,
  spanOf,
  visitEventsFamilyAtom,
  visitGoalsFamilyAtom,
  visitKey,
} from '../visit.atoms'
import { watchedAtom } from '../watched.atoms'
import { Events } from './events'
import { type Moment, ReplayHeader } from './header'
import { loadEvents } from './load'
import { MoreReplays } from './more-replays'
import { PageLoads } from './page-loads'
import { Player } from './player'
import { goalsOf, happenedIn, type Reached } from './steps'

const msOf = (time: Timestamp | undefined) => (time ? timestampMs(time) : 0)
const lengthOf = (stream: RecordingStream | undefined) => msOf(stream?.endTime) - msOf(stream?.startTime)

// Where in its page loads a moment is: in the last to open of those that were open then, or else in the next.
const placeOf = (streams: RecordingStream[], moment: number) => {
  const open = streams.findLastIndex(s => msOf(s.startTime) <= moment && moment <= msOf(s.endTime))
  const page = open < 0 ? streams.findIndex(s => msOf(s.startTime) > moment) : open
  return page < 0 ? { page: 0 } : { page, jump: { at: Math.max(0, moment - msOf(streams[page].startTime)) } }
}

// This page, opening at a moment of the visit.
const linkAt = (moment: number) => {
  const url = new URL(window.location.href)
  url.search = `t=${Math.floor(moment / 1000)}`
  return url.href
}

const NONE: Reached[] = []

const Replay = ({ sessionId }: { sessionId: string }) => {
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const setWatched = useSetAtom(watchedAtom)
  const navigate = useProjectNavigate()
  // The page load that plays, and the moment in it that somebody asked for.
  const [picked, setPicked] = useState<{ page: number; jump?: { at: number } }>()
  // The moment that the address asks for, in seconds from the start of the visit.
  const [asked] = useState(() => Number(new URLSearchParams(window.location.search).get('t')))
  const [broken, setBroken] = useState<string>()
  const [row, setRow] = useState(-1)
  const [, drawAgain] = useReducer((count: number) => count + 1, 0)
  const playerRef = useRef<HTMLDivElement>(null)

  const list = useAtomValue(listAtom)
  const replays = list?.projectId === headers?.['x-project-id'] ? list?.replays : undefined
  const place = replays?.findIndex(replay => replay.sessionId === sessionId) ?? -1
  const known = replays?.[place]

  const recording = useDebouncedQuery(
    sessionId,
    signal => recordingsRPC.getRecording({ sessionId }, { headers, signal }),
    { debounceMs: 0 },
  )
  const streams = recording.data?.streams
  let span = known && spanOf(known)
  // Two tabs overlap, so the last to open isn't always the last to close.
  if (streams?.[0]) span = { start: msOf(streams[0].startTime), end: Math.max(...streams.map(s => msOf(s.endTime))) }

  // A recording doesn't say whose it is. The list does, and it can be asked for the millisecond this one starts at.
  const listed = useDebouncedQuery(
    stringifyQueryKey({ listed: sessionId }),
    async signal => {
      const from = msOf(streams?.[0]?.startTime)
      const timeRange = { from: timestampFromMs(from), to: timestampFromMs(from + 1) }
      const { recordings } = await recordingsRPC.listRecordings(
        { filter: { timeRange, includeBots: true } },
        { headers, signal },
      )
      return recordings.find(r => r.sessionId === sessionId) ?? null
    },
    { enabled: !!streams?.[0] && !known, debounceMs: 0 },
  )

  const opening = useMemo(
    () => (streams?.[0] && asked > 0 ? placeOf(streams, msOf(streams[0].startTime) + asked * 1000) : { page: 0 }),
    [streams, asked],
  )
  const { page, jump }: { page: number; jump?: { at: number } } = picked ?? opening
  const stream = streams?.[page]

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
  // What the person did meanwhile, and with which browser. A replay plays without it too.
  const key = span && visitKey(sessionId, span)
  const tracked = useAtomValue(key ? visitEventsFamilyAtom(key) : pendingAtom)
  const reached = useAtomValue(key ? visitGoalsFamilyAtom(key) : pendingAtom)?.data ?? NONE

  const pages = useMemo(() => {
    const did = tracked?.data
    return did && streams?.map(({ startTime, endTime }) => happenedIn(did, msOf(startTime), msOf(endTime), reached))
  }, [tracked, streams, reached])
  const { steps, rows } = pages?.[page] ?? {}

  const from = span && stream ? msOf(stream.startTime) - span.start : 0
  const follow = useCallback(
    (at: number) => {
      setRow(rows?.findLastIndex(row => row.at <= at) ?? -1)
      setWatched(sessionId, from + at)
    },
    [rows, setWatched, sessionId, from],
  )
  const goTo = useCallback((from: 'event' | 'goal', page: number, at: number) => {
    setPicked({ page, jump: { at } })
    playerRef.current?.scrollIntoView({ block: 'nearest' })
    trackFeature({ featureId: 'replays.go_to', featureName: 'Go to a moment of a replay' }, { from })
  }, [])
  const goToRow = useCallback((at: number) => goTo('event', page, at), [goTo, page])

  // In its place in the history, so that Back leads to the list.
  const skip = (steps: number) => {
    const next = known && replays?.[place + steps]
    if (!next) return
    trackFeature(
      { featureId: 'replays.skip', featureName: 'Go to the next replay' },
      { to: steps > 0 ? 'next' : 'previous' },
    )
    navigate(`/replays/${encodeURIComponent(next.sessionId)}`, { replace: true })
  }

  if (recording.error) {
    return (
      <Page title={t`Replay`}>
        <Notice icon={AlertCircle} text={recording.error} retry={recording.retry} />
      </Page>
    )
  }

  // The first moment of each goal that a replay shows.
  const moments = reached.flatMap((each): Moment[] => {
    for (const [page, { steps }] of pages?.entries() ?? []) {
      const step = steps.find(step => goalsOf([step], [each]).length > 0)
      if (step) return [{ id: each.goal.id, name: each.goal.displayName, page, at: step.at }]
    }
    return []
  })
  const summary = known ?? (listed.error ? null : listed.data)
  const isLast = !streams || page === streams.length - 1
  const cantPlay = events?.length === 0 || broken === streamId

  return (
    <Page
      title={t`Replay`}
      header={
        <ReplayHeader
          sessionId={sessionId}
          summary={summary}
          visit={
            span && {
              startedAt: new Date(span.start),
              length: span.end - span.start,
              firstUrl: streams?.[0]?.pageUrl ?? known?.firstPageUrl ?? '',
            }
          }
          made={tracked && (tracked.data?.[0]?.autoProperties ?? null)}
          goals={moments}
          onGoal={({ page, at }) => goTo('goal', page, at)}
          skips={known && { previous: place > 0, next: !!replays?.[place + 1], onSkip: skip }}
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
              pageUrl={stream?.pageUrl}
              steps={steps}
              reached={reached}
              duration={lengthOf(stream)}
              jump={events && jump}
              linkAt={at => linkAt(from + at)}
              onTime={follow}
              onEnd={isLast ? undefined : () => setPicked({ page: page + 1 })}
              onSkip={skip}
              onBroken={() => setBroken(streamId)}
            />
          )}
        </div>
        {streams && streams.length > 1 && (
          <PageLoads streams={streams} playing={page} onPick={page => setPicked({ page })} />
        )}
        <Events
          key={streamId}
          // Below the player, it waits to hear whether page loads come between them.
          className={cn(!stream && 'max-xl:hidden')}
          page={streams && streams.length > 1 ? stream?.pageUrl : undefined}
          rows={rows}
          error={tracked?.error ? rpcErrorMessage(tracked.error, t`Failed to load events`) : null}
          onRetry={() => {
            forgetFailed()
            drawAgain()
          }}
          reached={reached}
          playing={row}
          onSeek={goToRow}
        />
        {summary && <MoreReplays sessionId={sessionId} distinctId={summary.distinctId} />}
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
