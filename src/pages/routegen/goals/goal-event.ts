import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { msg } from '@lingui/core/macro'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { CreateRequestSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { filterViolation } from '@/components/event-filters/filter-validation'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import * as displayName from '@/lib/display-name'
import { aboutWhat, onButton, onPage, pageForms } from '@/lib/listed-event'
import { sameEvent } from './same-event'

// What someone picks as a goal. A page and a button are ready-made events, the same ones the server suggests.
export type GoalChoice =
  { type: 'page'; path: string } | { type: 'button'; text: string } | { type: 'event'; entry: EventFilterEntry }

export type GoalType = GoalChoice['type']

export const TYPE_LABELS = { page: msg`Page`, button: msg`Button`, event: msg`Event` }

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
    return address && pagePath(`/${decoded(path).replace(/^\/+|\/+$/g, '')}`)
  },
  button: (typed: string) => typed.replace(/\s+/g, ' ').trim(),
}

export const eventOf = (choice: GoalChoice): MessageInitShape<typeof EventFilterSchema> => {
  switch (choice.type) {
    case 'page':
      return { kind: 'page_view', filters: [onPage(choice.path)] }
    case 'button':
      return { kind: 'click', filters: [onButton(choice.text)] }
    case 'event':
      return { kind: choice.entry.kind, filters: toProtoFilters(choice.entry.filters) }
  }
}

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

const { displayName: NAME } = CreateRequestSchema.field
export const cutName = (name: string) => displayName.cutName(name, NAME)
export const cleanName = (name: string) => displayName.cleanName(name, NAME)

/** An event's own name, written as words. */
export const kindInWords = (kind: string) => {
  const words = kind
    .split(/[_.-]+/)
    .join(' ')
    .trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// What a goal is called until someone names it: what the server would call the same thing. An event about one page or
// screen goes by that, or they would all be called alike.
export const goalName = (choice: GoalChoice) => {
  if (choice.type === 'button') return cleanName(choice.text)
  if (choice.type === 'page') return choice.path.trim() && cleanName(pagePath(choice.path))
  const what = aboutWhat(create(EventFilterSchema, eventOf(choice)))
  return cleanName(what || kindInWords(choice.entry.kind))
}
