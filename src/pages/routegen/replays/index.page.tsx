import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { AlertCircle, Loader2, MonitorPlay, Play } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { type RecordingSummary, UnavailableReason } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { recordingsRPCAtom } from '@/api/rpc'
import HoverSwap from '@/components/hover-swap'
import Page from '@/components/layout/page'
import { SECTION_LABELS, sectionDescription } from '@/components/layout/sections'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import ProjectLink from '@/components/project-link'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow } from '@/hooks/use-relative-time'
import { formatDuration } from '@/lib/duration'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { Notice } from './notice'
import { pathOf } from './path-of'

const countOrDash = (count: number) => (count > 0 ? formatCount(count) : '–')

const ReplayRow = memo(function ReplayRow({ replay: r, now }: { replay: RecordingSummary; now: number }) {
  const startedAt = tsToDate(r.startTime)
  const endedAt = tsToDate(r.endTime)
  return (
    <tr className="border-b border-border/50 transition-colors hover:bg-muted/40">
      <td className="py-2.5 pr-4 text-xs">
        <ProjectLink
          href={`/replays/${encodeURIComponent(r.sessionId)}`}
          translate="no"
          title={r.firstPageUrl}
          className="flex items-center gap-1.5 text-link hover:underline underline-offset-4"
        >
          <Play className="size-3 shrink-0" />
          <span className="truncate">{pathOf(r.firstPageUrl) || r.sessionId.slice(0, 8)}</span>
        </ProjectLink>
      </td>
      <td className="py-2.5 pr-4 text-xs">
        <ProjectLink
          href={`/profiles/${encodeURIComponent(r.distinctId)}`}
          translate="no"
          title={r.distinctId}
          className="block truncate font-mono text-link hover:underline underline-offset-4"
        >
          {r.distinctId}
        </ProjectLink>
      </td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">
        {startedAt ? <HoverSwap primary={formatDateTime(startedAt)} secondary={formatRelative(startedAt, now)} /> : '–'}
      </td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">
        {startedAt && endedAt ? formatDuration(endedAt.getTime() - startedAt.getTime()) : '–'}
      </td>
      <td className="py-2.5 pr-4 text-right text-xs text-muted-foreground tabular-nums">{formatCount(r.pageCount)}</td>
      <td className="py-2.5 pr-4 text-right text-xs text-muted-foreground tabular-nums">
        {countOrDash(r.rageClickCount)}
      </td>
      <td className="py-2.5 text-right text-xs text-muted-foreground tabular-nums">{countOrDash(r.deadClickCount)}</td>
    </tr>
  )
})

const SKELETON_BLOCKS = [
  'h-3 w-32',
  'h-3 w-40',
  'h-3 w-25',
  'h-3 w-11',
  'ml-auto h-3 w-4',
  'ml-auto h-3 w-4',
  'ml-auto h-3 w-4',
]

const whyEmpty = (reason: UnavailableReason | undefined, isOn: boolean) => {
  if (reason === UnavailableReason.NO_STORAGE) return t`Replays need file storage, and this server has none.`
  if (reason === UnavailableReason.ORG_NOT_ENABLED) return t`Replays aren't turned on for this organization.`
  if (!isOn) return t`Replays are off for this project.`
  return t`No replays yet. A visit shows up here a few minutes after it's recorded.`
}

const Replays = () => {
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const recordingsRPC = useAtomValue(recordingsRPCAtom)
  const query = stringifyQueryKey({ projectId: headers?.['x-project-id'] })
  const { rows, nextToken, setAnswer } = useLastAnswer<RecordingSummary>('replays', query)
  const [reason, setReason] = useState<UnavailableReason>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ message: string; pageToken: string; retryToken: string } | null>(null)
  const requestRef = useRef(0)
  const now = useNow()

  const fetchReplays = useCallback(
    async (pageToken = '') => {
      if (!headers) return
      setLoading(true)
      setError(null)
      const seq = ++requestRef.current
      try {
        const resp = await recordingsRPC.listRecordings({ pageSize: 50, pageToken }, { headers })
        const { recordings, nextPageToken: nextToken } = resp
        // Asked before the page says there are none, or its reason would change under the reader.
        const isEmpty = !pageToken && recordings.length === 0
        const status = isEmpty ? await recordingsRPC.getRecordingStatus({}, { headers }) : null
        if (seq !== requestRef.current) return
        setReason(status?.reason)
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
    [headers, recordingsRPC, query, setAnswer],
  )

  useEffect(() => {
    fetchReplays()
  }, [fetchReplays])

  const title = i18n._(SECTION_LABELS.replays)
  if (!project) return <NoProject title={title} icon={MonitorPlay} />

  const replays = rows?.length ? rows : null

  let body = (
    <>
      {error && !error.pageToken && <LoadError className="mb-2" message={error.message} retry={() => fetchReplays()} />}
      {/* <main> clips sideways overflow, so a table wider than the screen scrolls in here. */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-4xl table-fixed">
          <colgroup>
            <col />
            <col />
            <col className="w-36" />
            <col className="w-32" />
            <col className="w-24" />
            <col className="w-28" />
            <col className="w-28" />
          </colgroup>
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Replay</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>User</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans context="when a session began">Started</Trans>
              </th>
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Duration</Trans>
              </th>
              <th className="py-2 pr-4 text-right font-medium">
                <Trans>Pages</Trans>
              </th>
              <th className="py-2 pr-4 text-right font-medium">
                <Trans>Rage clicks</Trans>
              </th>
              <th className="py-2 text-right font-medium">
                <Trans>Dead clicks</Trans>
              </th>
            </tr>
          </thead>
          {!replays && <SkeletonRows className="h-9.25" blocks={SKELETON_BLOCKS} />}
          <tbody>
            {replays?.map(replay => (
              <ReplayRow key={replay.sessionId} replay={replay} now={now} />
            ))}
          </tbody>
        </table>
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
  if (!replays && error) body = <Notice icon={AlertCircle} text={error.message} retry={() => fetchReplays()} />
  else if (!replays && !loading)
    body = <Notice icon={MonitorPlay} text={whyEmpty(reason, !!project.recording?.enabled)} />

  return (
    <Page title={title} description={sectionDescription('replays')}>
      {body}
    </Page>
  )
}

export default Replays
