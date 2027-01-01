import { create, type JsonObject } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { type ActivityEvent, ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'

export const T0 = Date.parse('2026-12-03T10:00:00Z')

let next = 0

// An event `s` seconds into a session: System properties (`$url`, `$referrer`) in `auto`, its own in `custom`.
export const ev = (s: number, kind: string, auto: JsonObject = {}, custom: JsonObject = {}) =>
  create(ActivityEventSchema, {
    eventId: `e${++next}`,
    kind,
    occurTime: timestampFromDate(new Date(T0 + s * 1000)),
    autoProperties: auto,
    customProperties: custom,
  })

// One that came without them: a push, a renewal, a tool list that an assistant asked for.
export const passive = (s: number, kind: string, auto: JsonObject = {}, custom: JsonObject = {}) => ({
  ...ev(s, kind, auto, custom),
  passive: true,
})

// The feed serves a session newest first.
export const feed = (...events: ActivityEvent[]) => events.toReversed()
