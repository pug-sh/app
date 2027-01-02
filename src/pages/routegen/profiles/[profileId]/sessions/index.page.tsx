import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { AlertCircle, Loader2, User } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import type { ProfileSession } from '@/api/genproto/shared/activity/v1/activity_pb'
import { ProfileSessionSort } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import HoverSwap from '@/components/hover-swap'
import LoadError from '@/components/load-error'
import NoProject from '@/components/no-project'
import { PlatformLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { SkeletonRows } from '@/components/skeleton-rows'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { stringifyQueryKey } from '@/hooks/use-debounced-query'
import { useLastAnswer } from '@/hooks/use-last-answer'
import { formatRelative, useNow } from '@/hooks/use-relative-time'
import { formatCount } from '@/lib/intl'
import { useRouteParams } from '@/lib/route-params'
import { errorReason, rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { AssistantName } from '../_assistant'

const formatDuration = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const seconds = total % 60
  if (total < 60) return t`${seconds}s`
  const minutes = Math.floor(total / 60) % 60
  if (total < 3600) return t`${minutes}m ${seconds}s`
  const hours = Math.floor(total / 3600)
  return t`${hours}h ${minutes}m`
}

type SortKey = 'started' | 'duration' | 'events'

const SORTS: Record<SortKey, ProfileSessionSort> = {
  started: ProfileSessionSort.STARTED_AT,
  duration: ProfileSessionSort.DURATION,
  events: ProfileSessionSort.EVENT_COUNT,
}

// Memoized, so Load more's spinner doesn't redraw every row already listed; `now` redraws it on the page's clock.
const SessionRow = memo(function SessionRow({
  session: s,
  profileId,
  now,
}: {
  session: ProfileSession
  profileId: string
  now: number
}) {
  const startedAt = tsToDate(s.startedAt)
  const endedAt = tsToDate(s.endedAt)
  return (
    <tr className="border-b border-border/50 transition-colors hover:bg-muted/40">
      <td className="py-2.5 pr-4">
        <ProjectLink
          href={`/profiles/${encodeURIComponent(profileId)}/sessions/${encodeURIComponent(s.sessionId)}/journey`}
          translate="no"
          className="text-xs font-mono text-link hover:underline underline-offset-4"
        >
          {s.sessionId.slice(0, 8)}
        </ProjectLink>
      </td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">
        {startedAt ? <HoverSwap primary={formatDateTime(startedAt)} secondary={formatRelative(startedAt, now)} /> : '–'}
      </td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">
        {startedAt && endedAt ? formatDuration(endedAt.getTime() - startedAt.getTime()) : '–'}
      </td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground tabular-nums">{formatCount(Number(s.eventCount))}</td>
      <td className="py-2.5 pr-4 text-xs text-muted-foreground">
        {s.assistant ? (
          // It can call itself anything, and a table gives a long name all the room it asks for.
          <AssistantName name={s.assistant.name} className="max-w-48" />
        ) : (
          <PlatformLabel
            browser={s.browser}
            os={s.os}
            device={s.device}
            platform={s.platform}
            bot={s.bot}
            iconSize={14}
          />
        )}
      </td>
    </tr>
  )
})

const ProfileSessions = () => {
  const { profileId } = useRouteParams<{ profileId: string }>()
  const project = useAtomValue(activeProjectAtom)
  if (!project) return <NoProject title={t`Profile`} icon={User} />
  if (!profileId) return null
  // ProjectSync keys the route subtree by project, not by profile, so without a key of its own this
  // list would render one profile's rows under the next profile's links.
  return <SessionsBody key={profileId} profileId={profileId} />
}

const SKELETON_BLOCKS = ['h-3 w-14', 'h-3 w-25', 'h-3 w-11', 'h-3 w-4', 'h-3 w-34']

const SessionsBody = ({ profileId }: { profileId: string }) => {
  const activityRPC = useAtomValue(activityRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const [sortKey, setSortKey] = useState<SortKey>('started')
  const query = stringifyQueryKey({ projectId: headers?.['x-project-id'], profileId, sortKey })
  const { rows: sessions, nextToken, setAnswer } = useLastAnswer<ProfileSession>('person-sessions', query)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ message: string; pageToken: string; retryToken: string } | null>(null)
  const requestRef = useRef(0)
  const now = useNow()

  const fetchSessions = useCallback(
    async (pageToken = '') => {
      setLoading(true)
      setError(null)
      const seq = ++requestRef.current
      try {
        const resp = await activityRPC.getProfileSessions(
          { distinctId: profileId, pageSize: 100, pageToken, sort: SORTS[sortKey], includeBots: true },
          { headers },
        )
        // A sort change re-issues while the previous request is in flight, and a stale answer
        // landing last would store its cursor under the new sort's header.
        if (seq !== requestRef.current) return
        const { sessions: rows, nextPageToken: nextToken } = resp
        if (pageToken) setAnswer(prev => prev && { ...prev, rows: [...prev.rows, ...rows], nextToken })
        else setAnswer({ query, rows, nextToken, updated: new Date() })
      } catch (err) {
        if (seq !== requestRef.current) return
        toastRPCError(err, t`Failed to load sessions`)
        // A refused page token is refused again, so Retry starts from the top.
        const retryToken = errorReason(err) === 'INVALID_PAGE_TOKEN' ? '' : pageToken
        setError({ message: rpcErrorMessage(err, t`Failed to load sessions`), pageToken, retryToken })
      } finally {
        if (seq === requestRef.current) setLoading(false)
      }
    },
    [profileId, headers, activityRPC, sortKey, query, setAnswer],
  )

  useEffect(() => {
    fetchSessions()
  }, [fetchSessions])

  if (error && !sessions?.length) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <AlertCircle className="w-10 h-10 mb-4 opacity-15" />
        <p className="text-sm font-medium mb-1">{error.message}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchSessions()}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    )
  }
  if (sessions?.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>No sessions yet for this profile.</Trans>
      </p>
    )
  }

  const SortHeader = ({ k, label }: { k: SortKey; label: string }) => (
    <th
      className={cn(
        'py-2 pr-4 text-left font-medium cursor-pointer hover:text-foreground',
        sortKey === k && 'text-foreground',
      )}
      onClick={() => setSortKey(k)}
    >
      {label}
      {sortKey === k && <span className="ml-1">↓</span>}
    </th>
  )

  return (
    <>
      {error && !error.pageToken && (
        <LoadError className="mb-2" message={error.message} retry={() => fetchSessions()} />
      )}
      {/* <main> clips sideways overflow, so a table wider than the screen scrolls in here. */}
      <div className="overflow-x-auto">
        <table className="w-full">
          {/* Set, so the columns stay put when the rows land. */}
          <colgroup>
            {['16%', '21%', '18%', '15%', '30%'].map(width => (
              <col key={width} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Session</Trans>
              </th>
              <SortHeader k="started" label={t({ message: 'Started', context: 'when a session began' })} />
              <SortHeader k="duration" label={t`Duration`} />
              <SortHeader k="events" label={t`Events`} />
              <th className="py-2 pr-4 text-left font-medium">
                <Trans>Device</Trans>
              </th>
            </tr>
          </thead>
          {!sessions && <SkeletonRows className="h-10.5" blocks={SKELETON_BLOCKS} />}
          <tbody>
            {sessions?.map(s => (
              <SessionRow key={s.sessionId} session={s} profileId={profileId} now={now} />
            ))}
          </tbody>
        </table>
      </div>

      {error?.pageToken && (
        <LoadError
          className="mt-4 mb-2 justify-center"
          message={error.message}
          retry={() => fetchSessions(error.retryToken)}
        />
      )}

      {!error && nextToken && (
        <div className="my-4">
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => fetchSessions(nextToken)}
            disabled={loading}
          >
            {loading ? <Loader2 className="animate-spin" /> : t`Load more sessions`}
          </Button>
        </div>
      )}
    </>
  )
}

export default ProfileSessions
