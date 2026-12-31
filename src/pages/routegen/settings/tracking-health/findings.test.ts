import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  EmailAddressPlaceKind,
  type GetTrackingHealthResponse,
  TrackingCheckKind,
  TrackingCheckSchema,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import { speak } from '@/test/speak'
import {
  answer,
  at,
  badDay,
  beforeCheck,
  type Check,
  clocksCheck,
  emailCheck,
  emails,
  failed,
  fewAhead,
  fewPageViews,
  LATE_DAY,
  manyAhead,
  NOW,
  namesCheck,
  noEvents,
  noneToJudge,
  noPageViews,
  oldSdk,
  oldSite,
  oneEmail,
  otherNames,
  otherSite,
  repeats,
  repeatsCheck,
  sdkCheck,
  stopped,
  stoppedCheck,
  updatedSite,
} from '@/test/tracking-health'
import { type Mark, readHealth } from './findings'

const {
  OLD_BROWSER_SDK,
  REPEATED_PAGE_VIEWS,
  EMAIL_ADDRESSES,
  CLOCKS_AHEAD,
  NONSTANDARD_NAMES,
  STOPPED_EVENTS,
  BEFORE_PROJECT,
} = TrackingCheckKind
const { UNSPECIFIED, OK, INFO, WARN } = TrackingCheckState
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

const KOLKATA = 'Asia/Kolkata'
const BERLIN = 'Europe/Berlin'

const one = (check: Check, zone = 'UTC') =>
  readHealth(answer(check), zone, NOW).findings.find(({ kind }) => kind === check.kind)

const TOO_MANY =
  'So your pageviews and pages per session are too high, and your bounce rate is too low. The repeats count toward your usage too.'

describe('what a check says', () => {
  it.each<[name: string, check: Check, mark: Mark, text: string, zone?: string]>([
    [
      'two old versions of the SDK',
      oldSdk,
      'warn',
      "9,260 events came from old versions of the browser SDK, 0.0.2 (9,114) and 0.0.1 (146). Pug can't spot bots in them, so bots count as people.",
    ],
    [
      'one old version',
      sdkCheck(9_260n, { '0.0.2': 9_260n }),
      'warn',
      "9,260 events came from an old version of the browser SDK, 0.0.2. Pug can't spot bots in them, so bots count as people.",
    ],
    [
      'one event of an old version',
      sdkCheck(1n, { '0.0.2': 1n }),
      'warn',
      "1 event came from an old version of the browser SDK, 0.0.2. Pug can't spot bots in it, so bots count as people.",
    ],
    [
      'no old version',
      { kind: OLD_BROWSER_SDK, state: OK, details: { case: 'oldBrowserSdk', value: { firstFixedVersion: '0.0.4' } } },
      'fine',
      'No events from versions before 0.0.4.',
    ],
    ['page views that an old SDK repeats', repeats, 'warn', TOO_MANY],
    ['page views that something else repeats', repeatsCheck(INFO, updatedSite), 'look', TOO_MANY],
    [
      'no page views that repeat',
      {
        kind: REPEATED_PAGE_VIEWS,
        state: OK,
        details: { case: 'repeatedPageViews', value: { judgedSiteCount: 1n, pageViewCount: 50n } },
      },
      'fine',
      'Found no site where many page views are repeats.',
    ],
    ['no page views', noPageViews, 'fine', 'No page views to check.'],
    [
      'too few page views',
      fewPageViews,
      'unsure',
      "Pug can't tell yet. It needs 50 page views from 10 visitors on one site.",
    ],
    [
      "people's addresses",
      emails,
      'warn',
      "Some are probably people's, which you may not want to store. Pug counts them and never shows them here.",
    ],
    [
      'an outside address on its own',
      oneEmail,
      'look',
      "An address on its own could be a person's or a contact link's, so Pug doesn't warn about it.",
    ],
    [
      "two addresses at the site's own domain",
      emailCheck(INFO, { kind: CLICK_TEXT, addressCount: 1n }, { kind: URL, addressCount: 1n }),
      'note',
      "These look like the site's own, as in a contact link. There's probably nothing to fix.",
    ],
    [
      "one at the site's own domain",
      emailCheck(INFO, { kind: CLICK_TEXT, addressCount: 1n }),
      'note',
      "This looks like the site's own, as in a contact link. There's probably nothing to fix.",
    ],
    [
      'no addresses',
      { kind: EMAIL_ADDRESSES, state: OK, details: { case: 'emailAddresses', value: {} } },
      'fine',
      'Found none in page URLs, and no property or clicked text that is an address.',
    ],
    [
      'a day with too many events ahead',
      badDay,
      'warn',
      'On Dec 11, 18% of events were dated 5 minutes or more after they arrived, so some may count on the wrong hour or day. The latest is dated Dec 22, 21:40.',
      KOLKATA,
    ],
    [
      'a clock years ahead, just past midnight',
      clocksCheck(WARN, 1_900n, LATE_DAY, '2031-01-02T18:42:00Z'),
      'warn',
      'On Dec 11, 18% of events were dated 5 minutes or more after they arrived, so some may count on the wrong hour or day. The latest is dated Jan 3, 2031, 00:12.',
      KOLKATA,
    ],
    [
      'a warning that names no day',
      clocksCheck(WARN, 320n, { checkedEventCount: 500n }),
      'warn',
      '320 events (64%) were dated 5 minutes or more after they arrived, as when a clock runs ahead or a local time is sent as UTC.',
    ],
    [
      'a few events ahead',
      fewAhead,
      'note',
      "180 events (0.2%) were dated 5 minutes or more after they arrived, as when a device's clock runs ahead.",
    ],
    [
      'a few ahead and some in the future',
      clocksCheck(INFO, 196n, { checkedEventCount: 80_000n, futureEventCount: 16n }),
      'note',
      "180 events (0.2%) were dated 5 minutes or more after they arrived, as when a device's clock runs ahead. 16 more are dated in the future.",
    ],
    [
      'one ahead and one in the future',
      clocksCheck(INFO, 2n, { checkedEventCount: 500n, futureEventCount: 1n }),
      'note',
      "1 event (0.2%) was dated 5 minutes or more after it arrived, as when a device's clock runs ahead. 1 more is dated in the future.",
    ],
    [
      'some in the future alone',
      clocksCheck(INFO, 16n, { checkedEventCount: 500n, futureEventCount: 16n }),
      'note',
      "16 events are dated in the future, as when a device's clock runs ahead.",
    ],
    [
      'one in the future alone',
      clocksCheck(INFO, 1n, { futureEventCount: 1n }),
      'note',
      "1 event is dated in the future, as when a device's clock runs ahead.",
    ],
    [
      'one of very many ahead',
      clocksCheck(INFO, 1n, { checkedEventCount: 80_000n }),
      'note',
      "1 event (<0.1%) was dated 5 minutes or more after it arrived, as when a device's clock runs ahead.",
    ],
    [
      'just under 5% ahead',
      clocksCheck(INFO, 24n, { checkedEventCount: 500n }),
      'note',
      "24 events (4.8%) were dated 5 minutes or more after they arrived, as when a device's clock runs ahead.",
    ],
    [
      '5% ahead',
      clocksCheck(INFO, 25n, { checkedEventCount: 500n }),
      'look',
      '25 events (5%) were dated 5 minutes or more after they arrived, as when a clock runs ahead or a local time is sent as UTC.',
    ],
    [
      'no events ahead',
      { kind: CLOCKS_AHEAD, state: OK, details: { case: 'clocksAhead', value: { checkedEventCount: 80_000n } } },
      'fine',
      'No events were dated 5 minutes or more after they arrived.',
    ],
    [
      'other names than Pug has',
      otherNames,
      'note',
      'Pug has its own name for 4 things you send. It knows what its own names mean, and can only guess at others.',
    ],
    [
      'one other name',
      namesCheck([{ eventKind: 'sign_up', wellKnownEventKind: 'signup', eventCount: 2n }]),
      'note',
      'Pug has its own name for 1 thing you send. It knows what its own names mean, and can only guess at others.',
    ],
    [
      'no other name',
      { kind: NONSTANDARD_NAMES, state: OK, details: { case: 'nonstandardNames', value: {} } },
      'fine',
      'Everything you send that Pug has a name for goes by that name.',
    ],
    [
      'events that stopped',
      stopped,
      'look',
      '3 events stopped while people kept visiting. Their tracking may have broken, or someone removed it.',
    ],
    [
      'one event that stopped',
      stoppedCheck([{ eventKind: 'scroll', visitorCount: 60n }]),
      'look',
      '1 event stopped while people kept visiting. Its tracking may have broken, or someone removed it.',
    ],
    [
      'more events that stopped than the server lists',
      stoppedCheck([{ eventKind: 'scroll', visitorCount: 60n }], 1_204n),
      'look',
      '1,204 events stopped while people kept visiting. Their tracking may have broken, or someone removed it.',
    ],
    [
      'no event that stopped',
      { kind: STOPPED_EVENTS, state: OK, details: { case: 'stoppedEvents', value: { judgedEventKindCount: 1n } } },
      'fine',
      'No event that enough people send stopped while people kept visiting.',
    ],
    [
      'no event to judge',
      noneToJudge,
      'unsure',
      "Pug can't tell yet. It needs four weeks of an event that enough people send.",
    ],
    [
      'an import',
      beforeCheck(2_480n),
      'note',
      '2,480 events are dated before this project was created on Sep 2, 2026, as after an import. The earliest is from Feb 8, 2025.',
    ],
    [
      'one event from before the project',
      beforeCheck(1n),
      'note',
      "1 event is dated before this project was created on Sep 2, 2026, as after an import. It's from Feb 8, 2025.",
    ],
    [
      "a project created on the next day in its own zone's calendar",
      {
        kind: BEFORE_PROJECT,
        state: OK,
        details: { case: 'beforeProject', value: { projectCreateTime: at('2026-09-01T20:00:00Z') } },
      },
      'fine',
      'None. This project was created on Sep 2, 2026.',
      KOLKATA,
    ],
  ])('for %s', (_, check, mark, text, zone) => {
    expect(one(check, zone)).toMatchObject({ mark, text })
  })

  it.each<[name: string, check: Check]>([
    ['an old SDK check that failed', failed(OLD_BROWSER_SDK)],
    ['an email check that failed', failed(EMAIL_ADDRESSES)],
    ['an event times check that failed', failed(CLOCKS_AHEAD)],
    ['a check of earlier events that failed', failed(BEFORE_PROJECT)],
    ['a check of names that failed', failed(NONSTANDARD_NAMES)],
    ['other names with none', namesCheck([])],
    ['a check of stopped events that failed', failed(STOPPED_EVENTS)],
    ['stopped events with none', { kind: STOPPED_EVENTS, state: INFO, details: { case: 'stoppedEvents', value: {} } }],
    ['a check of repeated page views that failed', failed(REPEATED_PAGE_VIEWS)],
    ['repeated page views on no site', repeatsCheck(WARN)],
    ['a site judged by no day', repeatsCheck(WARN, { ...oldSite, startTime: undefined })],
    [
      "repeated page views with another check's details",
      { kind: REPEATED_PAGE_VIEWS, state: WARN, details: emails.details },
    ],
    ['no state', { ...oldSdk, state: UNSPECIFIED }],
    ['a state it does not know', { ...oldSdk, state: 9 as TrackingCheckState }],
    ['a warning without details', { ...oldSdk, details: { case: undefined } }],
    ["a warning with another check's details", { kind: OLD_BROWSER_SDK, state: WARN, details: emails.details }],
    [
      'a project without a creation date',
      { kind: BEFORE_PROJECT, state: OK, details: { case: 'beforeProject', value: {} } },
    ],
  ])("couldn't check, for %s", (_, check) => {
    expect(one(check)).toEqual({ kind: check.kind, mark: 'unknown', text: "Couldn't check this time." })
  })

  it('says when an old SDK was last seen, and what to update to', () => {
    expect(one(oldSdk)).toMatchObject({ lastSeen: new Date('2026-12-22T16:06:00Z'), fixedIn: '0.0.4' })
  })

  it("splits each place into outside addresses and the site's own", () => {
    expect(one(emails)?.places).toEqual([
      { kind: PROPERTY, name: 'email', external: 38, own: 0, lastSeen: new Date('2026-12-22T13:10:00Z') },
      { kind: CLICK_TEXT, name: '', external: 6, own: 14, lastSeen: new Date('2026-12-20T09:00:00Z') },
      { kind: URL, name: '', external: 0, own: 9, lastSeen: undefined },
    ])
  })

  // Past 50,000 both counts are estimates, so the smaller can come out larger.
  it("never counts fewer than no addresses of the site's own", () => {
    const place = { kind: URL, addressCount: 60_000n, externalAddressCount: 60_400n }
    expect(one(emailCheck(WARN, place))?.places?.[0]).toMatchObject({ external: 60_400, own: 0 })
  })

  it('leaves no space after a full stop in Chinese, which brings its own', () => {
    speak('zh')
    const both = clocksCheck(INFO, 196n, { checkedEventCount: 80_000n, futureEventCount: 16n })
    expect(one(both)?.text).toMatch(/。[^\s。]+。$/)
  })
})

describe('repeated page views', () => {
  const site = (change: Parameters<typeof repeatsCheck>[1]) =>
    one(repeatsCheck(WARN, { ...oldSite, ...change }))?.repeats?.sites[0]

  it('lists the sites, whether an update helps, and to which version', () => {
    expect(one(repeatsCheck(WARN, oldSite, updatedSite, otherSite))).toMatchObject({
      lastSeen: new Date('2026-12-22T16:06:00Z'),
      repeats: {
        sites: [
          { host: 'help.example.com', tenths: 7, days: 7, version: '0.1.11', old: true },
          { host: 'shop.example.com', tenths: 2, days: 7, version: '0.1.17', old: false },
          { host: 'blog.example.com', tenths: 1, days: 7, version: '', old: false },
        ],
        more: false,
        fixedIn: '0.1.16',
      },
    })
  })

  it.each<[views: bigint, repeated: bigint, tenths: number]>([
    [1_000n, 100n, 1],
    [1_000n, 149n, 1],
    [1_000n, 150n, 2],
    [1_000n, 940n, 9],
    // Never all of them, since a visit's first repeats none.
    [1_000n, 990n, 9],
  ])('says of %i page views with %i repeats that %i in 10 are', (pageViewCount, repeatCount, tenths) => {
    expect(site({ pageViewCount, repeatCount })?.tenths).toBe(tenths)
  })

  // The server starts at a midnight in the project's zone.
  it.each<[name: string, zone: string, start: string, end: string, days: number]>([
    ['a week that ends half an hour into its last day', 'UTC', '2026-12-16T00:00:00Z', '2026-12-22T00:30:00Z', 7],
    ['a week that ends late on its last day', 'UTC', '2026-12-16T00:00:00Z', '2026-12-22T23:50:00Z', 7],
    ["a week in the project's zone, at 00:30", KOLKATA, '2026-12-15T18:30:00Z', '2026-12-21T19:00:00Z', 7],
    ['a week in which the clocks go back, at 00:30', BERLIN, '2026-10-21T22:00:00Z', '2026-10-27T23:30:00Z', 7],
    ['a week in which the clocks go back, at 23:50', BERLIN, '2026-10-21T22:00:00Z', '2026-10-28T22:50:00Z', 7],
    ['a week in which the clocks go forward, at 00:30', BERLIN, '2026-03-25T23:00:00Z', '2026-03-31T22:30:00Z', 7],
    ['a week in which the clocks go forward, at 23:50', BERLIN, '2026-03-25T23:00:00Z', '2026-04-01T21:50:00Z', 7],
    ['19 days', 'UTC', '2026-12-04T00:00:00Z', '2026-12-22T16:10:00Z', 19],
    [
      'the whole window, which starts in the middle of a day',
      'UTC',
      '2026-11-22T16:10:00Z',
      '2026-12-22T16:10:00Z',
      30,
    ],
  ])('counts the days of %s', (_, zone, start, end, days) => {
    const check = repeatsCheck(WARN, { ...oldSite, startTime: at(start) })
    const month = new Date(Date.parse(end) - 30 * 86_400_000).toISOString()
    const health = readHealth({ ...answer(check), startTime: at(month), endTime: at(end) }, zone, new Date(end))
    expect(health.findings.find(({ kind }) => kind === REPEATED_PAGE_VIEWS)?.repeats?.sites[0].days).toBe(days)
  })

  it.each<[listed: number, more: boolean]>([
    [19, false],
    [20, true],
  ])('with %i sites, says there may be more: %s', (listed, more) => {
    expect(one(repeatsCheck(WARN, ...Array(listed).fill(oldSite)))?.repeats?.more).toBe(more)
  })
})

describe('other names than Pug has', () => {
  it('groups them by what to do', () => {
    expect(one(otherNames)?.names).toEqual({
      instead: [
        { name: 'Sign-Up', own: 'signup', lastSeen: new Date('2026-12-19T16:00:00Z') },
        { name: 'ProductID', own: 'productId', on: 'add_to_cart', lastSeen: new Date('2026-12-15T10:00:00Z') },
      ],
      drop: [{ name: 'pageview', own: 'page_view', lastSeen: new Date('2026-12-22T14:00:00Z') }],
      look: [{ name: 'order_completed', own: 'purchase', lastSeen: new Date('2026-12-21T16:00:00Z') }],
      more: false,
    })
  })

  const event = { eventKind: 'sign_up', wellKnownEventKind: 'signup' }
  const property = { eventKind: 'add_to_cart', name: 'ProductID', wellKnownName: 'productId' }
  it.each<[events: number, properties: number, more: boolean]>([
    [19, 19, false],
    [20, 0, true],
    [0, 20, true],
  ])('with %i events and %i properties, says there may be more: %s', (events, properties, more) => {
    const check = namesCheck(Array(events).fill(event), Array(properties).fill(property))
    expect(one(check)?.names?.more).toBe(more)
  })
})

describe('events that stopped', () => {
  it('lists each with how many people sent it and when it was last seen', () => {
    expect(one(stopped)?.stopped).toEqual({
      events: [
        { name: 'scroll', people: 5_000, bySdk: true, lastSeen: new Date('2026-12-15T10:00:00Z') },
        { name: 'Sign up', people: 60, bySdk: false, lastSeen: new Date('2026-12-19T16:00:00Z') },
        { name: 'form_start', people: 20, bySdk: true, lastSeen: new Date('2026-12-15T09:00:00Z') },
      ],
      more: false,
    })
  })

  it('says when there are more than it lists', () => {
    expect(one(stoppedCheck([{ eventKind: 'scroll', visitorCount: 60n }], 2n))?.stopped?.more).toBe(true)
  })
})

describe('the top line', () => {
  const WINDOW = 'Pug checked the last 30 days of events.'
  const AGES = `${WINDOW} After a fix, a warning stays until the old events age out.`
  const SEEN = `${AGES} "Last seen" shows whether new ones still arrive.`

  const top = (...checks: Check[]) => {
    const { title, note } = readHealth(answer(...checks), 'UTC', NOW)
    return [title, note]
  }
  const kindsIn = (health: GetTrackingHealthResponse) => readHealth(health, 'UTC', NOW).findings.map(({ kind }) => kind)

  it.each<[name: string, checks: Check[], title: string, note: string]>([
    ['two warnings', [oldSdk, emails], '2 things to fix', SEEN],
    ['repeated page views', [repeats], '1 thing to fix', SEEN],
    ['a warning on event times, which has no "Last seen"', [badDay], '1 thing to fix', AGES],
    ['a warning beside a check that failed', [oldSdk, failed(CLOCKS_AHEAD)], '1 thing to fix', SEEN],
    ["a warning beside a note Pug can't judge", [badDay, oneEmail], '1 thing to fix', AGES],
    ["two notes Pug can't judge", [oneEmail, manyAhead], '2 things to look at', WINDOW],
    ['one of them', [oneEmail], '1 thing to look at', WINDOW],
    ['events that stopped', [stopped], '1 thing to look at', WINDOW],
    ['no event to judge', [noneToJudge], 'Nothing to fix', WINDOW],
    ["repeated page views that an update doesn't end", [repeatsCheck(INFO, otherSite)], '1 thing to look at', WINDOW],
    ['too few page views', [fewPageViews], 'Nothing to fix', WINDOW],
    ['a check that failed', [failed(CLOCKS_AHEAD)], 'Nothing to fix in what Pug could check', WINDOW],
    ['a plain note', [fewAhead], 'Nothing to fix', WINDOW],
    ['other names than Pug has', [otherNames], 'Nothing to fix', WINDOW],
    ['nothing', [], 'Nothing to fix', WINDOW],
  ])('for %s', (_, checks, title, note) => {
    expect(top(...checks)).toEqual([title, note])
  })

  it('says there were no events, and drops the rows about them', () => {
    expect(readHealth(answer(noEvents, noPageViews), 'UTC', NOW)).toEqual({
      title: 'No events in the last 30 days',
      note: "There's nothing to check until this project sends some.",
      findings: [],
    })
  })

  it("drops the row that can't tell yet as well, which says less", () => {
    expect(kindsIn(answer(noEvents, noneToJudge))).toEqual([])
  })

  it('keeps the events that stopped before the visits did', () => {
    expect(kindsIn(answer(noEvents, stopped))).toEqual([STOPPED_EVENTS])
  })

  it.each<[name: string, check: Check]>([
    ['found some, as after an import', beforeCheck(2_480n)],
    ['failed', failed(BEFORE_PROJECT)],
  ])('keeps the row about earlier events when that check %s, and says there is nothing else', (_, check) => {
    expect(top(noEvents, check)).toEqual([
      'No events in the last 30 days',
      "There's nothing else to check until this project sends some.",
    ])
    expect(kindsIn(answer(noEvents, check))).toEqual([BEFORE_PROJECT])
  })

  it('does not say there were no events when a check failed', () => {
    const health = answer(noEvents, failed(OLD_BROWSER_SDK))
    expect(readHealth(health, 'UTC', NOW).title).toBe('Nothing to fix in what Pug could check')
    expect(kindsIn(health)).toHaveLength(7)
  })

  it('nor when some are dated in the future', () => {
    const health = answer(clocksCheck(INFO, 16n, { futureEventCount: 16n }))
    expect(readHealth(health, 'UTC', NOW).title).toBe('Nothing to fix')
    expect(kindsIn(health)).toHaveLength(7)
  })

  it('takes the length of the window from the answer', () => {
    const week = (...checks: Check[]) => ({ ...answer(...checks), startTime: at('2026-12-15T16:10:00Z') })
    expect(readHealth(week(), 'UTC', NOW).note).toBe('Pug checked the last 7 days of events.')
    expect(readHealth(week(noEvents), 'UTC', NOW).title).toBe('No events in the last 7 days')
  })

  it("keeps its own order, whatever the answer's", () => {
    const health = answer()
    expect(kindsIn({ ...health, checks: health.checks.toReversed() })).toEqual([
      OLD_BROWSER_SDK,
      REPEATED_PAGE_VIEWS,
      EMAIL_ADDRESSES,
      CLOCKS_AHEAD,
      NONSTANDARD_NAMES,
      STOPPED_EVENTS,
      BEFORE_PROJECT,
    ])
  })

  const unknownKinds = [0, 9].map(kind => create(TrackingCheckSchema, { kind, state: WARN, eventCount: 3n }))

  it('leaves out a check it does not know, and one that is missing', () => {
    const health = answer()
    const checks = [...health.checks.filter(({ kind }) => kind !== CLOCKS_AHEAD), ...unknownKinds]
    expect(readHealth({ ...health, checks }, 'UTC', NOW)).toMatchObject({ title: 'Nothing to fix', note: WINDOW })
    expect(kindsIn({ ...health, checks })).toEqual([
      OLD_BROWSER_SDK,
      REPEATED_PAGE_VIEWS,
      EMAIL_ADDRESSES,
      NONSTANDARD_NAMES,
      STOPPED_EVENTS,
      BEFORE_PROJECT,
    ])
  })

  it.each<[name: string, change: Partial<GetTrackingHealthResponse>]>([
    ['no check it knows', { checks: unknownKinds }],
    ['no start', { startTime: undefined }],
    ['no end', { endTime: undefined }],
  ])('throws on an answer with %s', (_, change) => {
    expect(() => readHealth({ ...answer(), ...change }, 'UTC', NOW)).toThrow('tracking health')
  })
})
