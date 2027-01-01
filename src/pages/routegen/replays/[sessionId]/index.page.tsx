import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, MonitorPlay } from 'lucide-react'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { trackFeature } from '@/analytics/pug'
import { recordingsRPCAtom } from '@/api/rpc'
import Page from '@/components/layout/page'
import NoProject from '@/components/no-project'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { datedOf } from '@/lib/passive-events'
import { useProjectNavigate } from '@/lib/project-path'
import { useRouteParams } from '@/lib/route-params'
import { rpcErrorMessage } from '@/lib/rpc-error'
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
import { type Jump, Player } from './player'
import { goalsOf, happenedIn, pagesOf, type Reached } from './steps'
import { indexAt, loadsOf, msOf, partsOf, turnsOf } from './turns'
import { useTurns } from './use-turns'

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
  // Where somebody went, or where the replay went on to.
  const [moved, setMoved] = useState<Jump>()
  // The moment that the address asks for, in seconds from the start of the visit.
  const [asked] = useState(() => Number(new URLSearchParams(window.location.search).get('t')))
  // The page loads that can't be played, which the replay passes over.
  const [broken, setBroken] = useState<string[]>([])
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
  const start = span?.start ?? 0
  const length = span ? span.end - start : 0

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

  const opening = useMemo((): Jump => {
    const at = asked * 1000
    return { at: at > 0 && at <= length ? at : 0, before: true }
  }, [asked, length])
  const jump = moved ?? opening

  const loads = useMemo(() => loadsOf(streams ?? [], start), [streams, start])
  const parts = useMemo(() => partsOf(loads.filter(({ streamId }) => !broken.includes(streamId))), [loads, broken])
  const partIndex = indexAt(parts, jump.at)
  const { turns, shown, error, retry } = useTurns(parts, partIndex, async (part, signal) => {
    const recorded = await Promise.all(
      part.loads.map(({ streamId }) =>
        loadEvents(pageToken =>
          recordingsRPC.listRecordingChunks({ sessionId, streamId, pageToken }, { headers, signal }),
        ),
      ),
    )
    const turns = turnsOf(part, recorded, start)
    if (turns.length === 0) setBroken(broken => [...broken, ...part.loads.map(({ streamId }) => streamId)])
    return turns
  })
  const turnIndex = turns ? indexAt(turns, jump.at) : -1
  const turn = turns?.[turnIndex]
  const next = turns?.[turnIndex + 1] ?? parts[partIndex + 1]

  const loadGoals = useSetAtom(loadGoalNamesAtom)
  useEffect(() => void loadGoals(), [loadGoals])
  // What the person did meanwhile, and with which browser. A replay plays without it too.
  const key = span && visitKey(sessionId, span)
  const tracked = useAtomValue(key ? visitEventsFamilyAtom(key) : pendingAtom)
  const reached = useAtomValue(key ? visitGoalsFamilyAtom(key) : pendingAtom)?.data ?? NONE

  const { steps, rows } =
    useMemo(
      () => tracked?.data && happenedIn(tracked.data, start, start + length, reached),
      [tracked, start, length, reached],
    ) ?? {}
  const pages = useMemo(() => pagesOf(steps ?? [], loads, shown), [steps, loads, shown])

  const follow = useCallback(
    (at: number) => {
      setRow(rows?.findLastIndex(row => row.at <= at) ?? -1)
      setWatched(sessionId, at)
    },
    [rows, setWatched, sessionId],
  )
  const goTo = useCallback((from: 'event' | 'goal', at: number) => {
    setMoved({ at, before: true })
    playerRef.current?.scrollIntoView({ block: 'nearest' })
    trackFeature({ featureId: 'replays.go_to', featureName: 'Go to a moment of a replay' }, { from })
  }, [])
  const goToRow = useCallback((at: number) => goTo('event', at), [goTo])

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

  const moments = reached.flatMap((each): Moment[] => {
    const step = steps?.find(step => goalsOf([step], [each]).length > 0)
    return step ? [{ id: each.goal.id, name: each.goal.displayName, at: step.at }] : []
  })
  const summary = known ?? (listed.error ? null : listed.data)
  const cantPlay = !!streams && parts.length === 0

  return (
    <Page
      title={t`Replay`}
      header={
        <ReplayHeader
          sessionId={sessionId}
          summary={summary}
          visit={
            span && {
              startedAt: new Date(start),
              length,
              firstUrl: streams?.[0]?.pageUrl ?? known?.firstPageUrl ?? '',
            }
          }
          made={tracked && (datedOf(tracked.data ?? [])[0]?.autoProperties ?? null)}
          goals={moments}
          onGoal={({ at }) => goTo('goal', at)}
          skips={known && { previous: place > 0, next: !!replays?.[place + 1], onSkip: skip }}
        />
      }
    >
      {/* The player is as wide as it can be with all of it in the window. The events beside it take the rest. */}
      <div className="grid grid-cols-1 gap-x-6 gap-y-8 [--player:calc(max(20rem,100dvh-14rem)*16/9)] xl:grid-cols-[minmax(0,var(--player))_minmax(20rem,1fr)]">
        <div ref={playerRef} className="max-w-(--player) scroll-mt-4">
          {error && <Notice icon={AlertCircle} text={error} retry={retry} />}
          {!error && cantPlay && <Notice icon={MonitorPlay} text={t`This replay can't be played.`} />}
          {!error && !cantPlay && (
            <Player
              turn={turn}
              pages={pages}
              steps={steps}
              reached={reached}
              total={length}
              jump={jump}
              linkAt={linkAt}
              onTime={follow}
              onSeek={setMoved}
              onEnd={next && (() => setMoved({ at: next.from }))}
              onSkip={skip}
              onBroken={streamId => setBroken(broken => [...broken, streamId])}
            />
          )}
        </div>
        <Events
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
