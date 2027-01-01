import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { resolveKind } from './event-aliases'
import { EVENT_NAME, limitViolation } from './query-limits'
import { isSavedKind, kindsOf, type Saved } from './saved-events'

/** Reads what somebody typed as an event's name, which has no spaces. */
export const asName = (typed: string) => typed.trim().replace(/\s+/g, '_')

/** Why the server would refuse an event's name, in words, or undefined when it takes it. */
export const nameRefusal = (name: string) => {
  // The pattern also takes the id of a saved event, which nobody types.
  if (isSavedKind(name) || !EVENT_NAME.test(name))
    return t`An event's name can have the letters A to Z, digits, _ . and -`
  return limitViolation(EventFilterSchema, create(EventFilterSchema, { kind: name }))
}

// What is left of a name without its signs, its capitals and the order of its words. The words are those that Pug knows
// the event by, so that `login` finds `signin`.
const shapeOf = (name: string) => ({
  name,
  letters: name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''),
  digits: name.replace(/\D/g, ''),
  words: resolveKind(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(' '),
})

// How many letters were added, left out, changed, or swapped with the next one. Infinity as soon as it's more than
// `most`, so that a long name isn't gone through to its end for each of a thousand others.
const slipsBetween = (a: string, b: string, most: number) => {
  if (Math.abs(a.length - b.length) > most) return Infinity
  let beforeLast: number[] = []
  let last = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const changed = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + changed)
      if (a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], beforeLast[j - 2] + 1)
    }
    // It only goes up from here, also by a swap, which goes on from the row before: that has `most` at least.
    if (Math.min(...row) > most) return Infinity
    beforeLast = last
    last = row
  }
  return last[b.length]
}

// A short name has less room for a slip, or `tap` would be one of `top`.
const roomForSlips = (letters: number) => {
  if (letters < 4) return 0
  return letters < 8 ? 1 : 2
}

// How far apart two names are that somebody could mean the same by: 0 for two of one shape, Infinity for two others.
const distance = (a: ReturnType<typeof shapeOf>, b: ReturnType<typeof shapeOf>) => {
  // `step_1` and `step_2` are two steps, never a slip.
  if (a.name === b.name || !a.letters || !b.letters || a.digits !== b.digits) return Infinity
  if (a.letters === b.letters || a.words === b.words) return 0
  const most = roomForSlips(Math.min(a.letters.length, b.letters.length))
  const slips = slipsBetween(a.letters, b.letters, most)
  return slips <= most ? slips : Infinity
}

/** The events in a list that somebody may have meant by a name that isn't in it, the closest first. */
export const eventsAlike = <T extends { name: string }>(kind: string, events: readonly T[]) => {
  const written = shapeOf(kind)
  return events
    .map(event => ({ event, apart: distance(written, shapeOf(event.name)) }))
    .filter(({ apart }) => apart < Infinity)
    .sort((a, b) => a.apart - b.apart)
    .map(({ event }) => event)
}

/** The event that somebody may have meant, where a single one hasn't come in. Nobody writes the id of a saved one. */
export const eventMeantBy = (unseen: readonly string[], events: readonly EventNameMeta[] | null | undefined) => {
  if (unseen.length !== 1 || isSavedKind(unseen[0])) return undefined
  return eventsAlike(unseen[0], events ?? [])[0]?.name
}

// The server lists this many names and no more, the busiest ones (pug's BuildEventNamesQuery). No proto says so.
const MOST_NAMES = 1000

/**
 * Whether an event hasn't come in. Only the whole list of a project's names can tell, so this is false while there is
 * none, and for a list that the server may have cut short.
 */
export const isUnseen = (events: readonly EventNameMeta[] | null | undefined, kind: string) =>
  kind !== '' && !!events && events.length < MOST_NAMES && !events.some(({ name }) => name === kind)

/** The same of a chart's event. A saved one hasn't come in while none of the events that it counts has. */
export const isKindUnseen = (events: readonly EventNameMeta[] | null | undefined, kind: string, saved: Saved) => {
  const counted = kindsOf(kind, saved) ?? []
  return counted.length > 0 && counted.every(each => isUnseen(events, each))
}
