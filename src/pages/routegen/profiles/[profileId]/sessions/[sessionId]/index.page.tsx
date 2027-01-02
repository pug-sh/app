import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Calendar, Clock, Timer } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'wouter/use-browser-location'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import { BrandIcon } from '@/components/brand-icon'
import { LocationLabel } from '@/components/country-flag'
import { DetailTooltip, tooltipPanelContent } from '@/components/detail-tooltip'
import NoProject from '@/components/no-project'
import { PlatformTooltip, unknownBrowserGlyph } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import TimelineEventItem, { TimelineSkeleton } from '@/components/timeline-event-item'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { useStickyBar } from '@/hooks/use-sticky-bar'
import { botOf, deviceModelOf, platformOf } from '@/lib/auto-properties'
import {
  browserForPlatform,
  formatBrowserLabel,
  formatOsLabel,
  resolveBrowserIcon,
  resolveDeviceIcon,
  resolveOsIcon,
} from '@/lib/brand-icons'
import { formatDuration } from '@/lib/duration'
import { getSeriesColor } from '@/lib/event-colors'
import { formatCount } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { activeOf, datedOf } from '@/lib/passive-events'
import { useRouteParams } from '@/lib/route-params'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { structGet } from '@/lib/struct'
import { formatClock, formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { AssistantName, assistantOf } from '../../_assistant'
import { CopyForAI } from './copy-for-ai'
import { JourneySkeleton, JourneyView } from './journey'
import { loadSession, SESSION_EVENT_CAP } from './load'
import { SavedOn, SavePdfButton } from './save-pdf'
import { type Row, storyOf } from './story'

// ── Session Summary ─────────────────────────────────────────────────────────

const SummaryStat = ({ label, value }: { label: string; value: ReactNode }) => (
  <div>
    <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
    {value === null ? (
      <Skeleton className="mt-1.5 mb-1 h-3 w-14 bg-muted-foreground/15" />
    ) : (
      <p className="text-sm font-medium tabular-nums truncate">{value}</p>
    )}
  </div>
)

const SessionSummary = ({
  sessionId,
  distinctId,
  events,
  rows,
  assistant,
  truncated,
  loading,
}: {
  sessionId: string
  distinctId: string
  events: ActivityEvent[]
  rows: Row[]
  assistant: ReturnType<typeof assistantOf>
  truncated: boolean
  loading: boolean
}) => {
  const active = activeOf(events)
  const dated = datedOf(events)
  // The API sends the newest event first.
  const startTime = tsToDate(dated.at(-1)?.occurTime)
  const endTime = tsToDate(dated.at(0)?.occurTime)
  const duration = active.length > 0 && startTime && endTime ? endTime.getTime() - startTime.getTime() : 0
  const lasted = duration > 0 ? formatDuration(duration) : '–'
  const uniqueKinds = new Set(active.map(e => e.kind)).size

  const firstAuto = dated.at(-1)?.autoProperties
  const platform = platformOf(firstAuto)
  // Suppressed at the read, so every use below (the render gate, the icon, the label) is already
  // right. On a native app $browser is the HTTP client ("Dart/3.x"), not a browser the session had.
  const browser = browserForPlatform(structGet(firstAuto, '$browser'), platform)
  const browserVersion = structGet(firstAuto, '$browserVersion')
  const os = structGet(firstAuto, '$os')
  const osVersion = structGet(firstAuto, '$osVersion')
  const device = deviceModelOf(firstAuto)
  const country = structGet(firstAuto, '$country')
  const city = structGet(firstAuto, '$city')
  const region = structGet(firstAuto, '$region')
  const ip = structGet(firstAuto, '$ip')
  const bot = botOf(firstAuto)

  const kindOf = (event: ActivityEvent | undefined) => {
    if (loading) return null
    return event ? <span translate="no">{event.kind}</span> : '–'
  }
  const browserIcon = resolveBrowserIcon(browser)
  const osIcon = resolveOsIcon(os)
  const deviceIcon = !browser && !os ? resolveDeviceIcon(device, os) : null

  return (
    <div className="mb-5 pb-4 border-b border-border space-y-4">
      <SavedOn />

      {/* Header row */}
      <div className="flex flex-wrap items-start gap-4">
        <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
          <Timer className="w-5 h-5 text-link" />
        </div>
        <div className="min-w-0 grow basis-56">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium">
              <Trans>Session</Trans>
            </p>
            <Badge translate="no" variant="secondary" className="font-mono text-xs">
              {sessionId.slice(0, 16)}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <ProjectLink
              href={`/profiles/${encodeURIComponent(distinctId)}/events`}
              translate="no"
              className="text-xs text-link font-mono hover:underline underline-offset-4"
            >
              {distinctId}
            </ProjectLink>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <SavePdfButton disabled={loading} />
          <CopyForAI
            sessionId={sessionId}
            profileId={distinctId}
            events={events}
            rows={rows}
            truncated={truncated}
            disabled={loading}
          />
        </div>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t">
        <SummaryStat label={t`Duration`} value={loading ? null : lasted} />
        <SummaryStat label={t`Events`} value={loading ? null : active.length} />
        <SummaryStat label={t`Entry`} value={kindOf(active.at(-1))} />
        <SummaryStat label={t`Exit`} value={kindOf(active.at(0))} />
      </div>

      {/* Time + device row */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {startTime && (
          <span className="flex items-center gap-1">
            <Calendar className="w-3 h-3" />
            {formatDateTime(startTime)}
            {endTime && ` – ${formatClock(endTime)}`}
          </span>
        )}
        {assistant && <AssistantName name={assistant.name} />}
        {!assistant && (browser || os || device) && (
          <DetailTooltip
            detail={
              <PlatformTooltip
                browser={browser}
                browserVersion={browserVersion}
                os={os}
                osVersion={osVersion}
                device={device}
                platform={platform}
                bot={bot}
              />
            }
            contentClassName={tooltipPanelContent}
            className="min-w-0 items-center gap-1.5"
          >
            <BrandIcon name={browserIcon} size={14} unknownGlyph={browser ? unknownBrowserGlyph(bot, 14) : null} />
            <BrandIcon name={osIcon} size={14} />
            <BrandIcon name={deviceIcon} size={14} />
            <span translate="no">
              {[formatBrowserLabel(browser, browserVersion), formatOsLabel(os, osVersion), device]
                .filter(Boolean)
                .join(' / ')}
            </span>
          </DetailTooltip>
        )}
        {(country || city) && (
          <LocationLabel
            city={city}
            region={region}
            country={country}
            suffix={ip ? <span className="opacity-50">({ip})</span> : undefined}
          />
        )}
        {loading ? (
          <Skeleton className="my-0.5 h-3 w-80 bg-muted-foreground/15" />
        ) : (
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {plural(uniqueKinds, { one: '# event type', other: '# event types' })}
          </span>
        )}
      </div>
    </div>
  )
}

// ── View Switch ─────────────────────────────────────────────────────────────

type SessionMode = 'journey' | 'timeline'

// The timeline draws a long session this many events at a time, newest first: as many as the page drew before it read
// a whole session, so a slow machine is never asked to lay out all 5,000 at once.
const EVENTS_PER_BATCH = 1000

const MODES: [SessionMode, MessageDescriptor][] = [
  ['timeline', msg`Timeline`],
  ['journey', msg`Journey`],
]

const ViewSwitch = ({ view, onChange }: { view: SessionMode; onChange: (view: SessionMode) => void }) => (
  <div role="group" aria-label={t`Session view`} className="inline-flex rounded-lg border border-border p-0.5">
    {MODES.map(([mode, label]) => (
      <button
        key={mode}
        type="button"
        aria-pressed={view === mode}
        onClick={() => onChange(mode)}
        className={cn(
          'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
          view === mode ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
        )}
      >
        {i18n._(label)}
      </button>
    ))}
  </div>
)

const NO_EVENTS: ActivityEvent[] = []

// ── Main Component ──────────────────────────────────────────────────────────

const SessionView = ({ profileId, sessionId }: { profileId: string; sessionId: string }) => {
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const activityRPC = useAtomValue(activityRPCAtom)

  // Null until answered.
  const [session, setSession] = useState<Awaited<ReturnType<typeof loadSession>> | null>(null)
  const { events, truncated } = session ?? { events: NO_EVENTS, truncated: false }
  const [timelineShown, setTimelineShown] = useState(EVENTS_PER_BATCH)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)
  const bar = useStickyBar()

  // Timeline at the session's address, Journey at its `/journey`. The route takes any one segment after the session
  // (routes.ts), and one that isn't `journey` draws the timeline.
  const pathname = usePathname()
  const view: SessionMode = pathname.endsWith('/journey') ? 'journey' : 'timeline'

  const chooseView = (mode: SessionMode) => {
    if (mode === 'timeline') trackFeature({ featureId: 'session.timeline', featureName: 'Session timeline' })
    else trackFeature({ featureId: 'session.journey', featureName: 'Session journey' })
    const url = new URL(window.location.href)
    const session = url.pathname.replace(/\/journey$/, '')
    url.pathname = mode === 'journey' ? `${session}/journey` : session
    window.history.replaceState(window.history.state, '', url)
  }

  // Every page of the session, up to the cap: Journey reads it oldest first, so a first page alone would start it at
  // its last thousand events.
  const fetchEvents = useCallback(async () => {
    if (!profileId || !sessionId) return
    setSession(null)
    setError(null)
    setTimelineShown(EVENTS_PER_BATCH)
    const seq = ++requestRef.current
    try {
      const session = await loadSession((pageToken, pageSize) =>
        activityRPC.getActivityFeed(
          { distinctId: profileId, sessionId, pageSize, pageToken, includeBots: true },
          { headers },
        ),
      )
      if (seq !== requestRef.current) return
      setSession(session)
    } catch (err) {
      if (seq !== requestRef.current) return
      console.error('Session feed failed:', err)
      setError(rpcErrorMessage(err, t`Failed to load session`))
    }
  }, [profileId, sessionId, headers, activityRPC])

  useEffect(() => {
    if (project && profileId && sessionId) fetchEvents()
  }, [project, profileId, sessionId, fetchEvents])

  // How long after the session's start each event was. The API sends the newest first.
  const sessionStart = tsToDate(datedOf(events).at(-1)?.occurTime)
  const elapsedTimes = useMemo(() => {
    if (!sessionStart) return events.map(() => '')
    return events.map(e => {
      const d = tsToDate(e.occurTime)
      if (!d) return ''
      const ms = d.getTime() - sessionStart.getTime()
      const total = Math.max(0, Math.floor(ms / 1000))
      const seconds = total % 60
      if (total < 60) return t`+${seconds}s`
      const minutes = Math.floor(total / 60)
      return t`+${minutes}m${seconds}s`
    })
  }, [events, sessionStart])

  const uniqueKinds = useMemo(() => {
    const kinds: string[] = []
    const seen = new Set<string>()
    for (const e of events) {
      if (!seen.has(e.kind)) {
        seen.add(e.kind)
        kinds.push(e.kind)
      }
    }
    return kinds
  }, [events])

  const rows = useMemo(() => storyOf(events), [events])
  const heldBack = events.length - timelineShown
  const cap = formatCount(SESSION_EVENT_CAP)
  // One that is cut may be missing the page view that makes it a visit.
  const assistant = truncated ? undefined : assistantOf(events)
  const journey = session ? <JourneyView rows={rows} assistant={assistant} /> : <JourneySkeleton />

  if (!project) return <NoProject title={t`Session`} icon={Timer} />

  return (
    <>
      {error ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Timer className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">{error}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchEvents()}>
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : !session || events.length > 0 ? (
        <>
          <SessionSummary
            sessionId={sessionId}
            distinctId={profileId}
            events={events}
            rows={rows}
            assistant={assistant}
            truncated={truncated}
            loading={!session}
          />

          <div className="mb-5 print:hidden">
            <ViewSwitch view={view} onChange={chooseView} />
          </div>

          {truncated && (
            <p className="mb-4 text-xs text-muted-foreground">
              {t`The start of this session isn't shown: only its last ${cap} events are.`}
            </p>
          )}

          {view === 'journey' ? (
            journey
          ) : (
            <>
              {/* Kind legend, sticky */}
              <div
                ref={bar.watch}
                className={cn(
                  'sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter py-3 border-b border-border/50 flex flex-wrap gap-1.5 print:static',
                  !bar.sticks && 'static',
                )}
              >
                {!session && <Skeleton className="my-0.5 h-3 w-48 bg-muted-foreground/15" />}
                {uniqueKinds.map(kind => (
                  <span
                    key={kind}
                    translate="no"
                    className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
                    {kind}
                  </span>
                ))}
              </div>

              {/* Session timeline */}
              {!session && <TimelineSkeleton rows={10} />}
              {events.slice(0, timelineShown).map((event, i) => {
                const d = tsToDate(event.occurTime)
                return (
                  <TimelineEventItem
                    key={event.eventId}
                    event={event}
                    timeLabel={d ? { primary: elapsedTimes[i], secondary: formatClock(d) } : null}
                    place="session"
                  />
                )
              })}
              {timelineShown < events.length && (
                <>
                  <div className="my-4 print:hidden">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => setTimelineShown(count => count + EVENTS_PER_BATCH)}
                    >
                      <Trans>Show more events</Trans>
                    </Button>
                  </div>
                  <p className="my-4 hidden text-xs text-muted-foreground print:block">
                    {plural(heldBack, { one: '# earlier event not shown', other: '# earlier events not shown' })}
                  </p>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
          <Timer className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">
            <Trans>No events found</Trans>
          </p>
          <p className="text-xs">
            <Trans>This session has no recorded events</Trans>
          </p>
        </div>
      )}
    </>
  )
}

// Keyed, so one session's events never show under another's id.
const SessionRoute = () => {
  const { profileId = '', sessionId = '' } = useRouteParams<{ profileId: string; sessionId: string }>()
  return <SessionView key={`${profileId}/${sessionId}`} profileId={profileId} sessionId={sessionId} />
}

export default SessionRoute
