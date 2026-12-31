import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import type { Release } from '@/api/genproto/common/releases/v1/releases_pb'
import type {
  NonstandardEventName,
  NonstandardNameDetails,
  RepeatedPageViewDetails,
} from '@/api/genproto/common/trackinghealth/v1/tracking_health_pb'
import {
  type BeforeProjectDetails,
  type ClocksAheadDetails,
  type EmailAddressDetails,
  type EmailAddressPlaceKind,
  type GetTrackingHealthResponse,
  type OldBrowserSdkDetails,
  type StoppedEventDetails,
  type TrackingCheck,
  TrackingCheckKind,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import { formatEvents } from '@/lib/billing'
import { dateFormat, formatList, formatPercent, sentenceGap } from '@/lib/intl'
import { tsToDate, validDate } from '@/lib/timestamp'
import { knownZone, zonedCivil } from '@/lib/timezone'

const {
  OLD_BROWSER_SDK,
  REPEATED_PAGE_VIEWS,
  EMAIL_ADDRESSES,
  CLOCKS_AHEAD,
  NONSTANDARD_NAMES,
  STOPPED_EVENTS,
  BEFORE_PROJECT,
} = TrackingCheckKind

// In the order they are drawn. The first five go by the window's events, and the last two look back further.
const CHECK_KINDS = [
  OLD_BROWSER_SDK,
  REPEATED_PAGE_VIEWS,
  EMAIL_ADDRESSES,
  CLOCKS_AHEAD,
  NONSTANDARD_NAMES,
  STOPPED_EVENTS,
  BEFORE_PROJECT,
]

// `look` is a note that may be a problem, which Pug can't tell. `unsure` is a check that had too little to go on.
export type Mark = 'warn' | 'look' | 'note' | 'fine' | 'unsure' | 'unknown'

// `external` addresses are probably people's, `own` are at the site's own domain.
export type Place = { kind: EmailAddressPlaceKind; name: string; external: number; own: number; lastSeen?: Date }

// `people` sent it in the four weeks up to the day it was last seen. `bySdk` is one the browser SDK sends by itself.
// `lastRelease` is the last new version before it stopped, if pug saw one.
export type StoppedEvent = { name: string; people: number; bySdk: boolean; lastSeen?: Date; lastRelease?: Release }

// An event, or a property of the event `on`, that came under another name than `own`, which is Pug's.
export type OtherName = { name: string; own: string; on?: string; lastSeen?: Date }

// By what to do about them. `instead`: send Pug's name, which never came. `drop`: Pug's name came as often from the same
// visitors, so it's probably the same action twice. `look`: it came too, but not as often from them. There may be `more`
// than the server lists.
export type OtherNames = { instead: OtherName[]; drop: OtherName[]; look: OtherName[]; more: boolean }

// A site where about `tenths` in 10 page views of the last `days` days were repeats. `version` is the browser SDK's that
// sent the most of them, or "" when something else did. An `old` one repeats page views by itself.
export type RepeatingSite = { host: string; tenths: number; days: number; version: string; old: boolean }
// `fixedIn` is the browser SDK's first version that isn't old. There may be `more` sites than the server lists.
export type Repeats = { sites: RepeatingSite[]; more: boolean; fixedIn: string }

type Says = {
  mark: Mark
  text: string
  // When an old SDK last sent an event, or a page view last repeated.
  lastSeen?: Date
  // An old SDK's only: the version to update to.
  fixedIn?: string
  // Repeated page views' only, unless there are none. The row says on which sites before the text.
  repeats?: Repeats
  // Email addresses' only, unless there are none.
  places?: Place[]
  // Stopped events' only, unless there are none. `more` stopped than the server lists.
  stopped?: { events: StoppedEvent[]; more: boolean }
  // Names' only, unless there are none.
  names?: OtherNames
}
export type Finding = Says & { kind: TrackingCheckKind }
// What the first five checks go by: the last `days` days up to `end`.
type Checked = { end: Date; days: number }
export type Health = { title: string; note: string; findings: Finding[] }

const MARKS: Partial<Record<TrackingCheckState, Mark>> = {
  [TrackingCheckState.OK]: 'fine',
  [TrackingCheckState.INFO]: 'note',
  [TrackingCheckState.WARN]: 'warn',
}

// The share of events ahead from which a device's clock no longer explains them. The server warns at the same share, but
// only of a day with enough events and visitors to judge.
const MANY_AHEAD = 0.05

// The most sites, events under another name, or properties under one, that the server lists.
const MAX_LISTED = 20

const DAY_MS = 86_400_000

const dateOf = (ts: Timestamp | undefined) => validDate(tsToDate(ts)) ?? undefined
const sentences = (...all: (string | false | undefined)[]) => all.filter(Boolean).join(sentenceGap())
// In percent. Under 0.05 it would print as 0.
const share = (part: number) => {
  if (part > 0 && part < 0.0005) return `<${formatPercent(0.1, 1)}`
  const percent = Number((part * 100).toFixed(1))
  return formatPercent(percent, Number.isInteger(percent) ? 0 : 1)
}
const inZone = (d: Date, timeZone: string, options: Intl.DateTimeFormatOptions) =>
  dateFormat({ ...options, timeZone }).format(d)
const fullDay = (d: Date, zone: string) => inZone(d, zone, { month: 'short', day: 'numeric', year: 'numeric' })
const yearOf = (d: Date, zone: string) => inZone(d, zone, { year: 'numeric' })
// Without the year when it is this one.
const dayOf = (d: Date, zone: string, now: Date) =>
  yearOf(d, zone) === yearOf(now, zone) ? inZone(d, zone, { month: 'short', day: 'numeric' }) : fullDay(d, zone)
// Counts the calendar days from one moment to another, with the days of both.
const daysOf = (from: Date, to: Date, zone: string) => {
  const [first, last] = [from, to].map(d => {
    const { year, month, day } = zonedCivil(d, zone)
    return Date.UTC(year, month - 1, day)
  })
  return (last - first) / DAY_MS + 1
}
// h23, since older browsers print midnight as 24:00 with hour12: false.
const clock = (d: Date, zone: string) => inZone(d, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

// What each check says when it finds nothing. While they run, the page holds the room of the same words.
export const FINE = {
  oldBrowserSdk: (firstFixedVersion: string) => t`No events from versions before ${firstFixedVersion}.`,
  repeatedPageViews: () => t`Found no site where many page views are repeats.`,
  emailAddresses: () => t`Found none in page URLs, and no property or clicked text that is an address.`,
  clocksAhead: () => t`No events were dated 5 minutes or more after they arrived.`,
  nonstandardNames: () => t`Everything you send that Pug has a name for goes by that name.`,
  stoppedEvents: () => t`No event that enough people send stopped while people kept visiting.`,
  beforeProject: (projectCreated: Date, zone: string) => {
    const created = fullDay(projectCreated, zone)
    return t`None. This project was created on ${created}.`
  },
}

const oldBrowserSdk = (check: TrackingCheck, details: OldBrowserSdkDetails, mark: Mark): Says => {
  const { versions, firstFixedVersion } = details
  if (mark === 'fine') return { mark, text: FINE.oldBrowserSdk(firstFixedVersion) }

  const count = Number(check.eventCount)
  const names = formatList(versions.map(({ version, eventCount }) => `${version} (${formatEvents(eventCount)})`))
  const version = versions[0]?.version
  const from =
    versions.length > 1
      ? plural(count, {
          one: `# event came from old versions of the browser SDK, ${names}.`,
          other: `# events came from old versions of the browser SDK, ${names}.`,
        })
      : plural(count, {
          one: `# event came from an old version of the browser SDK, ${version}.`,
          other: `# events came from an old version of the browser SDK, ${version}.`,
        })
  const bots = plural(count, {
    one: "Pug can't spot bots in it, so bots count as people.",
    other: "Pug can't spot bots in them, so bots count as people.",
  })
  return {
    mark,
    text: sentences(from, bots),
    lastSeen: dateOf(check.newestEventTime),
    fixedIn: firstFixedVersion,
  }
}

const repeatedPageViews = (
  check: TrackingCheck,
  details: RepeatedPageViewDetails,
  mark: Mark,
  zone: string,
  checked: Checked,
): Says | null => {
  const { judgedSiteCount, pageViewCount, firstFixedVersion } = details
  if (mark === 'fine') {
    if (judgedSiteCount > 0n) return { mark, text: FINE.repeatedPageViews() }
    if (pageViewCount === 0n) return { mark, text: t`No page views to check.` }
    return { mark: 'unsure', text: t`Pug can't tell yet. It needs 50 page views from 10 visitors on one site.` }
  }

  const sites = details.sites.flatMap(site => {
    const start = dateOf(site.startTime)
    if (!start) return []
    const tenths = Math.round((Number(site.repeatCount) / Number(site.pageViewCount)) * 10)
    return {
      host: site.hostname,
      tenths: Math.min(tenths, 9),
      // The window starts in the middle of a day, which would be one too many.
      days: Math.min(daysOf(start, checked.end, zone), checked.days),
      version: site.browserSdkVersion,
      old: site.beforeFixedVersion,
    }
  })
  if (sites.length === 0) return null
  return {
    mark: mark === 'note' ? 'look' : mark,
    text: t`So your pageviews and pages per session are too high, and your bounce rate is too low. The repeats count toward your usage too.`,
    lastSeen: dateOf(check.newestEventTime),
    repeats: { sites, more: sites.length >= MAX_LISTED, fixedIn: firstFixedVersion },
  }
}

const emailAddresses = (details: EmailAddressDetails, mark: Mark): Says => {
  if (mark === 'fine') return { mark, text: FINE.emailAddresses() }

  const places = details.places.map(place => {
    const external = Number(place.externalAddressCount)
    return {
      kind: place.kind,
      name: place.name,
      external,
      // Past 50,000 both are estimates, so the smaller can come out larger.
      own: Math.max(0, Number(place.addressCount) - external),
      // Not the check's newest event, which a contact link at the site's own domain keeps moving.
      lastSeen: dateOf(place.newestExternalAddressTime),
    }
  })
  if (mark === 'warn') {
    return {
      mark,
      text: t`Some are probably people's, which you may not want to store. Pug counts them and never shows them here.`,
      places,
    }
  }
  if (places.some(({ external }) => external > 0)) {
    return {
      mark: 'look',
      text: t`An address on its own could be a person's or a contact link's, so Pug doesn't warn about it.`,
      places,
    }
  }
  const count = places.reduce((n, { own }) => n + own, 0)
  return {
    mark,
    text: plural(count, {
      one: "This looks like the site's own, as in a contact link. There's probably nothing to fix.",
      other: "These look like the site's own, as in a contact link. There's probably nothing to fix.",
    }),
    places,
  }
}

const latestText = (latest: Date | undefined, zone: string, now: Date) => {
  if (!latest) return
  const day = dayOf(latest, zone, now)
  const time = clock(latest, zone)
  return t`The latest is dated ${day}, ${time}.`
}

const clocksAhead = (check: TrackingCheck, details: ClocksAheadDetails, mark: Mark, zone: string, now: Date): Says => {
  if (mark === 'fine') return { mark, text: FINE.clocksAhead() }

  const worst = dateOf(details.worstDayStartTime)
  if (mark === 'warn' && worst) {
    const day = dayOf(worst, zone, now)
    const part = share(details.worstDayShare)
    return {
      mark,
      text: sentences(
        t`On ${day}, ${part} of events were dated 5 minutes or more after they arrived, so some may count on the wrong hour or day.`,
        latestText(dateOf(check.newestEventTime), zone, now),
      ),
    }
  }

  // The checked events end with the window, so those dated later are counted apart, or the share wouldn't match.
  const future = Number(details.futureEventCount)
  const ahead = Number(check.eventCount) - future
  if (ahead <= 0) {
    return {
      mark,
      text: plural(future, {
        one: "# event is dated in the future, as when a device's clock runs ahead.",
        other: "# events are dated in the future, as when a device's clock runs ahead.",
      }),
    }
  }
  const ratio = ahead / Number(details.checkedEventCount)
  const many = ratio >= MANY_AHEAD
  const part = share(ratio)
  const text = many
    ? plural(ahead, {
        one: `# event (${part}) was dated 5 minutes or more after it arrived, as when a clock runs ahead or a local time is sent as UTC.`,
        other: `# events (${part}) were dated 5 minutes or more after they arrived, as when a clock runs ahead or a local time is sent as UTC.`,
      })
    : plural(ahead, {
        one: `# event (${part}) was dated 5 minutes or more after it arrived, as when a device's clock runs ahead.`,
        other: `# events (${part}) were dated 5 minutes or more after they arrived, as when a device's clock runs ahead.`,
      })
  const more = plural(future, { one: '# more is dated in the future.', other: '# more are dated in the future.' })
  return { mark: many && mark === 'note' ? 'look' : mark, text: sentences(text, future > 0 && more) }
}

const nonstandardNames = ({ events, properties }: NonstandardNameDetails, mark: Mark): Says | null => {
  if (mark === 'fine') return { mark, text: FINE.nonstandardNames() }

  const count = events.length + properties.length
  if (count === 0) return null
  const named = (found: NonstandardEventName[]) =>
    found.map(event => ({
      name: event.eventKind,
      own: event.wellKnownEventKind,
      lastSeen: dateOf(event.lastEventTime),
    }))
  const once = events.filter(event => !event.duplicate)
  return {
    mark,
    text: sentences(
      plural(count, {
        one: 'Pug has its own name for # thing you send.',
        other: 'Pug has its own name for # things you send.',
      }),
      t`It knows what its own names mean, and can only guess at others.`,
    ),
    names: {
      instead: [
        ...named(once.filter(event => event.wellKnownEventCount === 0n)),
        ...properties.map(property => ({
          name: property.name,
          own: property.wellKnownName,
          on: property.eventKind,
          lastSeen: dateOf(property.lastEventTime),
        })),
      ],
      drop: named(events.filter(event => event.duplicate)),
      look: named(once.filter(event => event.wellKnownEventCount > 0n)),
      more: events.length >= MAX_LISTED || properties.length >= MAX_LISTED,
    },
  }
}

const stoppedEvents = (details: StoppedEventDetails, mark: Mark): Says | null => {
  if (mark === 'fine') {
    return details.judgedEventKindCount > 0n
      ? { mark, text: FINE.stoppedEvents() }
      : { mark: 'unsure', text: t`Pug can't tell yet. It needs four weeks of an event that enough people send.` }
  }

  const count = Number(details.stoppedEventKindCount)
  if (count === 0) return null
  return {
    mark: mark === 'note' ? 'look' : mark,
    text: plural(count, {
      one: '# event stopped while people kept visiting. Its tracking may have broken, or someone removed it.',
      other: '# events stopped while people kept visiting. Their tracking may have broken, or someone removed it.',
    }),
    stopped: {
      events: details.events.map(event => ({
        name: event.eventKind,
        people: Number(event.visitorCount),
        bySdk: event.autoCaptured,
        lastSeen: dateOf(event.lastEventTime),
        lastRelease: event.lastRelease,
      })),
      more: count > details.events.length,
    },
  }
}

const beforeProject = (check: TrackingCheck, details: BeforeProjectDetails, mark: Mark, zone: string) => {
  const projectCreated = dateOf(details.projectCreateTime)
  if (!projectCreated) return null
  if (mark === 'fine') return { mark, text: FINE.beforeProject(projectCreated, zone) }

  const count = Number(check.eventCount)
  const created = fullDay(projectCreated, zone)
  const oldest = dateOf(check.oldestEventTime)
  const from = oldest && fullDay(oldest, zone)
  return {
    mark,
    text: sentences(
      plural(count, {
        one: `# event is dated before this project was created on ${created}, as after an import.`,
        other: `# events are dated before this project was created on ${created}, as after an import.`,
      }),
      from && plural(count, { one: `It's from ${from}.`, other: `The earliest is from ${from}.` }),
    ),
  }
}

// Null for a check this build can't read: one that failed, a state it doesn't know, or details that aren't its kind's.
const read = (check: TrackingCheck, zone: string, now: Date, checked: Checked) => {
  const { kind, details } = check
  const mark = MARKS[check.state]
  if (!mark) return null
  if (kind === OLD_BROWSER_SDK && details.case === 'oldBrowserSdk') return oldBrowserSdk(check, details.value, mark)
  if (kind === REPEATED_PAGE_VIEWS && details.case === 'repeatedPageViews')
    return repeatedPageViews(check, details.value, mark, zone, checked)
  if (kind === EMAIL_ADDRESSES && details.case === 'emailAddresses') return emailAddresses(details.value, mark)
  if (kind === CLOCKS_AHEAD && details.case === 'clocksAhead') return clocksAhead(check, details.value, mark, zone, now)
  if (kind === NONSTANDARD_NAMES && details.case === 'nonstandardNames') return nonstandardNames(details.value, mark)
  if (kind === STOPPED_EVENTS && details.case === 'stoppedEvents') return stoppedEvents(details.value, mark)
  if (kind === BEFORE_PROJECT && details.case === 'beforeProject')
    return beforeProject(check, details.value, mark, zone)
  return null
}

// Throws on an answer without its window, or with no check this build knows: nothing in it can be said.
export const readHealth = (answer: GetTrackingHealthResponse, timeZone: string, now = new Date()): Health => {
  const start = dateOf(answer.startTime)
  const end = dateOf(answer.endTime)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!start || !end) throw new Error('tracking health: an answer without its window')

  const checks = CHECK_KINDS.flatMap(kind => answer.checks.find(check => check.kind === kind) ?? [])
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (checks.length === 0) throw new Error('tracking health: an answer without a check this build knows')
  const zone = knownZone(timeZone)
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS)
  const findings: Finding[] = checks.map(check => ({
    kind: check.kind,
    ...(read(check, zone, now, { end, days }) ?? { mark: 'unknown', text: t`Couldn't check this time.` }),
  }))
  const marked = (mark: Mark) => findings.filter(finding => finding.mark === mark)

  const times = checks.find(({ kind }) => kind === CLOCKS_AHEAD)?.details
  const counted = times?.case === 'clocksAhead' ? times.value.checkedEventCount : undefined
  // One that failed, or found events dated in the future, says there may be some.
  const fine = [OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD].every(kind => marked('fine').some(f => f.kind === kind))
  if (counted === 0n && fine) {
    // The last two checks look back further, so their rows can still be here.
    const left = findings.filter(({ mark }) => mark !== 'fine' && mark !== 'unsure')
    return {
      title: plural(days, { one: 'No events in the last day', other: 'No events in the last # days' }),
      note:
        left.length > 0
          ? t`There's nothing else to check until this project sends some.`
          : t`There's nothing to check until this project sends some.`,
      findings: left,
    }
  }

  const note = plural(days, {
    one: 'Pug checked the last day of events.',
    other: 'Pug checked the last # days of events.',
  })
  const warnings = marked('warn')
  if (warnings.length > 0) {
    const dated = warnings.some(({ lastSeen, places }) => lastSeen || places?.some(place => place.lastSeen))
    return {
      title: plural(warnings.length, { one: '# thing to fix', other: '# things to fix' }),
      note: sentences(
        note,
        t`After a fix, a warning stays until the old events age out.`,
        dated && t`"Last seen" shows whether new ones still arrive.`,
      ),
      findings,
    }
  }
  const looks = marked('look').length
  if (looks > 0) {
    return { title: plural(looks, { one: '# thing to look at', other: '# things to look at' }), note, findings }
  }
  const missed = marked('unknown').length > 0
  return { title: missed ? t`Nothing to fix in what Pug could check` : t`Nothing to fix`, note, findings }
}
