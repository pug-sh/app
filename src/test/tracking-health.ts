import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import type {
  NonstandardEventNameSchema,
  NonstandardPropertyNameSchema,
  RepeatedPageViewSiteSchema,
} from '@/api/genproto/common/trackinghealth/v1/tracking_health_pb'
import {
  type ClocksAheadDetailsSchema,
  EmailAddressPlaceKind,
  type EmailAddressPlaceSchema,
  GetTrackingHealthResponseSchema,
  type StoppedEventSchema,
  TrackingCheckKind,
  type TrackingCheckSchema,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'

const {
  OLD_BROWSER_SDK,
  EMAIL_ADDRESSES,
  CLOCKS_AHEAD,
  BEFORE_PROJECT,
  STOPPED_EVENTS,
  NONSTANDARD_NAMES,
  REPEATED_PAGE_VIEWS,
} = TrackingCheckKind
const { OK, INFO, WARN, UNKNOWN } = TrackingCheckState
const { PROPERTY, CLICK_TEXT, URL } = EmailAddressPlaceKind

export type Check = MessageInitShape<typeof TrackingCheckSchema>

// When the tests read an answer.
export const NOW = new Date('2026-12-22T16:10:00Z')

export const at = (iso: string) => timestampFromDate(new Date(iso))

const FINE: Check[] = [
  { kind: OLD_BROWSER_SDK, state: OK, details: { case: 'oldBrowserSdk', value: { firstFixedVersion: '0.0.4' } } },
  { kind: EMAIL_ADDRESSES, state: OK, details: { case: 'emailAddresses', value: {} } },
  { kind: CLOCKS_AHEAD, state: OK, details: { case: 'clocksAhead', value: { checkedEventCount: 80_000n } } },
  {
    kind: BEFORE_PROJECT,
    state: OK,
    details: { case: 'beforeProject', value: { projectCreateTime: at('2026-09-02T10:00:00Z') } },
  },
  { kind: STOPPED_EVENTS, state: OK, details: { case: 'stoppedEvents', value: { judgedEventKindCount: 12n } } },
  { kind: NONSTANDARD_NAMES, state: OK, details: { case: 'nonstandardNames', value: {} } },
  {
    kind: REPEATED_PAGE_VIEWS,
    state: OK,
    details: {
      case: 'repeatedPageViews',
      value: { judgedSiteCount: 2n, pageViewCount: 40_000n, firstFixedVersion: '0.1.16' },
    },
  },
]

// What the server sends when all is fine, but for the checks passed in, each in the place of its kind.
export const answer = (...changed: Check[]) =>
  create(GetTrackingHealthResponseSchema, {
    startTime: at('2026-11-22T16:10:00Z'),
    endTime: at('2026-12-22T16:10:00Z'),
    checks: FINE.map(check => changed.find(({ kind }) => kind === check.kind) ?? check),
  })

export const failed = (kind: TrackingCheckKind): Check => ({ kind, state: UNKNOWN })

export const sdkCheck = (eventCount: bigint, versions: Record<string, bigint>): Check => ({
  kind: OLD_BROWSER_SDK,
  state: WARN,
  eventCount,
  oldestEventTime: at('2026-11-23T08:00:00Z'),
  newestEventTime: at('2026-12-22T16:06:00Z'),
  details: {
    case: 'oldBrowserSdk',
    value: {
      firstFixedVersion: '0.0.4',
      versions: Object.entries(versions).map(([version, count]) => ({ version, eventCount: count })),
    },
  },
})

// Its newest event is one at the site's own domain, a minute old, which no place's date may take.
export const emailCheck = (
  state: TrackingCheckState,
  ...places: MessageInitShape<typeof EmailAddressPlaceSchema>[]
): Check => ({
  kind: EMAIL_ADDRESSES,
  state,
  eventCount: 120n,
  oldestEventTime: at('2026-11-23T08:00:00Z'),
  newestEventTime: at('2026-12-22T16:09:00Z'),
  details: { case: 'emailAddresses', value: { places } },
})

export const clocksCheck = (
  state: TrackingCheckState,
  eventCount: bigint,
  details: MessageInitShape<typeof ClocksAheadDetailsSchema>,
  newest = '2026-12-22T16:10:00Z',
): Check => ({
  kind: CLOCKS_AHEAD,
  state,
  eventCount,
  oldestEventTime: at('2026-11-23T08:00:00Z'),
  newestEventTime: at(newest),
  details: { case: 'clocksAhead', value: details },
})

export const beforeCheck = (eventCount: bigint): Check => ({
  kind: BEFORE_PROJECT,
  state: INFO,
  eventCount,
  oldestEventTime: at('2025-02-08T12:00:00Z'),
  newestEventTime: at('2026-09-01T12:00:00Z'),
  details: { case: 'beforeProject', value: { projectCreateTime: at('2026-09-02T10:00:00Z') } },
})

// The server lists 20 at most, and counts them all.
export const stoppedCheck = (
  events: MessageInitShape<typeof StoppedEventSchema>[],
  stoppedEventKindCount = BigInt(events.length),
): Check => ({
  kind: STOPPED_EVENTS,
  state: INFO,
  details: { case: 'stoppedEvents', value: { events, stoppedEventKindCount, judgedEventKindCount: 40n } },
})

export const oldSdk = sdkCheck(9_260n, { '0.0.2': 9_114n, '0.0.1': 146n })

export const emails = emailCheck(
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
export const oneEmail = emailCheck(INFO, {
  kind: PROPERTY,
  name: 'contact',
  addressCount: 1n,
  externalAddressCount: 1n,
  newestExternalAddressTime: at('2026-12-17T09:00:00Z'),
})

// The day starts at midnight in Asia/Kolkata, on the evening before in UTC.
export const LATE_DAY = {
  checkedEventCount: 80_000n,
  worstDayStartTime: at('2026-12-10T18:30:00Z'),
  worstDayShare: 0.18,
}
export const badDay = clocksCheck(WARN, 1_900n, LATE_DAY)
export const fewAhead = clocksCheck(INFO, 180n, { checkedEventCount: 80_000n })
export const manyAhead = clocksCheck(INFO, 312n, { checkedEventCount: 488n })
export const noEvents: Check = { kind: CLOCKS_AHEAD, state: OK, details: { case: 'clocksAhead', value: {} } }

export const stopped = stoppedCheck([
  { eventKind: 'scroll', visitorCount: 5_000n, lastEventTime: at('2026-12-15T10:00:00Z'), autoCaptured: true },
  { eventKind: 'Sign up', visitorCount: 60n, lastEventTime: at('2026-12-19T16:00:00Z') },
  { eventKind: 'form_start', visitorCount: 20n, lastEventTime: at('2026-12-15T09:00:00Z'), autoCaptured: true },
])
export const noneToJudge: Check = {
  kind: STOPPED_EVENTS,
  state: OK,
  details: { case: 'stoppedEvents', value: {} },
}

// The server lists 20 of each at most.
export const namesCheck = (
  events: MessageInitShape<typeof NonstandardEventNameSchema>[],
  properties: MessageInitShape<typeof NonstandardPropertyNameSchema>[] = [],
): Check => ({
  kind: NONSTANDARD_NAMES,
  state: INFO,
  details: { case: 'nonstandardNames', value: { events, properties } },
})

export const otherNames = namesCheck(
  [
    {
      eventKind: 'pageview',
      wellKnownEventKind: 'page_view',
      eventCount: 9_000n,
      visitorCount: 800n,
      wellKnownEventCount: 9_100n,
      duplicate: true,
      lastEventTime: at('2026-12-22T14:00:00Z'),
    },
    {
      eventKind: 'order_completed',
      wellKnownEventKind: 'purchase',
      eventCount: 60n,
      visitorCount: 50n,
      wellKnownEventCount: 40n,
      lastEventTime: at('2026-12-21T16:00:00Z'),
    },
    {
      eventKind: 'Sign-Up',
      wellKnownEventKind: 'signup',
      eventCount: 30n,
      visitorCount: 30n,
      lastEventTime: at('2026-12-19T16:00:00Z'),
    },
  ],
  [
    {
      eventKind: 'add_to_cart',
      name: 'ProductID',
      wellKnownName: 'productId',
      lastEventTime: at('2026-12-15T10:00:00Z'),
    },
  ],
)

type RepeatingSite = MessageInitShape<typeof RepeatedPageViewSiteSchema>

// The last 7 days in UTC, today included.
const WEEK = at('2026-12-16T00:00:00Z')

export const repeatsCheck = (state: TrackingCheckState, ...sites: RepeatingSite[]): Check => ({
  kind: REPEATED_PAGE_VIEWS,
  state,
  eventCount: 1_000n,
  oldestEventTime: at('2026-12-16T08:00:00Z'),
  newestEventTime: at('2026-12-22T16:06:00Z'),
  details: {
    case: 'repeatedPageViews',
    value: {
      sites: sites.map(site => ({ pageViewCount: 1_000n, startTime: WEEK, ...site })),
      judgedSiteCount: BigInt(sites.length + 1),
      pageViewCount: 40_000n,
      firstFixedVersion: '0.1.16',
    },
  },
})

// Its browser SDK repeats page views by itself.
export const oldSite = {
  hostname: 'help.example.com',
  repeatCount: 710n,
  browserSdkVersion: '0.1.11',
  beforeFixedVersion: true,
}
// Its browser SDK doesn't.
export const updatedSite = { hostname: 'shop.example.com', repeatCount: 180n, browserSdkVersion: '0.1.17' }
// Something else sent the repeats.
export const otherSite = { hostname: 'blog.example.com', repeatCount: 100n }

export const repeats = repeatsCheck(WARN, oldSite)
export const noPageViews: Check = {
  kind: REPEATED_PAGE_VIEWS,
  state: OK,
  details: { case: 'repeatedPageViews', value: { firstFixedVersion: '0.1.16' } },
}
export const fewPageViews: Check = {
  kind: REPEATED_PAGE_VIEWS,
  state: OK,
  details: { case: 'repeatedPageViews', value: { pageViewCount: 49n, firstFixedVersion: '0.1.16' } },
}
