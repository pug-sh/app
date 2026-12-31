import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import type { EventNameMeta } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { resolveKind } from './event-aliases'
import { EVENT_NAME, limitViolation } from './query-limits'

/** Reads what somebody typed as an event's name, which has no spaces. */
export const asName = (typed: string) => typed.trim().replace(/\s+/g, '_')

/** Why the server would refuse an event's name, in words, or undefined when it takes it. */
export const nameRefusal = (name: string) => {
  if (!EVENT_NAME.test(name)) return t`An event's name can have the letters A to Z, digits, _ . and -`
  return limitViolation(EventFilterSchema, create(EventFilterSchema, { kind: name }))
}

const lettersOf = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const digitsOf = (name: string) => name.replace(/\D/g, '')

// A name's words in one order, after the other names Pug knows an event by. So `viewed_product` finds `product_viewed`,
// and `login` finds `signin`.
const wordsOf = (name: string) =>
  resolveKind(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort()
    .join(' ')

// How many letters were added, left out, changed, or swapped with the next one. Infinity where the lengths alone say that
// it's more than `most`, so that a long name isn't gone through for each of a thousand others.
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

// How far apart two names are that somebody could mean the same by, or undefined for two others. Names that differ only in
// their signs, their capitals or the order of their words are 0 apart.
const distance = (a: string, b: string) => {
  const [first, second] = [lettersOf(a), lettersOf(b)]
  // `step_1` and `step_2` are two steps, never a slip.
  if (a === b || !first || !second || digitsOf(a) !== digitsOf(b)) return undefined
  if (first === second || wordsOf(a) === wordsOf(b)) return 0
  const most = roomForSlips(Math.min(first.length, second.length))
  const slips = slipsBetween(first, second, most)
  return slips <= most ? slips : undefined
}

/** Whether somebody who wrote one of two names may have meant the other. */
export const isAlike = (a: string, b: string) => distance(a, b) !== undefined

/** The name in a list, busiest first, that somebody may have meant by one that isn't in it. */
export const closestName = (kind: string, events: readonly EventNameMeta[]) => {
  let closest: { name: string; apart: number } | undefined
  for (const { name } of events) {
    const apart = distance(kind, name)
    if (apart !== undefined && (!closest || apart < closest.apart)) closest = { name, apart }
  }
  return closest?.name
}

// The server lists this many names and no more, the busiest ones (pug's BuildEventNamesQuery). No proto says so.
const MOST_NAMES = 1000

/**
 * Whether an event hasn't come in. Only the whole list of a project's names can tell, so this is false while there is none,
 * and for a list that the server may have cut short.
 */
export const isUnseen = (events: readonly EventNameMeta[] | null | undefined, kind: string) =>
  kind !== '' && !!events && events.length < MOST_NAMES && !events.some(({ name }) => name === kind)
