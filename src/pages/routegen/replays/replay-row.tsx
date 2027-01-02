import type { JsonObject } from '@bufbuild/protobuf'
import { plural } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { Flag, Play } from 'lucide-react'
import { memo, type ReactNode, useMemo, useState } from 'react'
import type { RecordingSummary } from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import { LocationLabel } from '@/components/country-flag'
import { DomainFavicon } from '@/components/domain-favicon'
import HoverSwap from '@/components/hover-swap'
import { PlatformLabel } from '@/components/platform-label'
import ProjectLink from '@/components/project-link'
import { Skeleton } from '@/components/ui/skeleton'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { useNearScreen } from '@/hooks/use-near-screen'
import { formatRelative } from '@/hooks/use-relative-time'
import { botOf, deviceModelOf, platformOf, referrerDomain } from '@/lib/auto-properties'
import { formatDuration } from '@/lib/duration'
import { getSeriesColor } from '@/lib/event-colors'
import { formatLocal } from '@/lib/intl'
import { datedOf } from '@/lib/passive-events'
import { structGet } from '@/lib/struct'
import { formatDay } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { ProfileAvatar } from '../profiles/_avatar'
import { TextPlaceholder } from '../profiles/_header'
import { resolveIdentity } from '../profiles/_identity'
import { goalsOf, happenedIn, type Reached } from './[sessionId]/steps'
import { pathOf } from './path-of'
import {
  pendingAtom,
  personFamilyAtom,
  spanOf,
  visitEventsFamilyAtom,
  visitGoalsFamilyAtom,
  visitKey,
} from './visit.atoms'
import { VisitStrip } from './visit-strip'

// Every column has two lines as tall as these.
const FIRST_LINE = cn('flex h-5 min-w-0 items-center text-sm')
const SECOND_LINE = cn('mt-0.5 flex h-4 min-w-0 items-center text-xs text-muted-foreground')
// The strip's takes another line where what stood out finds no room.
const TALLIES = cn(SECOND_LINE, 'h-auto min-h-4 flex-wrap gap-x-3 gap-y-0.5 tabular-nums')

// Shares of the width and no column as wide as its text, so the rows line up without a table around them.
const ROW = cn(
  'relative -mx-2 grid items-center gap-x-6 gap-y-1 rounded-lg px-2 py-3',
  '@2xl:grid-cols-[minmax(0,1fr)_minmax(0,3fr)] @4xl:grid-cols-[minmax(0,1fr)_minmax(0,4fr)]',
)
const LEAD = cn('flex min-w-0 items-center gap-3 @max-2xl:pr-16')
const VISIT = cn('grid min-w-0 items-center gap-x-6 gap-y-2')
const VISIT_COLUMNS = cn(
  '@2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] @4xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)_minmax(0,1.75fr)]',
)
const VISIT_COLUMNS_AND_TIME = cn(
  '@2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_3.25rem]',
  '@4xl:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)_minmax(0,1.75fr)_3.25rem]',
)
const PLACE = cn('hidden min-w-0 @4xl:block')
// In a narrow window, in line with the name above it and the strip below.
const UNDER_NAME = cn('@max-2xl:pl-11')
const STRIP = cn('flex min-w-0 items-center gap-3')
const TIME = cn(
  'justify-self-end text-right text-xs text-muted-foreground @max-2xl:absolute @max-2xl:top-3.5 @max-2xl:right-2',
)

const NONE: Reached[] = []

const Time = ({ of, now }: { of: Date; now: number }) => (
  // Above the row's link, or its tooltip and its hover would be out of reach.
  <span className="relative z-1 tabular-nums">
    <HoverSwap
      primary={formatLocal(of, { hour: '2-digit', minute: '2-digit', hour12: false })}
      secondary={formatRelative(of, now)}
    />
  </span>
)

const Source = ({ auto }: { auto: JsonObject | undefined }) => {
  const domain = referrerDomain(auto)
  if (!domain)
    return <span className="truncate">{structGet(auto, '$utmSource') ?? structGet(auto, '$channel') ?? '–'}</span>
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <DomainFavicon domain={domain} size={14} />
      <span translate="no" className="truncate">
        {domain}
      </span>
    </span>
  )
}

const PersonPlaceholder = () => (
  <>
    <Skeleton className="size-8 shrink-0 bg-muted-foreground/15" />
    <div>
      <TextPlaceholder line="h-5" block="h-3 w-32" />
      <TextPlaceholder line="mt-0.5 h-4" block="h-3 w-24" />
    </div>
  </>
)

const PlacePlaceholder = () => (
  <>
    <TextPlaceholder line="h-5" block="h-3 w-24" />
    <TextPlaceholder line="mt-0.5 h-4" block="h-3 w-28" />
  </>
)

const Tally = ({ kind, children }: { kind: string; children: ReactNode }) => (
  <span className="flex items-center gap-1.5">
    <span className="size-1.5 rounded-full" style={{ backgroundColor: getSeriesColor(kind).dot }} />
    {children}
  </span>
)

const Person = ({ replay, near }: { replay: RecordingSummary; near: boolean }) => {
  const { distinctId, bot } = replay
  const found = useAtomValue(near ? personFamilyAtom(distinctId) : pendingAtom)
  if (!found) {
    return (
      <div className={LEAD}>
        <PersonPlaceholder />
      </div>
    )
  }
  const identity = resolveIdentity(found.data ?? { id: distinctId, externalId: '' })
  // As on their own page: not the same ID twice.
  const otherId = [identity.email, distinctId].find(id => id && id !== identity.name)
  return (
    <div className={LEAD}>
      <ProfileAvatar identity={identity} bot={bot} className="size-8 rounded-md" />
      <div className="min-w-0">
        <div className={FIRST_LINE}>
          <ProjectLink
            href={`/profiles/${encodeURIComponent(distinctId)}`}
            translate="no"
            className={cn(
              'relative z-1 truncate hover:text-link',
              identity.isFallback ? 'font-mono text-muted-foreground' : 'font-medium text-foreground',
            )}
          >
            {identity.name}
          </ProjectLink>
        </div>
        {otherId && (
          <div className={SECOND_LINE}>
            <span translate="no" className={cn('truncate', !identity.email && 'font-mono')}>
              {otherId}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

export const ReplayRow = memo(function ReplayRow({
  replay,
  watched,
  now,
  ofOne = false,
}: {
  replay: RecordingSummary
  // How far, in seconds.
  watched: number
  now: number
  // Among replays of one person, and under no day: it says when it was instead of who.
  ofOne?: boolean
}) {
  useAtomValue(themeRevisionAtom)
  const { near, watch } = useNearScreen(undefined, false)
  const { sessionId, firstPageUrl, pageCount, rageClickCount, deadClickCount } = replay
  const { start, end } = spanOf(replay)
  const key = visitKey(sessionId, { start, end })
  const found = useAtomValue(near ? visitEventsFamilyAtom(key) : pendingAtom)
  const reached = useAtomValue(near ? visitGoalsFamilyAtom(key) : pendingAtom)?.data ?? NONE
  // Where the strip is pointed at, in seconds. The link leads there.
  const [pointed, setPointed] = useState<number>()

  const events = found?.data
  const steps = useMemo(() => happenedIn(events ?? [], start, end, reached).steps, [events, start, end, reached])
  const goals = goalsOf(steps, reached)
  const stoodOut = [rageClickCount, deadClickCount, goals.length].filter(Boolean).length
  const auto = datedOf(events ?? [])[0]?.autoProperties
  const [city, country] = [structGet(auto, '$city'), structGet(auto, '$country')]
  const startedAt = new Date(start)

  return (
    <div ref={watch} className={cn(ROW, 'group/row transition-colors hover:bg-muted/40')}>
      {ofOne ? (
        <div className={LEAD}>
          <div>
            <div className={FIRST_LINE}>{formatDay(startedAt, 'short')}</div>
            <div className={SECOND_LINE}>
              <Time of={startedAt} now={now} />
            </div>
          </div>
        </div>
      ) : (
        <Person replay={replay} near={near} />
      )}
      <ProjectLink
        href={`/replays/${encodeURIComponent(sessionId)}${pointed ? `?t=${pointed}` : ''}`}
        className={cn(
          VISIT,
          ofOne ? VISIT_COLUMNS : VISIT_COLUMNS_AND_TIME,
          'after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-3 focus-visible:after:ring-ring/50',
        )}
      >
        <div className={PLACE}>
          {!found ? (
            <PlacePlaceholder />
          ) : (
            <>
              <div className={cn(FIRST_LINE, 'text-xs text-muted-foreground')}>
                {city || country ? (
                  <LocationLabel
                    city={city}
                    region={structGet(auto, '$region')}
                    country={country}
                    className="relative z-1"
                  />
                ) : (
                  '–'
                )}
              </div>
              <div className={SECOND_LINE}>
                <PlatformLabel
                  browser={structGet(auto, '$browser')}
                  browserVersion={structGet(auto, '$browserVersion')}
                  os={structGet(auto, '$os')}
                  osVersion={structGet(auto, '$osVersion')}
                  device={deviceModelOf(auto)}
                  platform={platformOf(auto)}
                  bot={botOf(auto)}
                  className="relative z-1"
                />
              </div>
            </>
          )}
        </div>

        <div className={cn('min-w-0', !ofOne && UNDER_NAME)}>
          <div className={FIRST_LINE}>
            <span translate="no" className="truncate">
              {pathOf(firstPageUrl) || sessionId.slice(0, 8)}
            </span>
          </div>
          <div className={cn(SECOND_LINE, '@max-2xl:hidden')}>
            {found ? <Source auto={auto} /> : <TextPlaceholder block="h-3 w-20" />}
          </div>
        </div>

        <div className={STRIP}>
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted-foreground/10 text-muted-foreground transition-colors group-hover/row:bg-primary group-hover/row:text-primary-foreground"
          >
            <Play className="size-3.5 translate-x-px fill-current" />
          </span>
          <div className="min-w-0 flex-1">
            <VisitStrip
              total={Math.max(1, end - start)}
              firstUrl={firstPageUrl}
              steps={steps}
              reached={reached}
              watched={1000 * watched}
              onPoint={setPointed}
            />
            <div className={TALLIES}>
              <span className="min-w-11 text-foreground">{formatDuration(end - start)}</span>
              {/* The first to go, since the strip has a stretch for each. */}
              <span className={cn(stoodOut > 0 && '@2xl:@max-5xl:hidden', stoodOut > 1 && '@max-7xl:hidden')}>
                {plural(pageCount, { one: '# page', other: '# pages' })}
              </span>
              {rageClickCount > 0 && (
                <Tally kind="rage_click">
                  {plural(rageClickCount, { one: '# rage click', other: '# rage clicks' })}
                </Tally>
              )}
              {deadClickCount > 0 && (
                <Tally kind="dead_click">
                  {plural(deadClickCount, { one: '# dead click', other: '# dead clicks' })}
                </Tally>
              )}
              {goals.length > 0 && (
                <span className="flex min-w-0 flex-1 basis-20 animate-in gap-3 text-foreground fade-in">
                  {goals.map(({ id, displayName }) => (
                    <span key={id} className="flex min-w-0 items-center gap-1">
                      <Flag className="size-3 shrink-0" />
                      <span translate="no" className="truncate">
                        {displayName}
                      </span>
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
        </div>

        {!ofOne && (
          <div className={TIME}>
            <Time of={startedAt} now={now} />
          </div>
        )}
      </ProjectLink>
    </div>
  )
})

export const ReplayRowSkeleton = () => (
  <div className={ROW}>
    <div className={LEAD}>
      <PersonPlaceholder />
    </div>
    <div className={cn(VISIT, VISIT_COLUMNS_AND_TIME)}>
      <div className={PLACE}>
        <PlacePlaceholder />
      </div>
      <div className={UNDER_NAME}>
        <TextPlaceholder line="h-5" block="h-3 w-36" />
        <TextPlaceholder line="mt-0.5 h-4 @max-2xl:hidden" block="h-3 w-20" />
      </div>
      <div className={STRIP}>
        <Skeleton className="size-8 shrink-0 rounded-full bg-muted-foreground/15" />
        <div className="min-w-0 flex-1">
          <div className="flex h-5 items-end pb-1">
            <Skeleton className="h-1 w-full bg-muted-foreground/15" />
          </div>
          <TextPlaceholder line="mt-0.5 h-4" block="h-3 w-12" />
        </div>
      </div>
      <div className={TIME}>
        <TextPlaceholder block="h-3 w-9" />
      </div>
    </div>
  </div>
)
