import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Laptop, Monitor, Smartphone, Tv } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { CountryFlag } from '@/components/country-flag'
import { EventPeek } from '@/components/event-cards/peek'
import IdentityAvatar from '@/components/identity-avatar'
import {
  describeEvent,
  deviceTypeLabel,
  eventAvatarUrl,
  eventIdentity,
  formatCountryName,
  localClock,
  resolveDeviceType,
  type VisitorDeviceType,
} from '@/components/live-map/live-visitors'
import { Skeleton } from '@/components/ui/skeleton'
import { themeRevisionAtom } from '@/data/theme.atoms'
import { deviceModelOf } from '@/lib/auto-properties'
import { getSeriesColor } from '@/lib/event-colors'
import { i18n } from '@/lib/language'
import { formatLocality } from '@/lib/location'
import { structGet } from '@/lib/struct'
import { formatClock, tsToDate } from '@/lib/timestamp'

const EventLine = ({ kind, detail }: { kind: string; detail: string }) => {
  const color = getSeriesColor(kind).dot
  return (
    <span translate="no" className="flex min-w-0 items-center gap-1.5">
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <span className="shrink-0 font-medium">{kind}</span>
      {detail && <span className="truncate text-muted-foreground">{detail}</span>}
    </span>
  )
}

// A known model on a desktop reads as a laptop; without one there's nothing to say it isn't a tower.
const deviceIcon = (type: VisitorDeviceType, model: string | undefined) => {
  if (type === 'tv') return Tv
  if (type === 'mobile') return Smartphone
  return model ? Laptop : Monitor
}

// A pin outranks the map's pointer, which outranks this list's own hover.
const rowTone = (selected: boolean, highlighted: boolean) => {
  if (selected) return 'bg-primary/10 ring-1 ring-primary/30'
  if (highlighted) return 'bg-accent/70'
  return 'hover:bg-muted/50'
}

// Each line opens its event's cards from the icon at its end. A line has no row to open, so a card counts what it
// leaves out instead of offering it.
const Journey = ({ events }: { events: ActivityEvent[] }) => (
  <ol className="mt-1 space-y-1 border-l border-border/40 pl-3">
    {events.slice(0, 8).map((event, i) => {
      const { kind, detail } = describeEvent(event)
      const at = tsToDate(event.occurTime)
      // Keyed by the event alone: the visitor's next event lands at the top, and a key holding the line's place
      // remounted every line under it, closing the card being read.
      return (
        <li key={event.eventId || `${kind}-${i}`} className="group flex items-center justify-between gap-2 text-xs">
          <EventLine kind={kind} detail={detail} />
          {/* The icon is taller than a line of text: the negative margin keeps the lines as close as before. */}
          <span className="-my-0.5 flex shrink-0 items-center gap-1">
            {at && <span className="tabular-nums text-xs text-faint">{formatClock(at)}</span>}
            <EventPeek event={event} />
          </span>
        </li>
      )
    })}
  </ol>
)

type Props = {
  visitor: ActivityEvent
  journey: ActivityEvent[]
  // Time active, not last-seen: a live list's "last seen" reads "just now" all the way down.
  span?: string | null
  selected: boolean
  highlighted: boolean
  onSelect: (distinctId: string) => void
  onHover: (distinctId: string | null) => void
}

const VisitorRow = ({ visitor, journey, span, selected, highlighted, onSelect, onHover }: Props) => {
  const ref = useRef<HTMLLIElement>(null)
  // getSeriesColor reads the palette App swaps on a theme change, which no prop carries.
  useAtomValue(themeRevisionAtom)
  const lastSeen = tsToDate(visitor.occurTime)
  const auto = visitor.autoProperties
  const { kind, detail } = describeEvent(visitor)
  const country = structGet(auto, '$country')
  const deviceType = resolveDeviceType(auto)
  const deviceModel = deviceModelOf(auto)
  const DeviceIcon = deviceIcon(deviceType, deviceModel)
  const locality = formatLocality(structGet(auto, '$city'), structGet(auto, '$region'))
  const countryName = country ? formatCountryName(country) : null
  const localTime = localClock(structGet(auto, '$timezone'), lastSeen)
  const identity = eventIdentity(visitor)

  // Bring the hovered marker's row into view; `nearest` keeps a visible row exactly where it is.
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [highlighted])

  return (
    // The visitor's journey sits outside its button but is still the visitor: the map keeps it highlighted while the
    // pointer is anywhere on the two.
    <li
      ref={ref}
      onMouseEnter={() => onHover(visitor.distinctId)}
      onMouseLeave={() => onHover(null)}
      className={`rounded-lg transition-colors ${rowTone(selected, highlighted)}`}
    >
      <button
        type="button"
        onClick={() => onSelect(visitor.distinctId)}
        className="flex w-full gap-2.5 rounded-lg px-2 py-1.5 text-left"
      >
        <IdentityAvatar
          id={visitor.distinctId}
          src={eventAvatarUrl(visitor)}
          className="size-8 self-start rounded-full ring-1 ring-border/40"
        />
        <div className="min-w-0 flex-1">
          {/* The person leads: event kinds repeat down the list, so they don't tell rows apart. */}
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span
              translate="no"
              className={`truncate ${identity.isFallback ? 'font-mono text-muted-foreground' : 'text-foreground'}`}
            >
              {identity.label}
            </span>
            {span && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{span}</span>}
          </div>
          <div className="text-sm">
            <EventLine kind={kind} detail={detail} />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-faint">
            <span className="flex min-w-0 items-center gap-1.5">
              <CountryFlag code={country} size={12} />
              {/* Two ink tiers rather than one faded with alpha, which composites per theme. */}
              <span className="truncate">
                <span translate={locality ? 'no' : undefined} className="text-muted-foreground">
                  {locality || countryName || '–'}
                </span>
                {locality && countryName && ` · ${countryName}`}
              </span>
              <span
                className="flex shrink-0 items-center gap-1"
                title={deviceModel || i18n._(deviceTypeLabel[deviceType])}
              >
                <span className="text-muted-foreground/30">·</span>
                <DeviceIcon className="size-3 shrink-0" />
              </span>
            </span>
            {localTime && <span className="shrink-0 tabular-nums">{localTime}</span>}
          </div>
        </div>
      </button>

      {/* Outside the button, which can't hold the icon each line opens its cards from. Indented to the text column
          (the button's padding, the avatar and the gap), and 8px under it, as when it sat inside. */}
      {selected && journey.length > 0 && (
        <div className="pt-0.5 pr-2 pb-1.5 pl-12.5">
          <div className="text-xs font-medium text-faint uppercase tracking-wider">
            <Trans>Recent activity</Trans>
          </div>
          <Journey events={journey} />
        </div>
      )}
    </li>
  )
}

// As tall as a real row, line for line.
export const VisitorRowSkeletons = ({ rows }: { rows: number }) => (
  <div role="status" aria-label={t`Loading visitors`} className="space-y-0.5">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex h-17 gap-2.5 px-2 py-1.5">
        <Skeleton className="size-8 shrink-0 rounded-full bg-muted-foreground/15" />
        <div>
          <Skeleton className="mt-1 h-3 w-32 bg-muted-foreground/15" />
          <Skeleton className="mt-2 h-3 w-44 bg-muted-foreground/15" />
          <Skeleton className="mt-1.5 h-3 w-36 bg-muted-foreground/15" />
        </div>
      </div>
    ))}
  </div>
)

// Memoized, so a refresh, a keystroke or a pointer crossing the list redraws only the rows it changes.
export default memo(VisitorRow)
