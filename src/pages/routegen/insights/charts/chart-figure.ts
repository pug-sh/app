import type { MessageDescriptor } from '@lingui/core'
import { msg, selectOrdinal, t } from '@lingui/core/macro'
import { VisualizationOptions_YAxisFormat as Format } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, type InsightQuerySpec, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { chartQueryLabel } from '@/lib/chart-query-label'
import { i18n } from '@/lib/language'
import { MEDIAN } from '../constants'
import type { ValueFormat } from '../value-format'

// What a chart of one figure draws: its name, and how it prints.
export interface Figure {
  name: string
  // On a name with an event in it, which no page translator should change.
  translate?: 'no'
  format: ValueFormat | undefined
}

// What the page a chart is on calls its figure, and how its tile prints it, where they say.
export interface GivenFigure {
  name?: string
  format?: ValueFormat
}

// The server answers a bounce rate from 0 to 100, and a visit's length in seconds. Each is rounded as on the Overview.
const SESSION_FIGURES: Partial<Record<SessionMetric, { name: MessageDescriptor; format?: ValueFormat }>> = {
  [SessionMetric.SESSIONS]: { name: msg`Sessions` },
  [SessionMetric.BOUNCE_RATE]: { name: msg`Bounce rate`, format: { kind: Format.PERCENT_OF_HUNDRED, decimals: 1 } },
  [SessionMetric.AVG_DURATION]: {
    name: msg`Visit duration`,
    format: { kind: Format.DURATION_SECONDS, wholeSeconds: true },
  },
  [SessionMetric.AVG_EVENTS_PER_SESSION]: {
    name: msg`Events per session`,
    format: { kind: Format.NUMBER, decimals: 1 },
  },
}

const eventFigureName = (chart: InsightQuerySpec) => {
  const label = chartQueryLabel(chart)
  const [measured] = chart.events
  const property = measured?.aggregationProperty
  switch (measured?.aggregation) {
    case AggregationType.UNIQUE_USERS:
      return t`Unique users: ${label}`
    case AggregationType.PER_USER_AVG:
      return t`Avg per user: ${label}`
    case AggregationType.SUM:
      return t`Sum of ${property}: ${label}`
    case AggregationType.AVG:
      return t`Average of ${property}: ${label}`
    case AggregationType.MIN:
      return t`Min of ${property}: ${label}`
    case AggregationType.MAX:
      return t`Max of ${property}: ${label}`
    case AggregationType.PERCENTILE: {
      const { percentile } = measured
      if (percentile === MEDIAN) return t`Median of ${property}: ${label}`
      return selectOrdinal(percentile, {
        one: `#st percentile of ${property}: ${label}`,
        two: `#nd percentile of ${property}: ${label}`,
        few: `#rd percentile of ${property}: ${label}`,
        other: `#th percentile of ${property}: ${label}`,
      })
    }
    case AggregationType.TRIMMED_AVG:
      return t`Average of ${property} without extremes: ${label}`
    case AggregationType.MODE:
      return t`Most common value of ${property}: ${label}`
    case AggregationType.DISTINCT:
      return t`Different values of ${property}: ${label}`
    case AggregationType.STDDEV:
      return t`Standard deviation of ${property}: ${label}`
    default:
      return label
  }
}

const isPlain = ({ kind, decimals, prefix, suffix }: ValueFormat) =>
  kind === Format.UNSPECIFIED && decimals === undefined && !prefix && !suffix

export const chartFigure = (chart: InsightQuerySpec, given: GivenFigure = {}): Figure => {
  const session = chart.session && SESSION_FIGURES[chart.session.metric]
  const format = given.format && !isPlain(given.format) ? given.format : session?.format
  if (given.name) return { name: given.name, format }
  return session ? { name: i18n._(session.name), format } : { name: eventFigureName(chart), translate: 'no', format }
}
