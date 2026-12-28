import { clone } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { VisualizationOptions_YAxisFormat as Format } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  type SessionQuery,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { i18n } from '@/lib/language'
import type { ValueFormat } from './value-format'

// In the menus and the address, a chart of sessions is a kind of its own, SESSION_STATS. Its query is a trend's with a
// session in it, which is what a tile and a note keep.

// What the server calls a series of sessions that no event was picked for.
export const ANY_SESSION_KIND = '$session'

type Measure = { metric: SessionMetric; name: MessageDescriptor; format?: ValueFormat }

// In the menu's order. The server answers a bounce rate from 0 to 100, and a length in seconds. Each prints as on the
// Overview, or a chart opened from there would show another number.
const MEASURES: readonly Measure[] = [
  { metric: SessionMetric.SESSIONS, name: msg`Sessions` },
  {
    metric: SessionMetric.AVG_DURATION,
    name: msg`Session duration`,
    format: { kind: Format.DURATION_SECONDS, wholeSeconds: true },
  },
  {
    metric: SessionMetric.BOUNCE_RATE,
    name: msg`Bounce rate`,
    format: { kind: Format.PERCENT_OF_HUNDRED, decimals: 1, wholeTicks: true },
  },
  {
    metric: SessionMetric.AVG_EVENTS_PER_SESSION,
    name: msg`Events per session`,
    format: { kind: Format.NUMBER, decimals: 1, wholeTicks: true },
  },
]

const measureOf = (metric: unknown) => MEASURES.find(measure => measure.metric === metric)

/** Whether the menu has a measure. It lacks entries and exits, which only the Overview's lists of pages ask for. */
export const isSessionMeasure = (metric: unknown): metric is SessionMetric => measureOf(metric) !== undefined

export const sessionMeasures = () => MEASURES.map(({ metric, name }) => ({ label: i18n._(name), value: metric }))

export const sessionMeasureName = (metric: SessionMetric) => {
  const measure = measureOf(metric)
  return measure && i18n._(measure.name)
}

/** How a chart prints its numbers: by its tile's own unit, or else by what its sessions are measured in. */
export const sessionFormat = (spec: InsightQuerySpec | undefined, own?: ValueFormat) => {
  const format = measureOf(spec?.session?.metric)?.format
  // An edited tile's settings are a copy, which leaves out what nobody set.
  if (!format || own?.kind) return own
  return own ? { ...format, prefix: own.prefix, suffix: own.suffix } : format
}

/** Whether a fall of a chart's number is good news. */
export const lowerIsBetter = (spec: InsightQuerySpec | undefined) => spec?.session?.metric === SessionMetric.BOUNCE_RATE

/** What a single number asks where its chart splits sessions: about them all, as the splits' rates make no number. */
export const ofAllSessions = (spec: InsightQuerySpec) => {
  // Entries and exits keep theirs: the server refuses to count them without one.
  if (!isSessionMeasure(spec.session?.metric) || spec.breakdowns.length === 0) return spec
  const asked = clone(InsightQuerySpecSchema, spec)
  asked.breakdowns = []
  asked.breakdownLimit = 0
  return asked
}

/** The query that a row of the form asks. Without an event, a session counts whatever happened in it. */
export const sessionQuery = ({ kind, filters, sessionMetric }: EventFilterEntry = createEntry('')) => ({
  insightType: InsightType.TRENDS,
  session: {
    metric: sessionMetric ?? SessionMetric.SESSIONS,
    scope: { kind, filters: toProtoFilters(filters) },
  },
  // The server always counts them here, whatever this says. The Overview says it too.
  includeCookieless: true,
})

export const sessionRow = ({ metric, scope }: SessionQuery) =>
  createEntry(scope?.kind ?? '', { filters: (scope?.filters ?? []).map(fromProtoFilter), sessionMetric: metric })

/** The kind of chart that the form shows for a query. */
export const formType = (spec: Pick<InsightQuerySpec, 'insightType' | 'session'> | undefined) =>
  spec?.session ? InsightType.SESSION_STATS : spec?.insightType
