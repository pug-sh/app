import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { CircleCheck, CircleHelp, ExternalLink, Info, type LucideIcon, TriangleAlert } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { EmailAddressPlaceKind, TrackingCheckKind } from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import { breakable } from '@/components/breakable'
import HoverSwap from '@/components/hover-swap'
import { LastRelease } from '@/components/last-release'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatRelative } from '@/hooks/use-relative-time'
import { formatEvents } from '@/lib/billing'
import { listParts, sentenceGap } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import {
  FINE,
  type Finding,
  type Mark,
  type OtherName,
  type OtherNames,
  type Place,
  type RepeatingSite,
  type Repeats,
  type StoppedEvent,
} from './findings'

const {
  OLD_BROWSER_SDK,
  REPEATED_PAGE_VIEWS,
  EMAIL_ADDRESSES,
  CLOCKS_AHEAD,
  NONSTANDARD_NAMES,
  STOPPED_EVENTS,
  BEFORE_PROJECT,
} = TrackingCheckKind
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

const UPGRADE_URL = 'https://docs.pug.sh/sdks/web/#upgrading'
const REDACT_URL = 'https://docs.pug.sh/sdks/web/#redacting-pii'
const EVENTS_API_URL = 'https://docs.pug.sh/api/events/'
const AUTO_TRACKING_URL = 'https://docs.pug.sh/sdks/web/#auto-tracking'
const NAMES_URL = 'https://docs.pug.sh/reference/well-known-events/'

// Names in code, kept out of the sentences that hold them, or a translation could change them.
const NO_CAPTURE = 'data-pug-no-capture'
const EMAIL_PARAMETER = 'email'
const PAGE_VIEW = 'page_view'
const SCREEN_VIEW = 'screen_view'

const HOST_BREAKS = /(?<=\.)/

// The most places the server lists.
const MAX_PLACES = 20

const TITLES: Partial<Record<TrackingCheckKind, MessageDescriptor>> = {
  [OLD_BROWSER_SDK]: msg`Browser SDK version`,
  [REPEATED_PAGE_VIEWS]: msg`Repeated page views`,
  [EMAIL_ADDRESSES]: msg`Email addresses in events`,
  [CLOCKS_AHEAD]: msg`Event times`,
  [NONSTANDARD_NAMES]: msg`Event and property names`,
  [STOPPED_EVENTS]: msg`Events that stopped`,
  [BEFORE_PROJECT]: msg`Events from before this project`,
}

const MARKS: Record<Mark, { icon: LucideIcon; color: string; word: MessageDescriptor }> = {
  warn: { icon: TriangleAlert, color: 'text-caution', word: msg`To fix` },
  look: { icon: Info, color: 'text-muted-foreground', word: msg`To look at` },
  note: {
    icon: Info,
    color: 'text-muted-foreground',
    word: msg({ message: 'Note', context: 'a finding that needs nothing done' }),
  },
  fine: { icon: CircleCheck, color: 'text-positive', word: msg`Fine` },
  unsure: { icon: CircleHelp, color: 'text-muted-foreground', word: msg`Can't tell yet` },
  unknown: { icon: CircleHelp, color: 'text-muted-foreground', word: msg`Couldn't check` },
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

const Host = ({ children }: { children: ReactNode }) => (
  <span translate="no" className="wrap-anywhere">
    {children}
  </span>
)

// Names as the language lists them, each in an element of its own.
const inList = (names: string[], draw: (name: string) => ReactNode) => (
  <>
    {listParts(names).map(({ type, value }) =>
      type === 'element' ? <Fragment key={value}>{draw(value)}</Fragment> : value,
    )}
  </>
)

// Which page views were repeats, before the row's text says what that does. It names a single site, and the table names
// several.
const Repeated = ({ sites }: Repeats) => {
  const count = sites.length
  if (count > 1) {
    return plural(count, {
      other: 'Many page views on # sites are repeats: the same page again within 10 seconds, in the same visit.',
    })
  }
  const [{ host, days, tenths }] = sites
  return (
    <Plural
      value={days}
      other={
        <Trans>
          In the last # days, about {tenths} in 10 page views on <Host>{host}</Host> were repeats: the same page again
          within 10 seconds, in the same visit.
        </Trans>
      }
    />
  )
}

const RepeatingSites = ({ sites, more }: Repeats) => (
  <>
    <table className="mt-2 w-full">
      <thead>
        <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
          <th className="py-2 pr-4 text-left font-medium">
            <Trans>Site</Trans>
          </th>
          <th className="whitespace-nowrap py-2 pr-4 text-left font-medium">
            <Trans>Repeats</Trans>
          </th>
          {/* On a phone it leaves the room to the sites, but never takes less than a version needs. */}
          <th className="min-w-16 break-keep py-2 text-right font-medium max-sm:w-px sm:whitespace-nowrap">
            <Trans>Browser SDK</Trans>
          </th>
        </tr>
      </thead>
      <tbody>
        {sites.map(({ host, tenths, version }) => (
          <tr key={host} className="border-b border-border/50 align-baseline last:border-b-0">
            <td translate="no" className="py-2 pr-4 wrap-anywhere">
              {breakable(host, HOST_BREAKS)}
            </td>
            <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{t`${tenths} in 10`}</td>
            <td className="py-2 text-right tabular-nums wrap-anywhere">{version || '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
    {more && (
      <p className="mt-2 text-xs text-muted-foreground">
        <Trans>There may be more.</Trans>
      </p>
    )}
  </>
)

// What to do about them, by what sent the most of each site's: an old browser SDK, a newer one, or something else.
const RepeatsAdvice = ({ sites, fixedIn }: Repeats) => {
  const [{ version }] = sites
  const single = sites.length === 1
  const old = sites.filter(site => site.old)
  const newer = sites.filter(site => !site.old && site.version)
  const others = sites.filter(site => !site.old && !site.version)
  const hosts = (some: RepeatingSite[]) =>
    inList(
      some.map(({ host }) => host),
      host => <Host>{host}</Host>,
    )
  const oldSites = hosts(old)
  const newerSites = hosts(newer)
  const otherSites = hosts(others)

  const update = () => {
    if (single) {
      return (
        <Trans>
          The browser SDK on this site, {version}, can count one page several times. Update it to {fixedIn} or later.
        </Trans>
      )
    }
    if (old.length === sites.length) {
      return (
        <Trans>
          The browser SDK before {fixedIn} can count one page several times. Update it to {fixedIn} or later on these
          sites.
        </Trans>
      )
    }
    return (
      <Trans>
        The browser SDK before {fixedIn} can count one page several times. On {oldSites}, update it to {fixedIn} or
        later.
      </Trans>
    )
  }

  const lookElsewhere = () => {
    if (single) {
      return <Trans>The browser SDK on this site counts each page once by itself, so look for another cause.</Trans>
    }
    return <Trans>The browser SDK on {newerSites} counts each page once by itself, so look for another cause.</Trans>
  }

  return (
    <>
      {old.length > 0 && (
        <p className="mt-2">
          {update()}
          {sentenceGap()}
          <Trans>
            Read the <Docs href={UPGRADE_URL}>upgrade notes</Docs> first.
          </Trans>
        </p>
      )}
      {newer.length > 0 && (
        <p className="mt-2">
          {lookElsewhere()}
          {sentenceGap()}
          <Trans>
            Your own code may send <Code>{PAGE_VIEW}</Code> too, as in many Next.js apps: take that out. Or the tracking
            code is on the page twice: then every click comes twice as well.
          </Trans>
        </p>
      )}
      {others.length > 0 && (
        <p className="mt-2">
          <Trans>
            Most of the repeats on {otherSites} come from something other than the browser SDK, so look in your own code
            for what sends <Code>{PAGE_VIEW}</Code>.
          </Trans>
        </p>
      )}
    </>
  )
}

const howToKeepOut = (
  <Docs href={REDACT_URL}>
    <Trans>How to keep them out</Trans>
  </Docs>
)

// What to do about addresses in each kind of place.
const ADVICE: [kind: EmailAddressPlaceKind, text: ReactNode][] = [
  [PROPERTY, <Trans>Send an ID instead of an address in a property.</Trans>],
  [
    CLICK_TEXT,
    <Trans>
      Add <Code>{NO_CAPTURE}</Code> to an element that shows one, and its clicks still count.
    </Trans>,
  ],
  [
    URL,
    <Trans>
      The browser SDK redacts a URL parameter named <Code>{EMAIL_PARAMETER}</Code> since 0.1.0. Anything else in a URL
      needs a setting.
    </Trans>,
  ],
]

const where = ({ kind, name }: Place) => {
  if (kind === CLICK_TEXT) return t`Clicked text`
  if (kind === URL) return t`Page URL`
  if (kind !== PROPERTY) return t`Another part of the event`
  return (
    <Trans>
      <Code>{name}</Code> <span className="text-muted-foreground">property</span>
    </Trans>
  )
}

const addresses = ({ external, own }: Place) => {
  const outside = formatEvents(external)
  const atSite = formatEvents(own)
  if (external === 0) return t`${atSite} at the site's own domain`
  return own > 0 ? t`${outside}, plus ${atSite} at the site's own domain` : outside
}

const Places = ({ places, now }: { places: Place[]; now: number }) => {
  const dated = places.some(({ lastSeen }) => lastSeen)
  return (
    <>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-4 text-left font-medium">
              <Trans>Where</Trans>
            </th>
            <th className="py-2 pr-4 text-left font-medium">
              <Trans>Addresses</Trans>
            </th>
            {dated && (
              <th className="whitespace-nowrap py-2 text-right font-medium">
                <Trans context="an event or an address">Last seen</Trans>
              </th>
            )}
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
          {plural(MAX_PLACES, { other: 'These are the first # places. There may be more.' })}
        </p>
      )}
    </>
  )
}

const Stopped = ({ events, more, now }: { events: StoppedEvent[]; more: boolean; now: number }) => {
  const bySdk = events.filter(event => event.bySdk).map(({ name }) => name)
  const names = inList(bySdk, name => <Code>{name}</Code>)
  return (
    <>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-4 text-left font-medium">
              <Trans>Event</Trans>
            </th>
            {/* On a narrow screen its words would take the room of the names, which then break anywhere. */}
            <th className="w-32 py-2 pr-4 text-left font-medium lg:w-auto">
              <Trans>People in the 4 weeks before</Trans>
            </th>
            <th className="whitespace-nowrap py-2 text-right font-medium">
              <Trans context="an event or an address">Last seen</Trans>
            </th>
          </tr>
        </thead>
        <tbody>
          {events.map(({ name, people, lastSeen, lastRelease }) => (
            <tr key={name} className="border-b border-border/50 align-baseline last:border-b-0">
              <td className="py-2 pr-4">
                <Code>{name}</Code>
                {lastRelease && (
                  <p className="mt-0.5 text-xs text-muted-foreground wrap-anywhere">
                    <LastRelease release={lastRelease} />
                  </p>
                )}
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
        <p className="mt-2 text-xs text-muted-foreground">
          {plural(events.length, {
            one: 'This is the one sent by the most people.',
            other: 'These are the # sent by the most people.',
          })}
        </p>
      )}
      {bySdk.length > 0 && (
        <p className="mt-3">
          <Trans>The browser SDK sends {names} by itself, unless its settings say otherwise.</Trans>
          {sentenceGap()}
          <Docs href={AUTO_TRACKING_URL}>
            <Trans>Auto-tracking</Trans>
          </Docs>
        </p>
      )}
      {/* 90 days is the server's limit. */}
      <p className="mt-3 text-muted-foreground">
        <Trans>If you removed one on purpose, it leaves this list 90 days after it was last seen.</Trans>
      </p>
    </>
  )
}

// What to do about the names of each group, which stands above them.
const NAME_ADVICE: [group: 'instead' | 'drop' | 'look', text: ReactNode][] = [
  ['instead', <Trans>Send Pug's name instead.</Trans>],
  [
    'drop',
    <Trans>
      Pug's name comes as often from the same visitors, so this is probably the same action twice. If it is, stop
      sending the other one.
    </Trans>,
  ],
  [
    'look',
    <Trans>
      Look first, since Pug's name comes too. If your site and your server both send the same action, such as an order,
      stop sending one of the two, because a single name would count it twice. If only old versions of your app still
      send the other name, there's nothing left to do.
    </Trans>,
  ],
]

const NameRow = ({ name, own, on, lastSeen, now }: OtherName & { now: number }) => (
  <tr className="border-b border-border/50 align-baseline last:border-b-0">
    <td className="py-2 pr-4">
      {on ? (
        <Trans>
          <Code>{name}</Code>{' '}
          <span className="text-muted-foreground">
            on <Code>{on}</Code>
          </span>
        </Trans>
      ) : (
        <Code>{name}</Code>
      )}
    </td>
    <td className="py-2 pr-4">
      <Code>{own}</Code>
    </td>
    <td className="whitespace-nowrap py-2 text-right text-xs text-muted-foreground">
      {lastSeen && <HoverSwap primary={formatRelative(lastSeen, now)} secondary={formatDateTime(lastSeen)} />}
    </td>
  </tr>
)

const Names = ({ names, now }: { names: OtherNames; now: number }) => {
  const groups = NAME_ADVICE.filter(([group]) => names[group].length > 0)
  const views = groups.some(([group]) =>
    names[group].some(({ own, on }) => !on && (own === PAGE_VIEW || own === SCREEN_VIEW)),
  )
  return (
    <>
      <table className="mt-2 w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-4 text-left font-medium">
              <Trans>You send</Trans>
            </th>
            <th className="py-2 pr-4 text-left font-medium">
              <Trans>Pug's name</Trans>
            </th>
            {/* On a phone it takes only what it needs, so that a name beside it stays in one piece. Without break-keep,
                Chinese would break between two letters. */}
            <th className="break-keep py-2 text-right font-medium max-sm:w-px sm:whitespace-nowrap">
              <Trans context="an event or an address">Last seen</Trans>
            </th>
          </tr>
        </thead>
        {groups.map(([group, advice]) => (
          <tbody key={group}>
            <tr>
              <th colSpan={3} scope="rowgroup" className="pt-3 text-left font-normal">
                {advice}
              </th>
            </tr>
            {names[group].map(found => (
              <NameRow key={`${found.on} ${found.name}`} {...found} now={now} />
            ))}
          </tbody>
        ))}
      </table>
      {names.more && (
        <p className="mt-2 text-xs text-muted-foreground">
          <Trans>There may be more.</Trans>
        </p>
      )}
      {views && (
        <p className="mt-3">
          <Trans>
            Pug counts arrivals, pages and where visitors come from by <Code>{PAGE_VIEW}</Code> and{' '}
            <Code>{SCREEN_VIEW}</Code> alone.
          </Trans>
        </p>
      )}
      {/* 2 days is the server's rule. */}
      <p className="mt-3 text-muted-foreground">
        <Trans>
          Past events keep their name, so charts, dashboards and goals that use it need Pug's name too. Once only Pug's
          name comes, the other one leaves this list after 2 days.
        </Trans>
        {sentenceGap()}
        <Docs href={NAMES_URL}>
          <Trans>All of Pug's names</Trans>
        </Docs>
      </p>
    </>
  )
}

const Row = ({ kind, icon, children }: { kind: TrackingCheckKind; icon: ReactNode; children: ReactNode }) => {
  const title = TITLES[kind]
  return (
    <li className="flex gap-3 border-b border-border/50 py-4">
      {icon}
      <div className="min-w-0 flex-1 text-sm">
        <h3>{title && i18n._(title)}</h3>
        {children}
      </div>
    </li>
  )
}

const Icon = ({ mark }: { mark: Mark }) => {
  const { icon: Glyph, color, word } = MARKS[mark]
  return (
    <>
      <Glyph className={cn('mt-0.5 size-4 shrink-0', color)} />
      <span className="sr-only">{i18n._(word)}</span>
    </>
  )
}

const List = ({ children }: { children: ReactNode }) => <ul className="mt-4 border-t border-border/50">{children}</ul>

const LastSeen = ({ date, now }: { date: Date; now: number }) => {
  const ago = formatRelative(date, now)
  const at = formatDateTime(date)
  return <HoverSwap primary={t`Last seen ${ago}.`} secondary={t`Last seen ${at}.`} />
}

type Props = { findings: Finding[]; now: number; checking: boolean; onTryAgain: () => void }

export const Checks = ({ findings, now, checking, onTryAgain }: Props) => (
  <List>
    {findings.map(({ kind, mark, text, lastSeen, fixedIn, repeats, places, stopped, names }) => (
      <Row key={kind} kind={kind} icon={<Icon mark={mark} />}>
        <p className="mt-1 text-muted-foreground">
          {/* A new element for other values, with the space after it: on a page that a browser has translated, changed
              text would never show, and a new sentence before a text node would end up last. */}
          {repeats && (
            <span key={JSON.stringify(repeats.sites)}>
              <Repeated {...repeats} />
              {sentenceGap()}
            </span>
          )}
          <span>{text}</span>
          {lastSeen && (
            <>
              {sentenceGap()}
              <LastSeen date={lastSeen} now={now} />
            </>
          )}
          {kind === EMAIL_ADDRESSES && mark === 'look' && (
            <>
              {sentenceGap()}
              {howToKeepOut}
            </>
          )}
          {mark === 'unknown' && (
            <>
              {sentenceGap()}
              <Button
                variant="link"
                disabled={checking}
                focusableWhenDisabled
                className="h-auto border-0 p-0 font-normal aria-disabled:opacity-50 print:hidden"
                onClick={onTryAgain}
              >
                <Trans>Try again</Trans>
              </Button>
            </>
          )}
        </p>
        {fixedIn && (
          <p className="mt-2">
            <Trans>
              Update the SDK on your site to {fixedIn} or later. Read the <Docs href={UPGRADE_URL}>upgrade notes</Docs>{' '}
              first: newer versions change what's stored about visitors.
            </Trans>
          </p>
        )}
        {repeats && repeats.sites.length > 1 && <RepeatingSites {...repeats} />}
        {repeats && <RepeatsAdvice key={JSON.stringify(repeats.sites)} {...repeats} />}
        {names && <Names names={names} now={now} />}
        {stopped && <Stopped {...stopped} now={now} />}
        {places && <Places places={places} now={now} />}
        {places && mark === 'warn' && (
          <p className="mt-3">
            {ADVICE.filter(([place]) => places.some(p => p.kind === place && p.external > 0)).map(([place, advice]) => (
              <Fragment key={place}>
                {advice}
                {sentenceGap()}
              </Fragment>
            ))}
            {howToKeepOut}
          </p>
        )}
        {kind === CLOCKS_AHEAD && (mark === 'warn' || mark === 'look') && (
          <p className="mt-2">
            <Trans>If a server sends them, its clock must be right and its times in UTC or with an offset.</Trans>
            {sentenceGap()}
            <Docs href={EVENTS_API_URL}>
              <Trans>Events API</Trans>
            </Docs>
          </p>
        )}
      </Row>
    ))}
  </List>
)

// What each check says when it finds nothing, for a version and a date like the real ones, and how wide its grey bar is.
// Hidden under the bar, the words hold their room, so a row that turns out fine doesn't move, wherever they wrap.
const WAITING: [kind: TrackingCheckKind, text: () => string, width: string][] = [
  [OLD_BROWSER_SDK, () => FINE.oldBrowserSdk('0.0.4'), 'w-3/5'],
  [REPEATED_PAGE_VIEWS, FINE.repeatedPageViews, 'w-1/2'],
  [EMAIL_ADDRESSES, FINE.emailAddresses, 'w-3/4'],
  [CLOCKS_AHEAD, FINE.clocksAhead, 'w-1/2'],
  [NONSTANDARD_NAMES, FINE.nonstandardNames, 'w-3/5'],
  [STOPPED_EVENTS, FINE.stoppedEvents, 'w-3/5'],
  [BEFORE_PROJECT, () => FINE.beforeProject(new Date('2026-09-02T00:00:00Z'), 'UTC'), 'w-2/3'],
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
          <span className="invisible">{text()}</span>
          <Skeleton className={cn('absolute inset-y-0.5 left-0 bg-muted-foreground/15', width)} />
        </div>
      </Row>
    ))}
  </List>
)
