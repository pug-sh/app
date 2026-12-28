import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { type PropertySource, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { i18n } from '@/lib/language'

// What + Filter needs to offer sorting. The page that passes it decides what can be sorted; the builder only
// words the choice and reports it back.

export type SortDirection = 'asc' | 'desc'

// The kind of value a sort orders, which decides how its two directions are worded.
export type SortValueKind = 'text' | 'number' | 'date'

export type SortTarget =
  { kind: 'activity'; id: string } | { kind: 'property'; property: string; source: PropertySource }

// A sortable column that isn't a property, listed in its own group after the properties.
export type SortActivityOption = { id: string; label: string; valueKind: SortValueKind }

export type FilterBuilderSort = {
  activity: readonly SortActivityOption[]
  canSortProperty: (property: string, source: PropertySource) => boolean
  // Why a sort the page offers can't run right now, or null when it can. With a reason, the sorts show greyed
  // out and the reason sits under them.
  sortDisabledReason?: (property: string, source: PropertySource) => string | null
  onSort: (target: SortTarget, direction: SortDirection) => void
}

export const sortValueKind = (valueType: PropertyValueType | undefined) => {
  switch (valueType) {
    case PropertyValueType.INTEGER:
    case PropertyValueType.FLOAT:
      return 'number'
    case PropertyValueType.DATETIME:
      return 'date'
    default:
      return 'text'
  }
}

// Each pair in the order it is offered. The first is also where a column header's first click starts:
// A to Z for text, the highest or newest first for numbers and dates.
const DIRECTIONS: Record<SortValueKind, readonly [SortDirection, SortDirection]> = {
  text: ['asc', 'desc'],
  number: ['desc', 'asc'],
  date: ['desc', 'asc'],
}

type Wording = Record<SortValueKind, Record<SortDirection, MessageDescriptor>>

const OFFERS: Wording = {
  text: { asc: msg`Sort A to Z`, desc: msg`Sort Z to A` },
  number: { desc: msg`Sort Highest first`, asc: msg`Sort Lowest first` },
  date: { desc: msg`Sort Newest first`, asc: msg`Sort Oldest first` },
}

const FLIPS: Wording = {
  text: { asc: msg`A to Z, sort Z to A instead`, desc: msg`Z to A, sort A to Z instead` },
  number: {
    desc: msg`Highest first, sort Lowest first instead`,
    asc: msg`Lowest first, sort Highest first instead`,
  },
  date: { desc: msg`Newest first, sort Oldest first instead`, asc: msg`Oldest first, sort Newest first instead` },
}

export const sortDirections = (kind: SortValueKind) => DIRECTIONS[kind]

// An offer to sort this way, in + Filter.
export const sortOffer = (kind: SortValueKind, direction: SortDirection) => i18n._(OFFERS[kind][direction])

// The way a list is sorted, and the other way it can be, on the sort's chip.
export const sortFlip = (kind: SortValueKind, direction: SortDirection) => i18n._(FLIPS[kind][direction])
