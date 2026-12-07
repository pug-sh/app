import { useAtomValue } from 'jotai'
import { Calendar, Clock, Timer } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearch } from 'wouter/use-browser-location'
import { trackFeature } from '@/analytics/pug'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { activityRPCAtom } from '@/api/rpc'
import { BrandIcon } from '@/components/brand-icon'
import { LocationLabel } from '@/components/country-flag'
import { DetailTooltip, tooltipPanelContent } from '@/components/detail-tooltip'
import LoadingSpinner from '@/components/loading-spinner'
import NoProject from '@/components/no-project'
import { PlatformTooltip, unknownBrowserGlyph } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import TimelineEventItem from '@/components/timeline-event-item'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { activeProjectAtom, projectHeaderAtom } from '@/data/workspace.atoms'
import { botOf, deviceModelOf, platformOf } from '@/lib/auto-properties'
import {
  browserForPlatform,
  formatBrowserLabel,
  formatOsLabel,
  resolveBrowserIcon,
  resolveDeviceIcon,
  resolveOsIcon,
} from '@/lib/brand-icons'
import { getSeriesColor } from '@/lib/event-colors'
import { useRouteParams } from '@/lib/route-params'
import { structGet } from '@/lib/struct'
import { formatClock, formatDateTime, tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { CopyForAI } from './copy-for-ai'
import { JourneyView } from './journey'
import { loadSession, SESSION_EVENT_CAP } from './load'
import { SavedOn, SavePdfButton } from './save-pdf'
import { type Row, storyOf } from './story'
import { formatDuration } from './time'

// ── Session Summary ─────────────────────────────────────────────────────────
// Events are sorted newest-first from the API

const SessionSummary = ({
  sessionId,
  distinctId,
  events,
  rows,
  truncated,
}: {
  sessionId: string
  distinctId: string
  events: ActivityEvent[]
  rows: Row[]
  truncated: boolean
}) => {
  const startTime = events.length > 0 ? tsToDate(events[events.length - 1].occurTime) : null
  const endTime = events.length > 0 ? tsToDate(events[0].occurTime) : null
  const duration = startTime && endTime ? endTime.getTime() - startTime.getTime() : 0
  const uniqueKinds = new Set(events.map(e => e.kind)).size

  const firstAuto = events.length > 0 ? events[events.length - 1].autoProperties : undefined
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

  const entryEvent = events.length > 0 ? events[events.length - 1].kind : null
  const exitEvent = events.length > 0 ? events[0].kind : null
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
            <p className="text-sm font-medium">Session</p>
            <Badge variant="secondary" className="font-mono text-xs">
              {sessionId.slice(0, 16)}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <ProjectLink
              href={`/profiles/${encodeURIComponent(distinctId)}/events`}
              className="text-xs text-link font-mono hover:underline underline-offset-4"
            >
              {distinctId}
            </ProjectLink>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 print:hidden">
          <SavePdfButton />
          <CopyForAI sessionId={sessionId} profileId={distinctId} events={events} rows={rows} truncated={truncated} />
        </div>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2 border-t">
        <div>
          <p className="text-xs text-muted-foreground mb-0.5">Duration</p>
          <p className="text-sm font-medium tabular-nums">{duration > 0 ? formatDuration(duration) : '–'}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-0.5">Events</p>
          <p className="text-sm font-medium tabular-nums">{events.length}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-0.5">Entry</p>
          <p className="text-sm font-medium truncate">{entryEvent ?? '–'}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground mb-0.5">Exit</p>
          <p className="text-sm font-medium truncate">{exitEvent ?? '–'}</p>
        </div>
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
        {(browser || os || device) && (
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
            {[formatBrowserLabel(browser, browserVersion), formatOsLabel(os, osVersion), device]
              .filter(Boolean)
              .join(' / ')}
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
        <span className="flex items-center gap-1">
          <Clock className="w-3 h-3" />
          {uniqueKinds} event types
        </span>
      </div>
    </div>
  )
}

// ── View Switch ─────────────────────────────────────────────────────────────

type SessionMode = 'journey' | 'timeline'

// The timeline draws a long session this many events at a time, newest first: as many as the page drew before it read
// a whole session, so a slow machine is never asked to lay out all 5,000 at once.
const EVENTS_PER_BATCH = 1000

const MODES: [SessionMode, string][] = [
  ['timeline', 'Timeline'],
  ['journey', 'Journey'],
]

const ViewSwitch = ({ view, onChange }: { view: SessionMode; onChange: (view: SessionMode) => void }) => (
  <div role="group" aria-label="Session view" className="inline-flex rounded-lg border border-border p-0.5">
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
        {label}
      </button>
    ))}
  </div>
)

// ── Main Component ──────────────────────────────────────────────────────────

const SessionView = () => {
  const { profileId, sessionId } = useRouteParams<{ profileId: string; sessionId: string }>()
  const project = useAtomValue(activeProjectAtom)
  const headers = useAtomValue(projectHeaderAtom)
  const activityRPC = useAtomValue(activityRPCAtom)

  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [truncated, setTruncated] = useState(false)
  const [timelineShown, setTimelineShown] = useState(EVENTS_PER_BATCH)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestRef = useRef(0)

  // Timeline at the session's address, Journey at its `/journey`. The route takes any one segment after the session
  // (routes.ts), and one that isn't `journey` draws the timeline.
  const pathname = usePathname()
  const search = useSearch()
  const view: SessionMode = pathname.endsWith('/journey') ? 'journey' : 'timeline'

  const showView = useCallback((mode: SessionMode) => {
    const url = new URL(window.location.href)
    const session = url.pathname.replace(/\/journey$/, '')
    url.pathname = mode === 'journey' ? `${session}/journey` : session
    url.searchParams.delete('view')
    window.history.replaceState(window.history.state, '', url)
  }, [])

  const chooseView = (mode: SessionMode) => {
    if (mode === 'timeline') trackFeature({ featureId: 'session.timeline', featureName: 'Session timeline' })
    else trackFeature({ featureId: 'session.journey', featureName: 'Session journey' })
    showView(mode)
  }

  // Journey was Steps, at `?view=steps`, and links to it are out there.
  const oldJourneyLink = new URLSearchParams(search).get('view') === 'steps'
  useEffect(() => {
    if (oldJourneyLink) showView('journey')
  }, [oldJourneyLink, showView])

  // Every page of the session, up to the cap: Journey reads it oldest first, so a first page alone would start it at
  // its last thousand events.
  const fetchEvents = useCallback(async () => {
    if (!profileId || !sessionId) return
    setLoading(true)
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
      setEvents(session.events)
      setTruncated(session.truncated)
    } catch (err) {
      if (seq !== requestRef.current) return
      console.error('Session feed failed:', err)
      setError('Failed to load session')
    } finally {
      if (seq === requestRef.current) setLoading(false)
    }
  }, [profileId, sessionId, headers, activityRPC])

  useEffect(() => {
    if (project && profileId && sessionId) fetchEvents()
  }, [project, profileId, sessionId, fetchEvents])

  // Compute elapsed time from session start for each event.
  // Events are sorted newest-first from the API, so the last element is the oldest (session start).
  const sessionStart = events.length > 0 ? tsToDate(events[events.length - 1].occurTime) : null
  const elapsedTimes = useMemo(() => {
    if (!sessionStart) return events.map(() => '')
    return events.map(e => {
      const d = tsToDate(e.occurTime)
      if (!d) return ''
      const ms = d.getTime() - sessionStart.getTime()
      if (ms < 1000) return '+0s'
      const s = Math.floor(ms / 1000)
      if (s < 60) return `+${s}s`
      const m = Math.floor(s / 60)
      return `+${m}m${s % 60}s`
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

  if (!project) return <NoProject title="Session" icon={Timer} />

  return (
    <>
      {loading ? (
        <LoadingSpinner />
      ) : error ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Timer className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">{error}</p>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchEvents()}>
            Retry
          </Button>
        </div>
      ) : events.length > 0 ? (
        <>
          <SessionSummary
            sessionId={sessionId ?? ''}
            distinctId={profileId ?? ''}
            events={events}
            rows={rows}
            truncated={truncated}
          />

          <div className="mb-5 print:hidden">
            <ViewSwitch view={view} onChange={chooseView} />
          </div>

          {truncated && (
            <p className="mb-4 text-xs text-muted-foreground">
              The start of this session isn't shown: only its last {SESSION_EVENT_CAP.toLocaleString('en-US')} events
              are.
            </p>
          )}

          {view === 'journey' ? (
            <JourneyView rows={rows} />
          ) : (
            <>
              {/* Kind legend, sticky */}
              <div className="sticky top-0 z-10 bg-background -mx-page-gutter px-page-gutter py-3 border-b border-border/50 flex flex-wrap gap-1.5 print:static">
                {uniqueKinds.map(kind => (
                  <span key={kind} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
                    {kind}
                  </span>
                ))}
              </div>

              {/* Session timeline */}
              {events.slice(0, timelineShown).map((event, i) => {
                const d = tsToDate(event.occurTime)
                return (
                  <TimelineEventItem
                    key={event.eventId}
                    event={event}
                    timeLabel={d ? { primary: elapsedTimes[i], secondary: formatClock(d) } : null}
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
                      Show more events
                    </Button>
                  </div>
                  <p className="my-4 hidden text-xs text-muted-foreground print:block">
                    {heldBack === 1 ? '1 earlier event not shown' : `${heldBack} earlier events not shown`}
                  </p>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
          <Timer className="w-10 h-10 mb-4 opacity-15" />
          <p className="text-sm font-medium mb-1">No events found</p>
          <p className="text-xs">This session has no recorded events</p>
        </div>
      )}
    </>
  )
}

export default SessionView
