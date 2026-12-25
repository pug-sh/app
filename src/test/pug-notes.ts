import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  AnnotationSchema,
  ContentLaunchDetailsSchema,
  Origin,
  ReleaseDetailsSchema,
  TrafficGapDetailsSchema,
  TrafficSourceDetailsSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'

// Notes of the kinds pug writes, as the server sends them. Every site and count a test gives them is made up.

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const at = (time: string, afterMs = 0) => timestampFromDate(new Date(new Date(time).getTime() + afterMs))

// What a surge's visitors did next, as pug counted it: did of them took a next step, and pending still have time to.
// counted is 0 where the count failed, and usualDid how many of the site's visitors took one before the surge.
interface Outcome {
  did: number
  counted?: number
  pending?: number
  usualDid?: number
}

// A site that sent far more visitors than usual, over a day from start unless fields say otherwise. Without an outcome
// pug wrote it before it counted what visitors did next.
export const surgeNote = (
  referrerDomain: string,
  visitors: number,
  outcome?: Outcome,
  { start = '2026-11-04T00:00:00Z', details, ...fields }: SurgeRest = {},
) =>
  create(AnnotationSchema, {
    id: `id-${referrerDomain}`,
    text: `${visitors} visitors from ${referrerDomain}.`,
    origin: Origin.TRAFFIC_SOURCE,
    category: Category.TRAFFIC,
    startTime: at(start),
    endTime: at(start, DAY_MS),
    details: {
      case: 'trafficSource',
      value: create(TrafficSourceDetailsSchema, {
        referrerDomain,
        visitorCount: BigInt(visitors),
        dayCount: 1,
        outcome: outcome && {
          visitorCount: BigInt(outcome.counted ?? visitors),
          nextStepVisitorCount: BigInt(outcome.did),
          usualVisitorCount: 200n,
          usualNextStepVisitorCount: BigInt(outcome.usualDid ?? 10),
          pendingVisitorCount: BigInt(outcome.pending ?? 0),
        },
        ...details,
      }),
    },
    ...fields,
  })

// What a surge's visitors did about one of the project's goals. Without did, pug couldn't tell.
interface GoalCount {
  name: string
  id?: string
  // Another once the goal has changed.
  etag?: string
  did?: number
  pending?: number
}

const outcomes = (goals: GoalCount[]) =>
  goals.map(({ name, id = name, etag = '1', did, pending = 0 }) => ({
    goalId: id,
    goalEtag: etag,
    displayName: name,
    ...(did === undefined ? {} : { visitorCount: BigInt(did), pendingVisitorCount: BigInt(pending) }),
  }))

// A surge from after the project set goals, which take the place of a next step.
export const goalSurgeNote = (referrerDomain: string, visitors: number, goals: GoalCount[], rest: SurgeRest = {}) =>
  surgeNote(referrerDomain, visitors, undefined, {
    ...rest,
    details: {
      outcome: { visitorCount: BigInt(visitors), goals: outcomes(goals) },
      ...rest.details,
    },
  })

// Content that was new in an app, first opened at 08:42 of the day it drew the most visitors. That day starts at start
// and is over, unless fields say otherwise.
export const contentNote = (
  displayName: string,
  visitors: number,
  goals: GoalCount[] = [],
  { start = '2026-12-16T00:00:00Z', details, ...fields }: ContentRest = {},
) =>
  create(AnnotationSchema, {
    id: `id-${displayName}`,
    text: `New content "${displayName}" drew ${visitors} visitors.`,
    origin: Origin.CONTENT_LAUNCH,
    category: Category.TRAFFIC,
    emoji: String.fromCodePoint(0x1f680),
    startTime: at(start, 8.5 * HOUR_MS),
    endTime: at(start, DAY_MS),
    details: {
      case: 'contentLaunch',
      value: create(ContentLaunchDetailsSchema, {
        idProperty: 'content_id',
        contentId: '73104',
        displayName,
        firstEventTime: at(start, 8.7 * HOUR_MS),
        peakDayVisitorCount: BigInt(visitors),
        peakDayStartTime: at(start),
        peakDayAppVisitorCount: 3870n,
        usualDailyVisitorCount: 3650n,
        peakDayOtherLaunchCount: 0n,
        goals: outcomes(goals),
        ...details,
      }),
    },
    ...fields,
  })

// Omit makes one shape of the two that create takes, and only a message has a $typeName.
type Fields = Omit<MessageInitShape<typeof AnnotationSchema>, 'details' | '$typeName'>
type SurgeDetails = Omit<MessageInitShape<typeof TrafficSourceDetailsSchema>, '$typeName'>
type SurgeRest = Fields & { start?: string; details?: SurgeDetails }
type ContentDetails = Omit<MessageInitShape<typeof ContentLaunchDetailsSchema>, '$typeName'>
type ContentRest = Fields & { start?: string; details?: ContentDetails }

// Visitors who fell far below the usual number a day: first in the first 24 hours, second in the next.
export const dropNote = (first: number, second: number, usual: number, start = '2026-12-01T00:00:00Z') =>
  create(AnnotationSchema, {
    id: 'id-drop',
    text: `Visitors fell to ${first} and ${second} in two days, usually about ${usual} a day. Tracking may have stopped.`,
    origin: Origin.TRAFFIC_GAP,
    category: Category.DATA,
    startTime: at(start),
    endTime: at(start, 2 * DAY_MS),
    details: {
      case: 'trafficGap',
      value: create(TrafficGapDetailsSchema, {
        usualDailyVisitorCount: BigInt(usual),
        firstWindowVisitorCount: BigInt(first),
        secondWindowVisitorCount: BigInt(second),
        visitorCount: BigInt(first + second),
      }),
    },
  })

type Release = MessageInitShape<typeof ReleaseDetailsSchema>['target']
const releaseNote = (
  text: string,
  target: Release,
  { start = '2026-12-03T08:57:00Z', ...fields }: Fields & { start?: string },
) =>
  create(AnnotationSchema, {
    id: 'id-release',
    text,
    origin: Origin.RELEASE,
    category: Category.RELEASE,
    emoji: String.fromCodePoint(0x1f4e6),
    startTime: at(start),
    endTime: at(start, 15 * MINUTE_MS),
    details: { case: 'release', value: create(ReleaseDetailsSchema, { target }) },
    ...fields,
  })

// A site's new versions, which pug saw within a quarter of an hour from start unless fields say otherwise.
export const siteReleaseNote = (hostname: string, versions = 1, fields: Parameters<typeof releaseNote>[2] = {}) =>
  releaseNote(
    `${versions} new versions of ${hostname}.`,
    { case: 'website', value: { hostname, versionCount: BigInt(versions) } },
    fields,
  )

// An app's new version: how many of each system's people had it, of how many.
export const appReleaseNote = (
  version: string,
  systems: Record<string, [people: number, of: number]>,
  fields: Parameters<typeof releaseNote>[2] = {},
) =>
  releaseNote(
    `Version ${version}.`,
    {
      case: 'app',
      value: {
        version,
        platforms: Object.entries(systems).map(([platform, [people, of]]) => ({
          platform,
          releaseTime: at(fields.start ?? '2026-12-03T08:57:00Z', 15 * MINUTE_MS),
          visitorCount: BigInt(people),
          platformVisitorCount: BigInt(of),
        })),
      },
    },
    fields,
  )
