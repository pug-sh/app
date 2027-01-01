import { plural, t } from '@lingui/core/macro'
import type { EventFilter } from '@/api/genproto/common/v1/filters_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { formatList } from './intl'

/** The project's saved events, or nothing while they aren't known. */
export type Saved = readonly SavedEvent[] | null | undefined

/** What a chart has in place of an event's name for a saved one: its id, since the name can change. */
export const savedKind = ({ id }: Pick<SavedEvent, 'id'>) => `@${id}`

/** Whether a chart's event is a saved one. No event that comes in can have an @ in its name. */
export const isSavedKind = (kind: string | undefined) => !!kind?.startsWith('@')

/** Whether a chart has one. Only its rows can. */
export const hasSavedEvent = (spec: InsightQuerySpec | undefined) =>
  !!spec?.events.some(({ event }) => isSavedKind(event?.kind))

export const findSaved = (kind: string, saved: Saved) => saved?.find(each => savedKind(each) === kind)

/** Those that can be picked. The list has the deleted ones too, by name alone. */
export const liveOnes = (saved: Saved) => saved?.filter(({ deleteTime }) => !deleteTime) ?? []

const tiles = (count: number) => plural(count, { one: '# tile', other: '# tiles' })
const links = (count: number) => plural(count, { one: '# link', other: '# links' })

/** Where a saved event is used, in words: "3 tiles and 1 link". '' for nowhere. */
export const usedIn = ({ tileCount, linkCount }: SavedEvent) =>
  formatList([tileCount > 0 && tiles(tileCount), linkCount > 0 && links(linkCount)].filter(used => used !== false))

/**
 * The names of the events that a chart's event stands for: its own, or those that a saved one counts. None for one that
 * was deleted or that the project doesn't have, and null while the project's list isn't there.
 */
export const kindsOf = (kind: string, saved: Saved) => {
  if (!isSavedKind(kind)) return [kind]
  if (!saved) return null
  return [...new Set(findSaved(kind, saved)?.events.map(event => event.kind))]
}

/**
 * The events that a chart's event stands for, each with every filter on it there: itself, or those that a saved one
 * counts. None for one that was deleted, or while the project's list isn't there.
 */
export const countedBy = ({ kind, filters }: Pick<EventFilter, 'kind' | 'filters'>, saved: Saved) => {
  if (!isSavedKind(kind)) return [{ kind, filters }]
  const counted = findSaved(kind, saved)?.events ?? []
  return counted.map(event => ({ kind: event.kind, filters: [...event.filters, ...filters] }))
}

/**
 * Names a chart's events. The project's list goes first, since a chart can show an answer from before a new name. A page
 * that anybody can open has the answer alone.
 */
export const eventNamer =
  (saved: Saved, answered: Readonly<Record<string, string>> = {}) =>
  (kind: string) => {
    if (!isSavedKind(kind)) return kind
    return findSaved(kind, saved)?.displayName || answered[kind] || t`Saved event`
  }

export type NameOf = ReturnType<typeof eventNamer>

/** The same where neither is at hand: a saved event reads as just that. */
export const nameUnlisted = eventNamer(null)
