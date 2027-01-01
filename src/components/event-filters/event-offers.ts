import { defaultFilter } from 'cmdk'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { asName, eventsAlike, nameRefusal } from '@/lib/event-names'
import { STANDARD_EVENTS } from '@/lib/standard-events'

const MOST_ALIKE = 3
// More would bury the project's own events.
const MOST_STANDARD = 4

/** How well a label fits a typed text by cmdk's measure, 0 where it doesn't. A space fits the `_` that a name has. */
export const fitOf = (label: string, search: string) => {
  const text = search.trim()
  return text ? Math.max(defaultFilter(label, text, []), defaultFilter(label, asName(text), [])) : 1
}

const bestFirst = <T>(list: readonly T[], fit: (item: T) => number) =>
  list
    .map(item => ({ item, fits: fit(item) }))
    .filter(({ fits }) => fits > 0)
    .sort((a, b) => b.fits - a.fits)
    .map(({ item }) => item)

/** The events that fit a typed text, the best first, or all of them where nothing is typed. */
export const findEvents = (events: readonly EventNameMeta[], search: string) =>
  bestFirst(events, ({ name }) => fitOf(name, search))

/** How well a saved event fits a typed text. An `_` fits the space that its name has, as an event's name is typed. */
export const savedFit = ({ displayName }: SavedEvent, search: string) =>
  Math.max(fitOf(displayName, search), fitOf(displayName, search.replaceAll('_', ' ')))

/** The saved events that fit a typed text, the best first. */
export const findSavedEvents = (saved: readonly SavedEvent[], search: string) =>
  bestFirst(saved, each => savedFit(each, search))

/** Whether a typed text is what a saved event is called. */
export const isSavedName = (saved: readonly SavedEvent[], search: string) =>
  saved.some(({ displayName }) => displayName.toLowerCase() === search.trim().toLowerCase())

interface Offers {
  // Events that come in, which may be meant by a slip in the typed name.
  alike: EventNameMeta[]
  standard: typeof STANDARD_EVENTS
  // The typed name itself, where nothing else in the list has it.
  own?: string
  // Why the server would refuse the typed name.
  refusal?: string
}

/** What a picker offers for a typed name beside the events that come in. */
export const offersFor = (events: readonly EventNameMeta[], typed: string): Offers => {
  if (!typed) return { alike: [], standard: [] }

  const text = typed.toLowerCase()
  const comesIn = events.some(({ name }) => name === typed)
  // One with the typed text in it is among those that fit.
  const alike = comesIn ? [] : eventsAlike(typed, events).filter(({ name }) => !name.toLowerCase().includes(text))

  const missing = STANDARD_EVENTS.filter(standard => !events.some(({ name }) => name === standard.name))
  // The best fit first. The set drops the ones that came before.
  const fitting = new Set([
    ...missing.filter(({ name }) => name === text),
    ...missing.filter(({ name }) => name.startsWith(text)),
    ...missing.filter(({ name }) => name.includes(text)),
    ...eventsAlike(typed, missing),
  ])
  const standard = [...fitting].slice(0, MOST_STANDARD)

  const refusal = nameRefusal(typed)
  const isListed = comesIn || standard.some(({ name }) => name === typed)
  return { alike: alike.slice(0, MOST_ALIKE), standard, own: refusal || isListed ? undefined : typed, refusal }
}
