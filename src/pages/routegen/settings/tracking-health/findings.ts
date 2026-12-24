import type { Timestamp } from '@bufbuild/protobuf/wkt'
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
import { tsToDate, validDate } from '@/lib/timestamp'
import { fmtDay, fmtInZone } from '../../insights/charts/helpers'

const { OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD, STOPPED_EVENTS, BEFORE_PROJECT } = TrackingCheckKind

// In the order they are drawn. The first three count the window's events, and the last two look back further.
const CHECK_KINDS = [OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD, STOPPED_EVENTS, BEFORE_PROJECT]

// `look` is a note that may be a problem, which Pug can't tell. `unsure` is a check that had too little to go on.
export type Mark = 'warn' | 'look' | 'note' | 'fine' | 'unsure' | 'unknown'

// `external` addresses are probably people's, `own` are at the site's own domain.
export type Place = { kind: EmailAddressPlaceKind; name: string; external: number; own: number; lastSeen?: Date }

// `people` sent it in the four weeks up to the day it was last seen. `bySdk` is one the browser SDK sends by itself.
export type StoppedEvent = { name: string; people: number; bySdk: boolean; lastSeen?: Date }

type Says = {
  mark: Mark
  text: string
  // An old SDK's only: when it last sent an event, and the version to update to.
  lastSeen?: Date
  fixedIn?: string
  // Email addresses' only, unless there are none.
  places?: Place[]
  // Stopped events' only, unless there are none. `more` stopped than the server lists.
  stopped?: { events: StoppedEvent[]; more: boolean }
}
export type Finding = Says & { kind: TrackingCheckKind }
export type Health = { title: string; note: string; findings: Finding[] }

const MARKS: Partial<Record<TrackingCheckState, Mark>> = {
  [TrackingCheckState.OK]: 'fine',
  [TrackingCheckState.INFO]: 'note',
  [TrackingCheckState.WARN]: 'warn',
}

// The share of events ahead from which a device's clock no longer explains them. The server warns at the same share, but
// only of a day with enough events and visitors to judge.
const MANY_AHEAD = 0.05

const list = new Intl.ListFormat('en')

const dateOf = (ts: Timestamp | undefined) => validDate(tsToDate(ts)) ?? undefined
const events = (n: bigint) => `${formatEvents(n)} ${n === 1n ? 'event' : 'events'}`
// In percent. Under 0.05 it would print as 0.
const share = (part: number) => (part > 0 && part < 0.0005 ? '<0.1%' : `${Number((part * 100).toFixed(1))}%`)
const fullDay = (d: Date, zone: string) => fmtInZone(d, zone, { month: 'short', day: 'numeric', year: 'numeric' })
// h23, since older browsers print midnight as 24:00 with hour12: false.
const clock = (d: Date, zone: string) => fmtInZone(d, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const oldBrowserSdk = (check: TrackingCheck, details: OldBrowserSdkDetails, mark: Mark): Says => {
  const { versions, firstFixedVersion } = details
  if (mark === 'fine') return { mark, text: `No events from versions before ${firstFixedVersion}.` }

  let from = `an old version of the browser SDK, ${versions[0]?.version}`
  if (versions.length > 1) {
    const each = versions.map(({ version, eventCount }) => `${version} (${formatEvents(eventCount)})`)
    from = `old versions of the browser SDK, ${list.format(each)}`
  }
  const them = check.eventCount === 1n ? 'it' : 'them'
  return {
    mark,
    text: `${events(check.eventCount)} came from ${from}. Pug can't spot bots in ${them}, so bots count as people.`,
    lastSeen: dateOf(check.newestEventTime),
    fixedIn: firstFixedVersion,
  }
}

const emailAddresses = (details: EmailAddressDetails, mark: Mark): Says => {
  if (mark === 'fine') {
    return { mark, text: 'Found none in page URLs, and no property or clicked text that is an address.' }
  }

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
      text: "Some are probably people's, which you may not want to store. Pug counts them and never shows them here.",
      places,
    }
  }
  if (places.some(({ external }) => external > 0)) {
    return {
      mark: 'look',
      text: "An address on its own could be a person's or a contact link's, so Pug doesn't warn about it.",
      places,
    }
  }
  const these = places.reduce((n, { own }) => n + own, 0) === 1 ? 'This looks' : 'These look'
  return {
    mark,
    text: `${these} like the site's own, as in a contact link. There's probably nothing to fix.`,
    places,
  }
}

const clocksAhead = (check: TrackingCheck, details: ClocksAheadDetails, mark: Mark, zone: string, now: Date): Says => {
  if (mark === 'fine') return { mark, text: 'No events were dated 5 minutes or more after they arrived.' }

  const day = dateOf(details.worstDayStartTime)
  if (mark === 'warn' && day) {
    const latest = dateOf(check.newestEventTime)
    const newest = latest ? ` The latest is dated ${fmtDay(latest, zone, now)}, ${clock(latest, zone)}.` : ''
    const part = share(details.worstDayShare)
    return {
      mark,
      text: `On ${fmtDay(day, zone, now)}, ${part} of events were dated 5 minutes or more after they arrived, so some may count on the wrong hour or day.${newest}`,
    }
  }

  // The checked events end with the window, so those dated later are counted apart, or the share wouldn't match.
  const future = details.futureEventCount
  const ahead = check.eventCount - future
  if (ahead <= 0n) {
    const are = future === 1n ? 'is' : 'are'
    return { mark, text: `${events(future)} ${are} dated in the future, as when a device's clock runs ahead.` }
  }
  const part = Number(ahead) / Number(details.checkedEventCount)
  const many = part >= MANY_AHEAD
  const [were, they] = ahead === 1n ? ['was', 'it'] : ['were', 'they']
  const more =
    future > 0n ? `, and ${formatEvents(future)} more ${future === 1n ? 'is' : 'are'} dated in the future` : ''
  const why = many ? 'a clock runs ahead or a local time is sent as UTC' : "a device's clock runs ahead"
  return {
    mark: many && mark === 'note' ? 'look' : mark,
    text: `${events(ahead)} (${share(part)}) ${were} dated 5 minutes or more after ${they} arrived${more}, as when ${why}.`,
  }
}

const stoppedEvents = (details: StoppedEventDetails, mark: Mark): Says | null => {
  if (mark === 'fine') {
    return details.judgedEventKindCount > 0n
      ? { mark, text: 'No event that enough people send stopped while people kept visiting.' }
      : { mark: 'unsure', text: "Pug can't tell yet. It needs four weeks of an event that enough people send." }
  }

  const count = details.stoppedEventKindCount
  if (count === 0n) return null
  const why =
    count === 1n
      ? 'Its tracking may have broken, or someone removed it.'
      : 'Their tracking may have broken, or someone removed it.'
  return {
    mark: mark === 'note' ? 'look' : mark,
    text: `${events(count)} stopped while people kept visiting. ${why}`,
    stopped: {
      events: details.events.map(event => ({
        name: event.eventKind,
        people: Number(event.visitorCount),
        bySdk: event.autoCaptured,
        lastSeen: dateOf(event.lastEventTime),
      })),
      more: count > details.events.length,
    },
  }
}

const beforeProject = (check: TrackingCheck, details: BeforeProjectDetails, mark: Mark, zone: string) => {
  const created = dateOf(details.projectCreateTime)
  if (!created) return null
  if (mark === 'fine') return { mark, text: `None. This project was created on ${fullDay(created, zone)}.` }

  const one = check.eventCount === 1n
  const oldest = dateOf(check.oldestEventTime)
  const from = oldest ? ` ${one ? "It's" : 'The earliest is'} from ${fullDay(oldest, zone)}.` : ''
  return {
    mark,
    text: `${events(check.eventCount)} ${one ? 'is' : 'are'} dated before this project was created on ${fullDay(created, zone)}, as after an import.${from}`,
  }
}

// Null for a check this build can't read: one that failed, a state it doesn't know, or details that aren't its kind's.
const read = (check: TrackingCheck, zone: string, now: Date) => {
  const { kind, details } = check
  const mark = MARKS[check.state]
  if (!mark) return null
  if (kind === OLD_BROWSER_SDK && details.case === 'oldBrowserSdk') return oldBrowserSdk(check, details.value, mark)
  if (kind === EMAIL_ADDRESSES && details.case === 'emailAddresses') return emailAddresses(details.value, mark)
  if (kind === CLOCKS_AHEAD && details.case === 'clocksAhead') return clocksAhead(check, details.value, mark, zone, now)
  if (kind === STOPPED_EVENTS && details.case === 'stoppedEvents') return stoppedEvents(details.value, mark)
  if (kind === BEFORE_PROJECT && details.case === 'beforeProject')
    return beforeProject(check, details.value, mark, zone)
  return null
}

const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`

// Throws on an answer without its window, or with no check this build knows: nothing in it can be said.
export const readHealth = (answer: GetTrackingHealthResponse, timeZone: string, now = new Date()): Health => {
  const start = dateOf(answer.startTime)
  const end = dateOf(answer.endTime)
  if (!start || !end) throw new Error('tracking health: an answer without its window')

  const checks = CHECK_KINDS.flatMap(kind => answer.checks.find(check => check.kind === kind) ?? [])
  if (checks.length === 0) throw new Error('tracking health: an answer without a check this build knows')
  const findings: Finding[] = checks.map(check => ({
    kind: check.kind,
    ...(read(check, timeZone, now) ?? { mark: 'unknown', text: "Couldn't check this time." }),
  }))
  const marked = (mark: Mark) => findings.filter(finding => finding.mark === mark)

  const window = `the last ${Math.round((end.getTime() - start.getTime()) / 86_400_000)} days`
  const times = checks.find(({ kind }) => kind === CLOCKS_AHEAD)?.details
  const counted = times?.case === 'clocksAhead' ? times.value.checkedEventCount : undefined
  // One that failed, or found events dated in the future, says there may be some.
  const fine = [OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD].every(kind => marked('fine').some(f => f.kind === kind))
  if (counted === 0n && fine) {
    // The last two checks look back further, so their rows can still be here.
    const left = findings.filter(({ mark }) => mark !== 'fine' && mark !== 'unsure')
    const nothing = left.length > 0 ? 'nothing else' : 'nothing'
    return {
      title: `No events in ${window}`,
      note: `There's ${nothing} to check until this project sends some.`,
      findings: left,
    }
  }

  const note = `Pug checked ${window} of events.`
  const warnings = marked('warn')
  if (warnings.length > 0) {
    const dated = warnings.some(({ lastSeen, places }) => lastSeen || places?.some(place => place.lastSeen))
    const seen = dated ? ' "Last seen" shows whether new ones still arrive.' : ''
    return {
      title: `${things(warnings.length)} to fix`,
      note: `${note} After a fix, a warning stays until the old events age out.${seen}`,
      findings,
    }
  }
  const looks = marked('look').length
  if (looks > 0) return { title: `${things(looks)} to look at`, note, findings }
  const missed = marked('unknown').length > 0
  return { title: missed ? 'Nothing to fix in what Pug could check' : 'Nothing to fix', note, findings }
}
