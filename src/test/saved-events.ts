import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { savedKind } from '@/lib/saved-events'

const is = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })

/** One name for a view of /welcome and an account_created. */
export const SIGNED_UP = create(SavedEventSchema, {
  id: 'd5l0a1b2c3d4e5f6g7h8',
  displayName: 'Signed up',
  events: [{ kind: 'page_view', filters: [is('$pathname', '/welcome')] }, { kind: 'account_created' }],
  etag: '1',
})

/** One name for two events that are only to come. */
export const TRACKED = create(SavedEventSchema, {
  id: 'd5l0a1b2c3d4e5f6g7hc',
  displayName: 'Tracked an order',
  events: [{ kind: 'order_tracked' }, { kind: 'parcel_opened' }],
  etag: '1',
})

/** One that was deleted, of which the server keeps the name. */
export const OLD_TRIAL = create(SavedEventSchema, {
  id: 'd5l0a1b2c3d4e5f6g7h9',
  displayName: 'Trial started',
  deleteTime: timestampFromDate(new Date('2026-12-30T12:00:00Z')),
})

/** One of requests that only crawlers send. */
export const READ_BY_AI = create(SavedEventSchema, {
  id: 'd5l0a1b2c3d4e5f6g7hd',
  displayName: 'Read by an assistant',
  events: [{ kind: 'crawler_request', filters: [is('$crawler_category', 'assistant')] }],
  etag: '1',
})

/** One that people do, and crawlers too. */
export const READ = create(SavedEventSchema, {
  id: 'd5l0a1b2c3d4e5f6g7he',
  displayName: 'Read the guide',
  events: [{ kind: 'page_view', filters: [is('$pathname', '/guide')] }, { kind: 'crawler_request' }],
  etag: '1',
})

/** What a chart of each has as its event. */
export const SIGNED_UP_KIND = savedKind(SIGNED_UP)
export const READ_BY_AI_KIND = savedKind(READ_BY_AI)
export const READ_KIND = savedKind(READ)
export const OLD_TRIAL_KIND = savedKind(OLD_TRIAL)
export const TRACKED_KIND = savedKind(TRACKED)
