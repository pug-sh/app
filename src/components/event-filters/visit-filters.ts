import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { type GetFilterSchemaResponse, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { i18n } from '@/lib/language'

// Filters by what a visit began or ended with, such as its first page. They hold for everything that happened in it,
// where any other filter is about one event alone.

const { SESSION_ENTRY, SESSION_EXIT } = PropertySource

type Subject = { property: string; source: PropertySource }

// What + Filter lists under Visit, in this order.
const VISIT_FILTERS: readonly (Subject & { label: MessageDescriptor })[] = [
  { property: '$pathname', source: SESSION_ENTRY, label: msg`Entry page` },
  { property: '$pathname', source: SESSION_EXIT, label: msg`Exit page` },
  { property: 'screenName', source: SESSION_ENTRY, label: msg`Entry screen` },
  { property: 'screenName', source: SESSION_EXIT, label: msg`Exit screen` },
  { property: '$referrerDomain', source: SESSION_ENTRY, label: msg`Referrer` },
  { property: '$channel', source: SESSION_ENTRY, label: msg`Channel` },
  { property: '$utmSource', source: SESSION_ENTRY, label: msg`Source` },
  { property: '$utmMedium', source: SESSION_ENTRY, label: msg`Medium` },
  { property: '$utmCampaign', source: SESSION_ENTRY, label: msg`Campaign` },
]

/** What stands over those filters in a menu, and before each of them. */
export const visitGroupName = () => t({ message: 'Visit', context: 'what a filter is about' })

/** Whether a filter picks whole visits. */
export const picksVisits = ({ source }: { source: PropertySource }) =>
  source === SESSION_ENTRY || source === SESSION_EXIT

/** What + Filter calls a filter by visits. None for a property it doesn't list, which only an assistant asks for. */
export const visitFilterName = ({ property, source }: Subject) => {
  const listed = VISIT_FILTERS.find(filter => filter.property === property && filter.source === source)
  return listed && i18n._(listed.label)
}

/** What a filter goes by: a visit's in words, any other property by its own name. */
export const filterSubject = (subject: Subject) => {
  const { property, source } = subject
  const name = visitFilterName(subject)
  if (name) return name
  if (source === SESSION_ENTRY) return t`${property} at the start`
  if (source === SESSION_EXIT) return t`${property} at the end`
  return property
}

// The server finds where a visit began and ended by these two events alone.
const VISIT_EVENTS = ['page_view', 'screen_view']

/** The filters by visits that fit what a project sends. */
export const visitFiltersOf = (schema: GetFilterSchemaResponse | null | undefined): readonly Subject[] => {
  if (!schema?.events.some(({ name }) => VISIT_EVENTS.includes(name))) return []
  // The server lists pug's own properties in every project, with a count of 0 where no event has them.
  const sent = [...schema.autoPropertyKeys, ...schema.customPropertyKeys].filter(({ count }) => count > 0n)
  return VISIT_FILTERS.filter(({ property }) => sent.some(({ name }) => name === property))
}
