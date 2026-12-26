import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  type PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { holdsEmail } from './email'
import { resolveKind } from './event-aliases'
import { QUERY_LIMITS } from './query-limits'
import { structGet } from './struct'

type Filter = MessageInitShape<typeof PropertyFilterSchema>
type Listed = Pick<ActivityEvent, 'kind' | 'autoProperties' | 'customProperties'>

// Whether a value says anything, a filter has room for it, and it isn't about one person, as an account button with their
// email address is. The server counts characters, of which an emoji is one.
const fits = (value: string) =>
  value.trim() !== '' && [...value].length <= (QUERY_LIMITS.valueLength ?? Infinity) && !holdsEmail(value)

// A page's path without a slash at its end and with one, since both are one page. The home page is only a slash.
const pageForms = (path: string) => {
  const bare = path.replace(/\/$/, '')
  return bare ? [bare, `${bare}/`] : ['/']
}

const onPage = (path: string): Filter => ({
  property: '$pathname',
  source: PropertySource.AUTO,
  operator: FilterOperator.IN,
  values: pageForms(path).filter(fits),
})

const isSent = (property: string, value: string): Filter => ({
  property,
  source: PropertySource.CUSTOM,
  operator: FilterOperator.EQUALS,
  value,
})

const onButton = (text: string) => isSent('text', text)

// The SDKs send the first one. Where an event has both, that is the one the app shows.
const SCREEN_KEYS = ['screenName', 'screen_name']

// What tells an event from the others of its kind, if anything does.
const whichOne = ({ kind, autoProperties, customProperties }: Listed) => {
  switch (resolveKind(kind)) {
    case 'page_view': {
      const path = structGet(autoProperties, '$pathname')
      return path && fits(path) ? onPage(path) : undefined
    }
    case 'click': {
      const text = structGet(customProperties, 'text')
      return text && fits(text) ? onButton(text) : undefined
    }
    case 'screen_view': {
      const key = SCREEN_KEYS.find(each => structGet(customProperties, each))
      const name = key && structGet(customProperties, key)
      return name && fits(name) ? isSent(key, name) : undefined
    }
    default:
      return undefined
  }
}

/**
 * A listed event as what somebody did: a view of that page, a click on that button or a view of that screen. Any other
 * is its kind alone, and so is one of these that doesn't say which, or says it in more than a filter takes or with an
 * email address.
 */
export const listedEvent = (event: Listed): EventFilter => {
  const which = whichOne(event)
  return create(EventFilterSchema, { kind: event.kind, filters: which ? [which] : [] })
}
