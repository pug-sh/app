import { Trans } from '@lingui/react/macro'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Idea } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { TwemojiText } from '@/components/twemoji-img'
import { filterLabel } from '@/lib/chart-query-label'
import { resolveKind } from '@/lib/event-aliases'
import { nameComma } from '@/lib/intl'
import { i18n } from '@/lib/language'
import { aboutWhat, onlyValue } from '@/lib/listed-event'
import { choiceOf, kindInWords, pagePath } from '../goals/goal-event'
import { eventKey } from '../goals/same-event'
import { IN_WORDS } from './in-words'

interface Named {
  displayName: string
}

/** The project's own words, which no page translator may touch. */
export const Own = ({ children }: { children: string }) => (
  <span translate="no">
    <TwemojiText>{children}</TwemojiText>
  </span>
)

/** Whether pug has words for an event. They can be far from its name, which then stands beside them in a list. */
export const hasWords = (kind: string) => Object.hasOwn(IN_WORDS, kind)

/** What people do when they send an event, whatever its filters ask for. */
export const kindName = (kind: string) => (hasWords(kind) ? i18n._(IN_WORDS[kind]) : kindInWords(kind))

export const KindName = ({ kind }: { kind: string }) => (hasWords(kind) ? kindName(kind) : <Own>{kindName(kind)}</Own>)

const Filters = ({ event: { filters } }: { event: EventFilter }) =>
  filters.length > 0 && (
    <>
      {nameComma()}
      <Own>{filters.map(filterLabel).join(nameComma())}</Own>
    </>
  )

// The words somebody searched for, where a search is narrowed by those alone.
const searchedFor = ({ kind, filters }: EventFilter) => {
  const [words, ...others] = filters
  return kind === 'search' && words?.property === 'query' && others.length === 0 ? onlyValue(words) : undefined
}

// A label, and never a part of a sentence.
const WhatPeopleDo = ({ event }: { event: EventFilter }) => {
  const words = searchedFor(event)
  if (words) {
    const name = <Own>{words}</Own>
    return <Trans>Search for “{name}”</Trans>
  }
  const about = aboutWhat(event)
  if (!about) {
    return (
      <>
        <KindName kind={event.kind} />
        <Filters event={event} />
      </>
    )
  }
  const name = <Own>{about}</Own>
  switch (resolveKind(event.kind)) {
    case 'page_view':
      return <Trans>Open {name}</Trans>
    case 'click':
      return <Trans>Press “{name}”</Trans>
    default:
      return <Trans>Open the screen “{name}”</Trans>
  }
}

// Keyed, since a page translator would keep the words for another event, or beside a name that it gets later.
const nameOf = (event?: EventFilter, name?: string) => (
  <span key={name || (event && eventKey(event))}>
    {name ? <Own>{name}</Own> : event && <WhatPeopleDo event={event} />}
  </span>
)

/** What people do, in words, or by the name of the goal that it is. */
export const EventName = ({ event, goal }: { event: EventFilter; goal?: Named }) => nameOf(event, goal?.displayName)

/** What an idea is about, by the name that somebody gave it where it has one. */
export const ThingName = ({ idea: { displayName, event }, goal }: { idea: Idea; goal?: Named }) =>
  nameOf(event, displayName || goal?.displayName)

/** The event behind such a name, as it is called in Insights, where the name doesn't say it. */
export const RawEvent = ({ idea: { displayName, event }, goal }: { idea: Idea; goal?: Named }) => {
  if (!event) return null
  if (aboutWhat(event)) return displayName || goal ? <WhatPeopleDo event={event} /> : null
  return (
    <>
      <span translate="no" className="font-mono">
        {event.kind}
      </span>
      <Filters event={event} />
    </>
  )
}

/** What somebody wants more of, to stand between quotes: a goal's name, or the page, button or event itself. */
export const AimName = ({ event, goal }: { event: EventFilter; goal?: Named }) => {
  const about = !goal && aboutWhat(event)
  return about ? <Own>{about}</Own> : <EventName event={event} goal={goal} />
}

const labelOf = (event: EventFilter) => {
  const choice = choiceOf(event)
  if (choice.type === 'page') return pagePath(choice.path)
  if (choice.type === 'button') return choice.text
  return [event.kind, ...event.filters.map(filterLabel)].join(nameComma())
}

/** What an idea says they reach, within its numbers: a goal by its name, or else the event as Insights calls it. */
export const ResultName = ({ event, goal }: { event: EventFilter; goal?: Named }) => (
  <Own>{goal?.displayName ?? labelOf(event)}</Own>
)
