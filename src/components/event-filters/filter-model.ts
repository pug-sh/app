import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { z } from 'zod'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { nameComma } from '@/lib/intl'
import { propertyValueLabel } from '@/lib/property-values'

// Validates a filter arriving from outside the app (a shared URL, a stored tile spec). The payload
// has to be checked per arm, not just the discriminant: `toProtoFilters` switches on `kind` and
// reads the fields that arm implies, so a `multi` filter with no `values` produces a filter message
// with an undefined field and a query that is wrong rather than rejected. Note this validates the
// payload against the *kind*, not the kind against the operator's arity: `parseActiveFilter` in
// `use-filter-query-params.ts` cross-checks that, and the backend's PropertyFilter CEL rules reject
// a mismatch outright.
const activeFilterFields = {
  property: z.string().min(1),
  source: z.nativeEnum(PropertySource),
  operator: z.nativeEnum(FilterOperator),
}

export const activeFilterSchema = z.discriminatedUnion('kind', [
  z.object({ ...activeFilterFields, kind: z.literal('single'), value: z.string() }),
  z.object({ ...activeFilterFields, kind: z.literal('multi'), values: z.array(z.string()) }),
  z.object({ ...activeFilterFields, kind: z.literal('presence') }),
  z.object({ ...activeFilterFields, kind: z.literal('range'), min: z.string(), max: z.string() }),
])

// Derived, not declared alongside the schema. As two hand-written declarations they drifted in one
// direction silently: adding an arm to the union only broke `toProtoFilters`' exhaustive switch, and
// adding the missing `case` compiled clean with the schema still four-armed. A filter of the new
// kind then failed `safeParse` and, because the parse covers the whole config, discarded the
// user's entire user-flow setup behind "Could not restore user flow from URL", which is the bug the
// restorable/runnable split exists to prevent. One declaration makes that unrepresentable.
export type ActiveFilter = z.infer<typeof activeFilterSchema>

export const FILTER_OPERATORS: readonly {
  value: FilterOperator
  label: MessageDescriptor
  symbol?: string
  arity?: 'none' | 'list' | 'range'
}[] = [
  { value: FilterOperator.EQUALS, label: msg`equals`, symbol: '=' },
  { value: FilterOperator.NOT_EQUALS, label: msg`not equals`, symbol: '≠' },
  { value: FilterOperator.CONTAINS, label: msg`contains`, symbol: '⊃' },
  { value: FilterOperator.NOT_CONTAINS, label: msg`not contains`, symbol: '⊅' },
  { value: FilterOperator.IN, label: msg`in`, symbol: '∈', arity: 'list' },
  { value: FilterOperator.NOT_IN, label: msg`not in`, symbol: '∉', arity: 'list' },
  { value: FilterOperator.IS_SET, label: msg`is set`, symbol: '✓', arity: 'none' },
  { value: FilterOperator.IS_NOT_SET, label: msg`is not set`, symbol: '✗', arity: 'none' },
  { value: FilterOperator.GT, label: msg`greater than`, symbol: '>' },
  { value: FilterOperator.GTE, label: msg`greater or equal`, symbol: '≥' },
  { value: FilterOperator.LT, label: msg`less than`, symbol: '<' },
  { value: FilterOperator.LTE, label: msg`less or equal`, symbol: '≤' },
  { value: FilterOperator.BETWEEN, label: msg`between`, symbol: '↔', arity: 'range' },
  { value: FilterOperator.NOT_BETWEEN, label: msg`not between`, symbol: '↮', arity: 'range' },
]

// Where an event's property comes from, by its name: pug's own begin with a "$".
export const propertySource = (property: string) =>
  property.startsWith('$') ? PropertySource.AUTO : PropertySource.CUSTOM

const NOT_THE_EVENTS = [PropertySource.PROFILE, PropertySource.SESSION_ENTRY, PropertySource.SESSION_EXIT]

// Whose a filter's property is: a person's, or that of a visit's first or last page. Every other source names the
// event's own, and gives undefined.
export const propertyOwner = (source: PropertySource) => NOT_THE_EVENTS.find(owner => owner === source)

export const createFilter = (
  property: string,
  source: PropertySource,
  operator: FilterOperator,
  payload?: string | string[],
): ActiveFilter => {
  const meta = FILTER_OPERATORS.find(o => o.value === operator)
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
  if (!meta) throw new Error(`createFilter: unknown filter operator ${operator}`)
  switch (meta.arity) {
    case 'none':
      return { property, source, operator, kind: 'presence' }
    case 'list': {
      let values: string[]
      if (Array.isArray(payload)) values = payload
      else if (payload) values = [payload]
      else values = []
      return { property, source, operator, kind: 'multi', values }
    }
    case 'range': {
      const [min = '', max = ''] = Array.isArray(payload) ? payload : []
      return { property, source, operator, kind: 'range', min, max }
    }
    default: {
      const value = Array.isArray(payload) ? (payload[0] ?? '') : (payload ?? '')
      return { property, source, operator, kind: 'single', value }
    }
  }
}

export const filterValueLabel = (filter: ActiveFilter) => {
  if (filter.kind === 'multi')
    return filter.values.map(value => propertyValueLabel(filter.property, value)).join(nameComma())
  if (filter.kind === 'range') return `${filter.min} – ${filter.max}`
  if (filter.kind === 'single') return propertyValueLabel(filter.property, filter.value)
  return null
}

export const filterValueNamed = (filter: ActiveFilter) => {
  if (filter.kind === 'multi')
    return (
      filter.values.length > 0 && filter.values.every(value => propertyValueLabel(filter.property, value) !== value)
    )
  if (filter.kind === 'single') return propertyValueLabel(filter.property, filter.value) !== filter.value
  return false
}
