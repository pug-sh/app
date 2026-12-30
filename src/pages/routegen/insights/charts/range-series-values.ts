import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { collapseValues, needsTotal, SERIES_COLLAPSE } from '../helpers'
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

// Medians of several splits come to nothing together, so each says its median and no share. A split with a median of 0
// is one of them, though nothing is drawn for it.
export const valuesAddUp = (values: readonly RangeSeriesValue[], aggregations: readonly AggregationType[]) =>
  values.length < 2 || !aggregations.some(needsTotal)
