import { t } from '@lingui/core/macro'
import { type EventFilter, FilterOperator, type PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import type { InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { FILTER_OPERATORS, filterValueLabel } from '@/components/event-filters/filter-model'
import { fromProtoFilter } from '@/components/event-filters/filter-proto'
import { filterSubject } from '@/components/event-filters/visit-filters'
import { formatChoice, nameComma } from '@/lib/intl'
import { i18n } from './language'
import { nameUnlisted } from './saved-events'

// What a chart reads, by event and filters. The insights without events of their own have one scope for them instead,
// and a flow can have the events that its paths start at and get to.
const scopesOf = ({ events, session, topK, map, userFlow }: InsightQuerySpec) => {
  const ofFlow = [userFlow?.after, userFlow?.before, userFlow?.scope]
  const scopes = [...events.map(({ event }) => event), session?.scope, topK?.scope, map?.scope, ...ofFlow]
  return scopes.filter(scope => scope !== undefined)
}

// The events a chart reads, each once, or none when it reads every event.
export const eventKinds = (spec: InsightQuerySpec) => {
  const kinds = scopesOf(spec).map(({ kind }) => kind)
  return kinds.every(Boolean) ? [...new Set(kinds)] : []
}

// Whether a chart is like the one a note was written on. Either can have none to go by, and then nothing sets them
// apart.
export const sharesEventKind = ({ chartQuery }: Annotation, chart: InsightQuerySpec | undefined) => {
  if (!chartQuery || !chart) return true
  const kinds = eventKinds(chartQuery)
  const others = eventKinds(chart)
  return kinds.length === 0 || others.length === 0 || kinds.some(kind => others.includes(kind))
}

// How many filters a label names before it counts the rest.
const FILTERS_SHOWN = 2

/** What a filter goes by, in a label: "country", "Entry page". */
export const subjectLabel = (filter: PropertyFilter) => filterSubject(filter).replace(/^\$/, '')

// An operator says itself but for equals: "country India", "country in India, Nepal".
export const filterLabel = (filter: PropertyFilter) => {
  const operator = FILTER_OPERATORS.find(({ value }) => value === filter.operator)
  const says = operator && filter.operator !== FilterOperator.EQUALS ? i18n._(operator.label) : undefined
  const value = filterValueLabel(fromProtoFilter(filter))
  return [subjectLabel(filter), says, value].filter(Boolean).join(' ')
}

// What narrows a chart, each filter in the words that say has for it: "country India, plan pro". '' for nothing.
export const chartFiltersLabel = (spec: InsightQuerySpec, say: (filter: PropertyFilter) => string = filterLabel) => {
  const filters = [...scopesOf(spec), ...spec.filterGroups].flatMap(each => each.filters)
  const labels = [...new Set(filters.map(say))]
  const named = labels.slice(0, FILTERS_SHOWN).join(nameComma())
  const more = labels.length - FILTERS_SHOWN
  return more > 0 ? t`${named} and ${more} more` : named
}

// Names a chart by what it reads: "checkout_completed, country India".
export const chartQueryLabel = (spec: InsightQuerySpec, nameOf = nameUnlisted) => {
  const rows = [...new Set(spec.events.map(({ event }) => nameOf(event?.kind ?? '') || t`Any event`))]
  const events = (rows.length > 0 ? rows : eventKinds(spec)).join(nameComma())
  return [events || t`all events`, chartFiltersLabel(spec)].filter(Boolean).join(nameComma())
}

const eventLabel = ({ kind, filters }: EventFilter) => {
  const conditions = filters.map(filterLabel).join(nameComma())
  return conditions ? t`${kind} (${conditions})` : kind
}

/** Says what a saved event counts: "page_view (pathname /welcome) or account_created". */
export const countsLabel = ({ events }: Pick<SavedEvent, 'events'>) => formatChoice(events.map(eventLabel))
