import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  EmailAddressPlaceKind,
  type GetTrackingHealthResponse,
  TrackingCheckKind,
  TrackingCheckSchema,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'
import {
  answer,
  at,
  beforeCheck,
  type Check,
  clocksCheck,
  emailCheck,
  failed,
  NOW,
  sdkCheck,
} from '@/test/tracking-health'
import { type Mark, readHealth } from './findings'

const { OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD, BEFORE_PROJECT } = TrackingCheckKind
const { UNSPECIFIED, OK, INFO, WARN } = TrackingCheckState
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

const KOLKATA = 'Asia/Kolkata'

const oldSdk = sdkCheck(9_260n, { '0.0.2': 9_114n, '0.0.1': 146n })
const emails = emailCheck(
  WARN,
  {
    kind: PROPERTY,
    name: 'email',
    addressCount: 38n,
    externalAddressCount: 38n,
    newestExternalAddressTime: at('2026-12-22T13:10:00Z'),
  },
  {
    kind: CLICK_TEXT,
    addressCount: 20n,
    externalAddressCount: 6n,
    newestExternalAddressTime: at('2026-12-20T09:00:00Z'),
  },
  { kind: URL, addressCount: 9n },
)
const oneEmail = emailCheck(INFO, { kind: PROPERTY, name: 'contact', addressCount: 1n, externalAddressCount: 1n })
const lateDay = { checkedEventCount: 80_000n, worstDayStartTime: at('2026-12-10T18:30:00Z'), worstDayShare: 0.18 }
const badDay = clocksCheck(WARN, 1_900n, lateDay)
const fewAhead = clocksCheck(INFO, 180n, { checkedEventCount: 80_000n })
const manyAhead = clocksCheck(INFO, 312n, { checkedEventCount: 488n })
const noEvents: Check = { kind: CLOCKS_AHEAD, state: OK, details: { case: 'clocksAhead', value: {} } }

const one = (check: Check, zone = 'UTC') =>
  readHealth(answer(check), zone, NOW).findings.find(({ kind }) => kind === check.kind)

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
      'a clock years ahead',
      clocksCheck(WARN, 1_900n, lateDay, '2031-01-03T03:42:00Z'),
      'warn',
      'On Dec 11, 18% of events were dated 5 minutes or more after they arrived, so some may count on the wrong hour or day. The latest is dated Jan 3, 2031, 09:12.',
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
      "180 events (0.2%) were dated 5 minutes or more after they arrived, and 16 more are dated in the future, as when a device's clock runs ahead.",
    ],
    [
      'one ahead and one in the future',
      clocksCheck(INFO, 2n, { checkedEventCount: 500n, futureEventCount: 1n }),
      'note',
      "1 event (0.2%) was dated 5 minutes or more after it arrived, and 1 more is dated in the future, as when a device's clock runs ahead.",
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
    ['a warning on event times, which has no "Last seen"', [badDay], '1 thing to fix', AGES],
    ['a warning beside a check that failed', [oldSdk, failed(CLOCKS_AHEAD)], '1 thing to fix', SEEN],
    ["a warning beside a note Pug can't judge", [badDay, oneEmail], '1 thing to fix', AGES],
    ["two notes Pug can't judge", [oneEmail, manyAhead], '2 things to look at', WINDOW],
    ['one of them', [oneEmail], '1 thing to look at', WINDOW],
    ['a check that failed', [failed(CLOCKS_AHEAD)], 'Nothing to fix in what Pug could check', WINDOW],
    ['a plain note', [fewAhead], 'Nothing to fix', WINDOW],
    ['nothing', [], 'Nothing to fix', WINDOW],
  ])('for %s', (_, checks, title, note) => {
    expect(top(...checks)).toEqual([title, note])
  })

  it('says there were no events, and drops the rows about them', () => {
    expect(readHealth(answer(noEvents), 'UTC', NOW)).toEqual({
      title: 'No events in the last 30 days',
      note: "There's nothing to check until this project sends some.",
      findings: [],
    })
  })

  it('keeps the row about earlier events after an import', () => {
    const imported = answer(noEvents, beforeCheck(2_480n))
    expect(readHealth(imported, 'UTC', NOW).title).toBe('No events in the last 30 days')
    expect(kindsIn(imported)).toEqual([BEFORE_PROJECT])
  })

  it('keeps that row when it could not be checked', () => {
    expect(kindsIn(answer(noEvents, failed(BEFORE_PROJECT)))).toEqual([BEFORE_PROJECT])
  })

  it('does not say there were no events when a check failed', () => {
    const health = answer(noEvents, failed(OLD_BROWSER_SDK))
    expect(readHealth(health, 'UTC', NOW).title).toBe('Nothing to fix in what Pug could check')
    expect(kindsIn(health)).toHaveLength(4)
  })

  it('nor when some are dated in the future', () => {
    const health = answer(clocksCheck(INFO, 16n, { futureEventCount: 16n }))
    expect(readHealth(health, 'UTC', NOW).title).toBe('Nothing to fix')
    expect(kindsIn(health)).toHaveLength(4)
  })

  it('takes the length of the window from the answer', () => {
    const week = (...checks: Check[]) => ({ ...answer(...checks), startTime: at('2026-12-15T06:00:00Z') })
    expect(readHealth(week(), 'UTC', NOW).note).toBe('Pug checked the last 7 days of events.')
    expect(readHealth(week(noEvents), 'UTC', NOW).title).toBe('No events in the last 7 days')
  })

  it("keeps the order of the four, whatever the answer's", () => {
    const health = answer()
    expect(kindsIn({ ...health, checks: health.checks.toReversed() })).toEqual([
      OLD_BROWSER_SDK,
      EMAIL_ADDRESSES,
      CLOCKS_AHEAD,
      BEFORE_PROJECT,
    ])
  })

  const unknownKinds = [0, 9].map(kind => create(TrackingCheckSchema, { kind, state: WARN, eventCount: 3n }))

  it('leaves out a check it does not know, and one that is missing', () => {
    const health = answer()
    const checks = [...health.checks.filter(({ kind }) => kind !== CLOCKS_AHEAD), ...unknownKinds]
    expect(readHealth({ ...health, checks }, 'UTC', NOW)).toMatchObject({ title: 'Nothing to fix', note: WINDOW })
    expect(kindsIn({ ...health, checks })).toEqual([OLD_BROWSER_SDK, EMAIL_ADDRESSES, BEFORE_PROJECT])
  })

  it.each<[name: string, change: Partial<GetTrackingHealthResponse>]>([
    ['no check it knows', { checks: unknownKinds }],
    ['no start', { startTime: undefined }],
    ['no end', { endTime: undefined }],
  ])('throws on an answer with %s', (_, change) => {
    expect(() => readHealth({ ...answer(), ...change }, 'UTC', NOW)).toThrow('tracking health')
  })
})
