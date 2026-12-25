import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { type ExtractAtomValue, useAtom, useAtomValue } from 'jotai'
import { unwrap } from 'jotai/utils'
import { AlertCircle, User } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ActivityEvent, HeatmapDay } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import LoadingSpinner from '@/components/loading-spinner'
import NoProject from '@/components/no-project'
import ProjectLink from '@/components/project-link'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { formatRelative } from '@/hooks/use-relative-time'
import { useRouteParams } from '@/lib/route-params'
import { rpcErrorMessage, toastRPCError } from '@/lib/rpc-error'
import { structToEntries } from '@/lib/struct'
import { formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { profileFamilyAtom, profileStatsFamilyAtom } from './_data'

const SectionHeader = ({ title, right }: { title: string; right?: React.ReactNode }) => (
  <div className="flex items-center gap-2 mb-2">
    <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{title}</span>
    <div className="flex-1 h-px bg-border" />
    {right && <span className="text-xs text-muted-foreground">{right}</span>}
  </div>
)

const HEATMAP_DAYS = 60
const DAY_MS = 86_400_000

// The server omits days with no events, so fill the window in: a column's position is its date,
// and unfilled gaps collapse. Keyed in UTC to match the server's toDate() buckets.
const densifyHeatmap = (days: HeatmapDay[]) => {
  const counts = new Map(days.map(d => [d.date, d.count]))
  const now = new Date()
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (HEATMAP_DAYS - 1) * DAY_MS
  return Array.from({ length: HEATMAP_DAYS }, (_, i) => {
    const date = new Date(start + i * DAY_MS).toISOString().slice(0, 10)
    return { date, count: counts.get(date) ?? 0n }
  })
}

const eventCount = (n: bigint) => plural(Number(n), { one: '# event', other: '# events' })

type HeatmapProps = {
  days: HeatmapDay[]
  failed: boolean
  error: unknown
  onRetry: () => void
  retrying: boolean
}

const Heatmap = ({ days, failed, error, onRetry, retrying }: HeatmapProps) => {
  if (failed) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <AlertCircle className="w-3.5 h-3.5" />
        <span>{rpcErrorMessage(error, t`Couldn't load activity.`)}</span>
        <Button variant="outline" size="sm" className="h-6 text-xs" onClick={onRetry} disabled={retrying}>
          {retrying ? t`Retrying…` : t`Retry`}
        </Button>
      </div>
    )
  }
  if (days.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>No activity in the last 60 days.</Trans>
      </p>
    )
  }

  const cells = densifyHeatmap(days)
  const maxNum = Number(cells.reduce((m, d) => (d.count > m ? d.count : m), 0n)) || 1
  const total = eventCount(cells.reduce((sum, d) => sum + d.count, 0n))

  return (
    <div
      className="flex gap-[2px] overflow-x-auto"
      role="img"
      aria-label={t`Activity over the last ${HEATMAP_DAYS} days: ${total}`}
    >
      {cells.map(d => {
        const empty = d.count === 0n
        return (
          <div
            key={d.date}
            className={cn('h-8 w-2 shrink-0 rounded-sm', empty ? 'bg-muted' : 'bg-chart-1')}
            style={empty ? undefined : { opacity: 0.2 + (Number(d.count) / maxNum) * 0.8 }}
            title={`${d.date} · ${eventCount(d.count)}`}
          />
        )
      })}
    </div>
  )
}

type ProfileStats = Awaited<ExtractAtomValue<ReturnType<typeof profileStatsFamilyAtom>>>

// What the strip has while its request runs: nothing at first, and on a retry the failure it started from.
const whileLoading = (last?: ProfileStats) => last && { ...last, retrying: true }

// Unwrapped, not suspended on: React holds whatever replaces a Suspense fallback until 300ms after the fallback showed.
const ActivityStrip = ({ profileId }: { profileId: string }) => {
  const [stats, refreshStats] = useAtom(unwrap(profileStatsFamilyAtom(profileId), whileLoading))
  if (!stats) return <div className="h-8" />

  return (
    <Heatmap
      days={stats.resp?.heatmap ?? []}
      failed={stats.failed}
      error={stats.error}
      onRetry={() => refreshStats()}
      retrying={'retrying' in stats}
    />
  )
}

const ProfileOverview = () => {
  const { profileId } = useRouteParams<{ profileId: string }>()
  const project = useAtomValue(activeProjectAtom)
  if (!project) return <NoProject title={t`Profile`} icon={User} />
  if (!profileId) return null
  return <OverviewBody profileId={profileId} />
}

const OverviewBody = ({ profileId }: { profileId: string }) => {
  // Unwrapped, as in the shell: suspending here would hold back the requests below.
  const profile = useAtomValue(unwrap(profileFamilyAtom(profileId)))
  const project = useAtomValue(activeProjectAtom)
  const activityRPC = useAtomValue(activityRPCAtom)
  const headers = useAtomValue(projectHeaderAtom)
  // Null until answered.
  const [recent, setRecent] = useState<ActivityEvent[] | null>(null)
  const [recentError, setRecentError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!headers) return
    let cancelled = false
    setRecent(null)
    setRecentError(null)
    activityRPC
      .getActivityFeed({ distinctId: profileId, pageSize: 10, pageToken: '', includeBots: true }, { headers })
      .then(resp => {
        if (!cancelled) setRecent(resp.events.slice(0, 10))
      })
      .catch(err => {
        if (cancelled) return
        toastRPCError(err, t`Failed to load recent activity`)
        setRecentError(rpcErrorMessage(err, t`Failed to load recent activity`))
      })
    return () => {
      cancelled = true
    }
  }, [profileId, headers, activityRPC, reloadKey])

  // structToEntries strips object/array/null values; total trait count comes from raw keys
  // so the "See all N" link matches what the Properties tab actually renders.
  const totalProps = Object.keys(profile?.properties ?? {}).length
  const propEntries = profile?.properties ? structToEntries(profile.properties) : []
  const sortedProps = [...propEntries].sort(
    ([a], [b]) => Number(a.startsWith('$')) - Number(b.startsWith('$')) || a.localeCompare(b),
  )
  const topProps = sortedProps.slice(0, 5)

  return (
    <div className="space-y-8">
      <section>
        <SectionHeader title={t`Activity`} right={t`last 60 days`} />
        <ActivityStrip profileId={profileId} />
      </section>

      {topProps.length > 0 && (
        <section>
          <SectionHeader
            title={t`Identified properties`}
            right={plural(totalProps, { one: '# trait', other: '# traits' })}
          />
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-xs">
            {topProps.map(([key, value]) => (
              <div key={key} className="contents">
                <dt translate="no" className="font-mono text-muted-foreground">
                  {key}
                </dt>
                <dd translate="no" className="truncate" title={value}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          {totalProps > topProps.length && (
            <ProjectLink
              href={`/profiles/${encodeURIComponent(profileId)}/properties`}
              className="mt-3 inline-block text-xs text-link hover:underline underline-offset-4"
            >
              {t`See all ${totalProps} →`}
            </ProjectLink>
          )}
        </section>
      )}

      {/* The events are on their way too, but the traits land above them and would push them down, so both wait. */}
      {profile === undefined ? (
        <LoadingSpinner />
      ) : (
        <section>
          <SectionHeader title={t`Recent activity`} right={t`last 10 events`} />
          {recentError ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <AlertCircle className="w-3.5 h-3.5" />
              <span>{recentError}</span>
              <Button variant="outline" size="sm" className="h-6 text-xs" onClick={() => setReloadKey(k => k + 1)}>
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : !recent ? (
            <TimelineSkeleton rows={10} rail={false} />
          ) : recent.length === 0 ? (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                <Trans>No events yet for this profile.</Trans>
              </p>
              {project && (
                <p className="text-xs text-faint">
                  <Trans>Project</Trans>{' '}
                  <span translate="no">
                    <span className="font-mono">{project.id}</span>
                    {project.displayName && <> · {project.displayName}</>}
                  </span>
                </p>
              )}
            </div>
          ) : (
            // The Events tab's rows without its timeline rail: they open on click, and their cards' "+N more" opens them.
            <ul>
              {recent.map(e => {
                const d = tsToDate(e.occurTime)
                return (
                  <li key={e.eventId}>
                    <TimelineEventItem
                      event={e}
                      timeLabel={d ? { primary: formatRelative(d), secondary: formatDateTime(d) } : null}
                      place="profile"
                      rail={false}
                    />
                  </li>
                )
              })}
            </ul>
          )}
          <ProjectLink
            href={`/profiles/${encodeURIComponent(profileId)}/events`}
            className="mt-3 inline-block text-xs text-link hover:underline underline-offset-4"
          >
            <Trans>See all events →</Trans>
          </ProjectLink>
        </section>
      )}
    </div>
  )
}

export default ProfileOverview
