import { type Timestamp, timestampFromMs, timestampMs } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { AlertCircle, MonitorPlay } from 'lucide-react'
import { useState } from 'react'
import type { RecordingStream } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { recordingsRPCAtom } from '@/api/rpc'
import HoverSwap from '@/components/hover-swap'
import Page from '@/components/layout/page'
import NoProject from '@/components/no-project'
import ProjectLink from '@/components/project-link'
import SectionHeader from '@/components/section-header'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey, useDebouncedQuery } from '@/hooks/use-debounced-query'
import { formatRelative } from '@/hooks/use-relative-time'
import { formatDuration } from '@/lib/duration'
import { useRouteParams } from '@/lib/route-params'
import { formatClock, formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { Notice } from '../notice'
import { pathOf } from '../path-of'
import { loadEvents } from './load'
import { Player } from './player'

const msOf = (time: Timestamp | undefined) => (time ? timestampMs(time) : 0)
const lengthOf = (stream: RecordingStream | undefined) => msOf(stream?.endTime) - msOf(stream?.startTime)

const Replay = ({ sessionId }: { sessionId: string }) => {
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const [picked, setPicked] = useState(0)
  const [broken, setBroken] = useState<string>()

  const recording = useDebouncedQuery(
    sessionId,
    signal => recordingsRPC.getRecording({ sessionId }, { headers, signal }),
    { debounceMs: 0 },
  )
  const streams = recording.data?.streams
  const stream = streams?.[picked]
  const start = streams?.[0]?.startTime

  // A recording doesn't say whose it is. The list does, and it can be asked for the millisecond this one starts at.
  const person = useDebouncedQuery(
    stringifyQueryKey({ person: sessionId }),
    async signal => {
      const from = msOf(start)
      const timeRange = { from: timestampFromMs(from), to: timestampFromMs(from + 1) }
      const { recordings } = await recordingsRPC.listRecordings(
        { filter: { timeRange, includeBots: true } },
        { headers, signal },
      )
      return recordings.find(r => r.sessionId === sessionId)?.distinctId ?? ''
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

  if (recording.error) {
    return (
      <Page title={t`Replay`}>
        <Notice icon={AlertCircle} text={recording.error} retry={recording.retry} />
      </Page>
    )
  }

  const startedAt = tsToDate(start)
  // Two tabs overlap, so the last to open isn't always the last to close.
  const length = Math.max(...(streams ?? []).map(s => msOf(s.endTime))) - msOf(start)
  const hasNext = !!streams && picked < streams.length - 1

  let player = (
    <Player
      events={events ?? null}
      duration={lengthOf(stream)}
      onEnd={hasNext ? () => setPicked(picked + 1) : undefined}
      onBroken={() => setBroken(streamId)}
    />
  )
  if (chunks.error) player = <Notice icon={AlertCircle} text={chunks.error} retry={chunks.retry} />
  else if (events?.length === 0 || broken === streamId)
    player = <Notice icon={MonitorPlay} text={t`This replay can't be played.`} />

  return (
    <Page
      title={t`Replay`}
      header={
        <>
          <h1 className="text-2xl tracking-tight">{t`Replay`}</h1>
          <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {startedAt ? (
              <>
                <span className="tabular-nums">
                  <HoverSwap primary={formatDateTime(startedAt)} secondary={formatRelative(startedAt)} />
                </span>
                <span className="tabular-nums">{formatDuration(length)}</span>
                <span translate="no" title={stream?.pageUrl} className="min-w-0 truncate">
                  {pathOf(stream?.pageUrl ?? '')}
                </span>
              </>
            ) : (
              <Skeleton className="my-1 h-3 w-56 bg-muted-foreground/15" />
            )}
            {person.data === undefined && !person.error && (
              <Skeleton className="my-0.5 h-3 w-40 bg-muted-foreground/15" />
            )}
            {person.data && (
              <ProjectLink
                href={`/profiles/${encodeURIComponent(person.data)}`}
                translate="no"
                className="min-w-0 truncate font-mono text-xs text-link hover:underline underline-offset-4"
              >
                {person.data}
              </ProjectLink>
            )}
          </div>
        </>
      }
    >
      {player}
      {streams && streams.length > 1 && (
        <div className="mt-8">
          <SectionHeader title={t`Page loads`} count={streams.length} />
          {streams.map((s, i) => {
            const openedAt = tsToDate(s.startTime)
            return (
              <button
                key={s.streamId}
                type="button"
                aria-current={i === picked || undefined}
                className={cn(
                  'flex w-full items-center gap-4 border-b border-border/50 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40',
                  i === picked && 'font-medium text-foreground',
                )}
                onClick={() => setPicked(i)}
              >
                <span translate="no" title={s.pageUrl} className="min-w-0 flex-1 truncate">
                  {pathOf(s.pageUrl) || s.streamId.slice(0, 8)}
                </span>
                <span className="tabular-nums">{openedAt && formatClock(openedAt)}</span>
                <span className="w-16 text-right tabular-nums">{formatDuration(lengthOf(s))}</span>
              </button>
            )
          })}
        </div>
      )}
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
