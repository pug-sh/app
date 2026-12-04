import { type PropertySource, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'

// What + Filter needs to offer sorting. The page that passes it decides what can be sorted; the builder only
// words the choice and reports it back.

export type SortDirection = 'asc' | 'desc'

// The kind of value a sort orders, which decides how its two directions are worded.
export type SortValueKind = 'text' | 'number' | 'date'

export type SortTarget =
  | { kind: 'activity'; id: string }
  | { kind: 'property'; property: string; source: PropertySource }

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

const LABELS: Record<SortValueKind, Record<SortDirection, string>> = {
  text: { asc: 'A to Z', desc: 'Z to A' },
  number: { desc: 'Highest first', asc: 'Lowest first' },
  date: { desc: 'Newest first', asc: 'Oldest first' },
}

export const sortDirections = (kind: SortValueKind) => DIRECTIONS[kind]

export const sortDirectionLabel = (kind: SortValueKind, direction: SortDirection) => LABELS[kind][direction]
