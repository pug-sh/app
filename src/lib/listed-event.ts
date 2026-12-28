import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  type PropertyFilter,
  type PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { holdsEmail } from './email'
import { resolveKind } from './event-aliases'
import { QUERY_LIMITS } from './query-limits'
import { structGet } from './struct'

type Filter = MessageInitShape<typeof PropertyFilterSchema>
type Listed = Pick<ActivityEvent, 'kind' | 'autoProperties' | 'customProperties'>

// Whether a filter has room for a value. The server counts characters, of which an emoji is one.
const hasRoom = (value: string) => [...value].length <= (QUERY_LIMITS.valueLength ?? Infinity)

// Whether a value says anything, a filter has room for it, and it isn't about one person, as an account button with
// their email address is.
const fits = (value: string) => value.trim() !== '' && hasRoom(value) && !holdsEmail(value)

// A page's path without a slash at its end and with one, since both are one page. The home page is only a slash.
export const pageForms = (path: string) => {
  const bare = path.replace(/\/$/, '')
  return bare ? [bare, `${bare}/`] : ['/']
}

// Also of a page that someone picked, so only its length keeps a form of it out.
export const onPage = (path: string): Filter => ({
  property: '$pathname',
  source: PropertySource.AUTO,
  operator: FilterOperator.IN,
  values: pageForms(path).filter(hasRoom),
})

const isSent = (property: string, value: string): Filter => ({
  property,
  source: PropertySource.CUSTOM,
  operator: FilterOperator.EQUALS,
  value,
})

export const onButton = (text: string) => isSent('text', text)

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

const TOLD_BY = new Map([
  ['page_view', ['$pathname']],
  ['click', ['text']],
  ['screen_view', SCREEN_KEYS],
])

/** Whether a page view, a click or a screen view says which one it was. Any other event has nothing to say there. */
export const saysWhich = (event: Listed) => !TOLD_BY.has(resolveKind(event.kind)) || !!whichOne(event)

/** Whether an event is every page view, every click or every screen view there is. Nearly everybody does one of them. */
export const isEveryViewOrClick = ({ kind, filters }: EventFilter) =>
  TOLD_BY.has(resolveKind(kind)) && filters.length === 0

/** The one value that all a filter lets in has, where it asks for one. A page's two forms are one page. */
export const onlyValue = ({ property, operator, value, values }: PropertyFilter) => {
  if (operator === FilterOperator.EQUALS) return value
  const nameOf = (each: string) => (property === '$pathname' ? pageForms(each)[0] : each)
  const all = operator === FilterOperator.IN ? values.map(nameOf) : []
  return new Set(all).size === 1 ? all[0] : undefined
}

/** The page, button or screen that an event is about, where that is all it says. */
export const aboutWhat = ({ kind, filters }: EventFilter) => {
  const [which, ...others] = filters
  if (!which || others.length > 0 || !TOLD_BY.get(resolveKind(kind))?.includes(which.property)) return undefined
  return onlyValue(which)
}
