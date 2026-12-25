import { CircleCheck, CircleHelp, ExternalLink, Info, type LucideIcon, TriangleAlert } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { EmailAddressPlaceKind, TrackingCheckKind } from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import HoverSwap from '@/components/hover-swap'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelative } from '@/hooks/use-relative-time'
import { formatEvents } from '@/lib/billing'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import type { Finding, Mark, Place, StoppedEvent } from './findings'

const { OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD, STOPPED_EVENTS, BEFORE_PROJECT } = TrackingCheckKind
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

const UPGRADE_URL = 'https://docs.pug.sh/sdks/web/#upgrading'
const REDACT_URL = 'https://docs.pug.sh/sdks/web/#redacting-pii'
const EVENTS_API_URL = 'https://docs.pug.sh/api/events/'
const AUTO_TRACKING_URL = 'https://docs.pug.sh/sdks/web/#auto-tracking'

// The most places the server lists.
const MAX_PLACES = 20

const TITLES: Partial<Record<TrackingCheckKind, string>> = {
  [OLD_BROWSER_SDK]: 'Browser SDK version',
  [EMAIL_ADDRESSES]: 'Email addresses in events',
  [CLOCKS_AHEAD]: 'Event times',
  [STOPPED_EVENTS]: 'Events that stopped',
  [BEFORE_PROJECT]: 'Events from before this project',
}

const MARKS: Record<Mark, { icon: LucideIcon; color: string; word: string }> = {
  warn: { icon: TriangleAlert, color: 'text-caution', word: 'To fix' },
  look: { icon: Info, color: 'text-muted-foreground', word: 'To look at' },
  note: { icon: Info, color: 'text-muted-foreground', word: 'Note' },
  fine: { icon: CircleCheck, color: 'text-positive', word: 'Fine' },
  unsure: { icon: CircleHelp, color: 'text-muted-foreground', word: "Can't tell yet" },
  unknown: { icon: CircleHelp, color: 'text-muted-foreground', word: "Couldn't check" },
}

const Docs = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="inline-flex items-center gap-1 text-link underline-offset-4 hover:underline"
  >
    {children}
    <ExternalLink className="size-3" />
  </a>
)

const Code = ({ children }: { children: ReactNode }) => (
  <code translate="no" className="wrap-anywhere font-mono text-xs">
    {children}
  </code>
)

const howToKeepOut = <Docs href={REDACT_URL}>How to keep them out</Docs>

// What to do about addresses in each kind of place.
const ADVICE: [kind: EmailAddressPlaceKind, text: ReactNode][] = [
  [PROPERTY, 'Send an ID instead of an address in a property.'],
  [
    CLICK_TEXT,
    <>
      Add <Code>data-pug-no-capture</Code> to an element that shows one, and its clicks still count.
    </>,
  ],
  [
    URL,
    <>
      The browser SDK redacts a URL parameter named <Code>email</Code> since 0.1.0. Anything else in a URL needs a
      setting.
    </>,
  ],
]

const where = ({ kind, name }: Place) => {
  if (kind === CLICK_TEXT) return 'Clicked text'
  if (kind === URL) return 'Page URL'
  if (kind !== PROPERTY) return 'Another part of the event'
  return (
    <>
      <Code>{name}</Code> <span className="text-muted-foreground">property</span>
    </>
  )
}

const addresses = ({ external, own }: Place) => {
  const site = `${formatEvents(own)} at the site's own domain`
  if (external === 0) return site
  return own > 0 ? `${formatEvents(external)}, plus ${site}` : formatEvents(external)
}

const Places = ({ places, now }: { places: Place[]; now: number }) => {
  const dated = places.some(({ lastSeen }) => lastSeen)
  return (
    <>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-4 text-left font-medium">Where</th>
            <th className="py-2 pr-4 text-left font-medium">Addresses</th>
            {dated && <th className="whitespace-nowrap py-2 text-right font-medium">Last seen</th>}
          </tr>
        </thead>
        <tbody>
          {places.map((place, i) => (
            // By position: two properties can share a name, since an address in one reads [email].
            <tr key={i} className="border-b border-border/50 last:border-b-0">
              <td className="py-2 pr-4">{where(place)}</td>
              <td className="py-2 pr-4 tabular-nums">{addresses(place)}</td>
              {dated && (
                <td className="whitespace-nowrap py-2 text-right text-xs text-muted-foreground">
                  {place.lastSeen ? (
                    <HoverSwap
                      primary={formatRelative(place.lastSeen, now)}
                      secondary={formatDateTime(place.lastSeen)}
                    />
                  ) : (
                    '–'
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {places.length >= MAX_PLACES && (
        <p className="mt-2 text-xs text-muted-foreground">
          These are the first {MAX_PLACES} places. There may be more.
        </p>
      )}
    </>
  )
}

const list = new Intl.ListFormat('en')

const Stopped = ({ events, more, now }: { events: StoppedEvent[]; more: boolean; now: number }) => {
  const bySdk = events.filter(event => event.bySdk).map(({ name }) => name)
  return (
    <>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-4 text-left font-medium">Event</th>
            {/* On a narrow screen its words would take the room of the names, which then break anywhere. */}
            <th className="w-32 py-2 pr-4 text-left font-medium lg:w-auto">People in the 4 weeks before</th>
            <th className="whitespace-nowrap py-2 text-right font-medium">Last seen</th>
          </tr>
        </thead>
        <tbody>
          {events.map(({ name, people, lastSeen }) => (
            <tr key={name} className="border-b border-border/50 last:border-b-0">
              <td className="py-2 pr-4">
                <Code>{name}</Code>
              </td>
              <td className="py-2 pr-4 tabular-nums">{formatEvents(people)}</td>
              <td className="whitespace-nowrap py-2 text-right text-xs text-muted-foreground">
                {lastSeen && <HoverSwap primary={formatRelative(lastSeen, now)} secondary={formatDateTime(lastSeen)} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {more && (
        <p className="mt-2 text-xs text-muted-foreground">These are the {events.length} sent by the most people.</p>
      )}
      {bySdk.length > 0 && (
        <p className="mt-3">
          The browser SDK sends{' '}
          {list
            .formatToParts(bySdk)
            .map(({ type, value }) => (type === 'element' ? <Code key={value}>{value}</Code> : value))}{' '}
          by itself, unless its settings say otherwise. <Docs href={AUTO_TRACKING_URL}>Auto-tracking</Docs>
        </p>
      )}
      {/* 90 days is the server's limit. */}
      <p className="mt-3 text-muted-foreground">
        If you removed one on purpose, it leaves this list 90 days after it was last seen.
      </p>
    </>
  )
}

const Row = ({ kind, icon, children }: { kind: TrackingCheckKind; icon: ReactNode; children: ReactNode }) => (
  <li className="flex gap-3 border-b border-border/50 py-4">
    {icon}
    <div className="min-w-0 flex-1 text-sm">
      <h3>{TITLES[kind]}</h3>
      {children}
    </div>
  </li>
)

const Icon = ({ mark }: { mark: Mark }) => {
  const { icon: Glyph, color, word } = MARKS[mark]
  return (
    <>
      <Glyph className={cn('mt-0.5 size-4 shrink-0', color)} />
      <span className="sr-only">{word}</span>
    </>
  )
}

const List = ({ children }: { children: ReactNode }) => <ul className="mt-4 border-t border-border/50">{children}</ul>

type Props = { findings: Finding[]; now: number; checking: boolean; onTryAgain: () => void }

export const Checks = ({ findings, now, checking, onTryAgain }: Props) => (
  <List>
    {findings.map(({ kind, mark, text, lastSeen, fixedIn, places, stopped }) => (
      <Row key={kind} kind={kind} icon={<Icon mark={mark} />}>
        <p className="mt-1 text-muted-foreground">
          {text}
          {/* The full stop goes with both times, or it would stand apart from the shorter one. */}
          {lastSeen && (
            <>
              {' '}
              Last seen{' '}
              <HoverSwap primary={`${formatRelative(lastSeen, now)}.`} secondary={`${formatDateTime(lastSeen)}.`} />
            </>
          )}
          {kind === EMAIL_ADDRESSES && mark === 'look' && <> {howToKeepOut}</>}
          {mark === 'unknown' && (
            <>
              {' '}
              <Button
                variant="link"
                disabled={checking}
                focusableWhenDisabled
                className="h-auto border-0 p-0 font-normal aria-disabled:opacity-50 print:hidden"
                onClick={onTryAgain}
              >
                Try again
              </Button>
            </>
          )}
        </p>
        {fixedIn && (
          <p className="mt-2">
            Update the SDK on your site to {fixedIn} or later. Read the <Docs href={UPGRADE_URL}>upgrade notes</Docs>{' '}
            first: newer versions change what's stored about visitors.
          </p>
        )}
        {stopped && <Stopped {...stopped} now={now} />}
        {places && <Places places={places} now={now} />}
        {places && mark === 'warn' && (
          <p className="mt-3">
            {ADVICE.filter(([place]) => places.some(p => p.kind === place && p.external > 0)).map(([place, advice]) => (
              <Fragment key={place}>{advice} </Fragment>
            ))}
            {howToKeepOut}
          </p>
        )}
        {kind === CLOCKS_AHEAD && (mark === 'warn' || mark === 'look') && (
          <p className="mt-2">
            If a server sends them, its clock must be right and its times in UTC or with an offset.{' '}
            <Docs href={EVENTS_API_URL}>Events API</Docs>
          </p>
        )}
      </Row>
    ))}
  </List>
)

// What each check says when it finds nothing, for a version and a date like the real ones, and how wide its grey bar is.
// Hidden under the bar, the words hold their room, so a row that turns out fine doesn't move, wherever they wrap.
const WAITING: [kind: TrackingCheckKind, text: string, width: string][] = [
  [OLD_BROWSER_SDK, 'No events from versions before 0.0.4.', 'w-3/5'],
  [EMAIL_ADDRESSES, 'Found none in page URLs, and no property or clicked text that is an address.', 'w-3/4'],
  [CLOCKS_AHEAD, 'No events were dated 5 minutes or more after they arrived.', 'w-1/2'],
  [STOPPED_EVENTS, 'No event that enough people send stopped while people kept visiting.', 'w-3/5'],
  [BEFORE_PROJECT, 'None. This project was created on Sep 2, 2026.', 'w-2/3'],
]

export const WaitingChecks = () => (
  <List>
    {WAITING.map(([kind, text, width]) => (
      <Row
        key={kind}
        kind={kind}
        icon={<Skeleton className="mt-0.5 size-4 shrink-0 rounded-full bg-muted-foreground/15" />}
      >
        <div className="relative mt-1">
          <span className="invisible">{text}</span>
          <Skeleton className={cn('absolute inset-y-0.5 left-0 bg-muted-foreground/15', width)} />
        </div>
      </Row>
    ))}
  </List>
)
