import { selectOrdinal, t } from '@lingui/core/macro'
import { AggregationType, type InsightQuerySpec } from '@/api/genproto/shared/insights/v1/insights_pb'
import { chartQueryLabel } from '@/lib/chart-query-label'
import { MEDIAN } from '../constants'
import { sessionFormat, sessionMeasureName } from '../sessions'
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

export const chartFigure = (chart: InsightQuerySpec, given: GivenFigure = {}): Figure => {
  const format = sessionFormat(chart, given.format)
  const name = given.name || (chart.session && sessionMeasureName(chart.session.metric))
  return name ? { name, format } : { name: eventFigureName(chart), translate: 'no', format }
}
