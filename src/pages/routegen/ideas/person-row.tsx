import { plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { ChevronRight } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Arrival, Journey } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import type { ProfileActivitySummary } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import ProjectLink from '@/components/project-link'
import { Skeleton } from '@/components/ui/skeleton'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { getSeriesColor } from '@/lib/event-colors'
import { formatLocationPrimary } from '@/lib/location'
import { tsToDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { sameEvent } from '../goals/same-event'
import { HeaderAvatar } from '../profiles/_header'
import { type ProfileIdentity, resolveIdentity } from '../profiles/_identity'
import { EventName, Own } from './thing-name'

// A goal, or an idea that somebody has given a name.
export interface NamedEvent {
  displayName: string
  event?: EventFilter
}

const MINUTE_MS = 60 * 1000

// The ground under the pointer is wider than the line between two of them.
const ROW = cn(
  'relative -mx-3 flex items-start gap-4 px-3 py-4 not-first:before:absolute not-first:before:inset-x-3 not-first:before:top-0 not-first:before:border-t not-first:before:border-border/50',
)

const Who = ({
  identity: { name, email, isFallback },
  activity,
}: {
  identity: ProfileIdentity
  activity?: ProfileActivitySummary
}) => {
  if (!isFallback) return <Own>{name}</Own>
  if (email) return <Own>{email}</Own>
  const city = formatLocationPrimary(activity?.city, activity?.country)
  if (city) {
    const place = <Own>{city}</Own>
    return <Trans>A visitor from {place}</Trans>
  }
  return (
    <span translate="no" className="font-mono text-sm">
      {name}
    </span>
  )
}

const howSoon = (ms: number) => {
  const minutes = Math.floor(ms / MINUTE_MS)
  if (minutes < 1) return t`got there within a minute`
  if (minutes < 60) return plural(minutes, { one: 'got there after # minute', other: 'got there after # minutes' })
  return plural(Math.round(minutes / 60), { one: 'got there after # hour', other: 'got there after # hours' })
}

// How often they came back, or how soon they did what somebody wants more of.
const besideName = ({ returnDayCount, startTime, outcomeTime }: Journey) => {
  if (returnDayCount > 0) return plural(returnDayCount, { one: 'came back on # day', other: 'came back on # days' })
  const [came, did] = [tsToDate(startTime), tsToDate(outcomeTime)]
  return came && did ? howSoon(did.getTime() - came.getTime()) : undefined
}

// By what says the most. A site stands behind most sources, and a channel behind all of them.
const HowTheyCame = ({ arrival: { channel, referrerDomain, utmSource, utmCampaign } }: { arrival: Arrival }) => {
  const name = <Own>{utmCampaign || utmSource || referrerDomain || channel}</Own>
  if (utmCampaign) return <Trans>Came through the campaign “{name}”</Trans>
  return utmSource || referrerDomain ? <Trans>Came from {name}</Trans> : <Trans>Came through {name}</Trans>
}

// The server has a channel for those too who came from nowhere it knows.
const saysHow = ({ channel, referrerDomain, utmSource, utmCampaign }: Arrival) =>
  !!(utmCampaign || utmSource || referrerDomain) || !(!channel || channel === 'Direct' || channel === 'Unassigned')

const Thing = ({ kind, children }: { kind: string; children: ReactNode }) => (
  <li className="flex min-w-0 items-start gap-1.5">
    <span
      className="mt-1.5 size-2 shrink-0 rounded-full"
      style={{ backgroundColor: getSeriesColor(kind).dot }}
      aria-hidden
    />
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </li>
)

/** Somebody who got there, with how they came and what they did before. It leads to that visit. */
export const PersonRow = ({
  journey,
  named,
  takesFocus = false,
}: {
  journey: Journey
  // What somebody has given a name, which those things have here too.
  named: NamedEvent[]
  // Whether it was asked for with a button that can be gone now.
  takesFocus?: boolean
}) => {
  useAtomValue(themeRevisionAtom)
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (takesFocus) link.current?.focus()
  }, [takesFocus])

  const { profile, sessionId, arrival, steps } = journey
  if (!profile) return null

  const identity = resolveIdentity(profile)
  const person = `/profiles/${encodeURIComponent(profile.id)}`
  const beside = besideName(journey)
  const came = arrival && saysHow(arrival) ? arrival : undefined

  return (
    <li className={cn(ROW, 'group/row rounded-lg transition-colors hover:bg-muted/40')}>
      <HeaderAvatar identity={identity} className="size-12 rounded-full" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <ProjectLink
            ref={link}
            // That first visit, step by step. A server that sends the page views knows no visits.
            href={sessionId ? `${person}/sessions/${encodeURIComponent(sessionId)}/journey` : person}
            className="min-w-0 text-base wrap-anywhere after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            <Who identity={identity} activity={profile.activity} />
          </ProjectLink>
          {beside && <span className="text-sm text-muted-foreground">{beside}</span>}
        </p>
        {(came || steps.length > 0) && (
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {came && (
              <Thing kind={came.landing?.kind || 'page_view'}>
                <HowTheyCame arrival={came} />
              </Thing>
            )}
            {steps.map(({ event, count }, index) => {
              if (!event) return null
              const goal = named.find(each => each.displayName && sameEvent(each.event, event))
              const name = <EventName event={event} goal={goal} />
              return (
                <Thing key={index} kind={event.kind}>
                  {count > 1 ? (
                    <Trans>
                      {name}, <Plural value={count} one="# time" other="# times" />
                    </Trans>
                  ) : (
                    name
                  )}
                </Thing>
              )
            })}
          </ul>
        )}
      </div>
      <ChevronRight
        aria-hidden
        className="mt-4 size-4 shrink-0 text-muted-foreground transition-colors group-hover/row:text-foreground"
      />
    </li>
  )
}

/** Holds the room of somebody who isn't known yet. */
export const PersonPlaceholder = () => (
  <div className={ROW}>
    <Skeleton className="size-12 shrink-0 rounded-full bg-muted-foreground/15" />
    <div className="min-w-0 flex-1">
      <div className="flex h-6 items-center">
        <Skeleton className="h-3.5 w-52 max-w-full bg-muted-foreground/15" />
      </div>
      <div className="mt-1 flex h-5 items-center">
        <Skeleton className="h-3 w-80 max-w-full bg-muted-foreground/15" />
      </div>
    </div>
  </div>
)
