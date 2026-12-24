import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { msg } from '@lingui/core/macro'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { CreateRequestSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { filterViolation } from '@/components/event-filters/filter-validation'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { maxLength } from '@/lib/query-limits'

// What someone picks as a goal. A page and a button are ready-made events, the same ones the server suggests.
export type GoalChoice =
  { type: 'page'; path: string } | { type: 'button'; text: string } | { type: 'event'; entry: EventFilterEntry }

export type GoalType = GoalChoice['type']

export const TYPE_LABELS = { page: msg`Page`, button: msg`Button`, event: msg`Event` }

// A page's path without a slash at its end and with one, since both are one page. The home page is only a slash.
const pageForms = (path: string) => {
  const bare = path.replace(/\/+$/, '')
  return bare ? [bare, `${bare}/`] : ['/']
}

export const pagePath = (path: string) => pageForms(path)[0]

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

// What someone typed, written the way pug stores it, or it would count nobody: a page by its decoded path, whatever
// address it was pasted in, and a button's text without spare spaces. What the project has sent is written so already.
export const asStored = {
  page: (typed: string) => {
    const address = typed.trim()
    const path = address.replace(/^https?:\/\/[^/?#]*/i, '').replace(/[?#].*$/, '')
    return address && pagePath(`/${decoded(path).replace(/^\/+/, '')}`)
  },
  button: (typed: string) => typed.replace(/\s+/g, ' ').trim(),
}

export const eventOf = (choice: GoalChoice): MessageInitShape<typeof EventFilterSchema> => {
  switch (choice.type) {
    case 'page': {
      const values = pageForms(choice.path)
      return {
        kind: 'page_view',
        filters: [{ property: '$pathname', source: PropertySource.AUTO, operator: FilterOperator.IN, values }],
      }
    }
    case 'button':
      return {
        kind: 'click',
        filters: [
          { property: 'text', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: choice.text },
        ],
      }
    case 'event':
      return { kind: choice.entry.kind, filters: toProtoFilters(choice.entry.filters) }
  }
}

// What an event matches. The server reads a field that was left out as an empty one, and a source only to tell what a
// person is from what an event holds.
const matched = ({ kind, filters }: EventFilter) =>
  JSON.stringify([
    kind,
    filters.map(({ property, source, operator, value, values }) => [
      property,
      source === PropertySource.PROFILE,
      operator,
      value,
      values,
    ]),
  ])

// Whether two events match the same, however each was written.
export const sameEvent = (a?: EventFilter, b?: EventFilter) => !!a && !!b && matched(a) === matched(b)

// A goal reads as a page or a button only when that is all its event says. Any other shows as an event with its
// filters, so that saving it again drops none.
export const choiceOf = (event: EventFilter): GoalChoice => {
  if (event.filters.length === 1) {
    const [{ value, values }] = event.filters
    const ready: GoalChoice =
      event.kind === 'click' ? { type: 'button', text: value } : { type: 'page', path: values[0] ?? '' }
    if (sameEvent(create(EventFilterSchema, eventOf(ready)), event)) return ready
  }
  return { type: 'event', entry: createEntry(event.kind, { filters: event.filters.map(fromProtoFilter) }) }
}

// Whether there is something to count: a pick, with no filter left empty.
export const isComplete = (choice: GoalChoice) => {
  switch (choice.type) {
    case 'page':
      return choice.path.trim() !== ''
    case 'button':
      return choice.text.trim() !== ''
    case 'event':
      return choice.entry.kind !== '' && !choice.entry.filters.some(filter => filterViolation(filter))
  }
}

export const NAME_LENGTH = maxLength(CreateRequestSchema.field.displayName) ?? Infinity

// A name as the server cleans the ones it suggests: on one line, and cut by characters, of which an emoji is one.
export const cleanName = (name: string) => {
  const line = name
    .replace(/(?!\s)\p{Cc}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [...line].slice(0, NAME_LENGTH).join('').trim()
}

// What a goal is called until someone names it: what the server would call the same thing.
export const goalName = (choice: GoalChoice) => {
  if (choice.type === 'button') return cleanName(choice.text)
  if (choice.type === 'page') return choice.path.trim() && cleanName(pagePath(choice.path))
  const words = choice.entry.kind
    .split(/[_.-]+/)
    .join(' ')
    .trim()
  return cleanName(words.charAt(0).toUpperCase() + words.slice(1))
}
