import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { collapseValues, SERIES_COLLAPSE } from '../helpers'
import type { ChartPoint } from './types'

export type RangeSeriesValue = { name: string; value: number; color: string }

export const buildRangeSeriesValues = (
  data: ChartPoint[],
  seriesNames: string[],
  seriesColors: SeriesColor[],
  aggregations: AggregationType[],
  totals?: (number | undefined)[],
): RangeSeriesValue[] =>
  seriesNames.map((name, index) => {
    const values = data.map(point => point.values[index] ?? 0).filter(value => !Number.isNaN(value))
    const aggregation = aggregations[index] ?? AggregationType.TOTAL
    return {
      name,
      value: totals?.[index] ?? collapseValues(values, SERIES_COLLAPSE[aggregation]),
      color: seriesColors[index]?.line ?? 'var(--muted-foreground)',
    }
  })
