import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
  type ClocksAheadDetailsSchema,
  type EmailAddressPlaceSchema,
  GetTrackingHealthResponseSchema,
  TrackingCheckKind,
  type TrackingCheckSchema,
  TrackingCheckState,
} from '@/api/genproto/dashboard/trackinghealth/v1/tracking_health_pb'

const { OLD_BROWSER_SDK, EMAIL_ADDRESSES, CLOCKS_AHEAD, BEFORE_PROJECT } = TrackingCheckKind
const { OK, INFO, WARN, UNKNOWN } = TrackingCheckState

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
]

// What the server sends when all is fine, but for the checks passed in, each in the place of its kind.
export const answer = (...changed: Check[]) =>
  create(GetTrackingHealthResponseSchema, {
    startTime: at('2026-11-22T06:00:00Z'),
    endTime: at('2026-12-22T06:00:00Z'),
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
