import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry, type EventFilterEntry, useEventFilters } from './use-event-filters'

const { TOTAL, SUM, AVG, PERCENTILE, DISTINCT, STDDEV } = AggregationType

const start = (measure: Partial<EventFilterEntry>) => {
  const row = createEntry('purchase', { ...measure, aggregationProperty: 'amount' })
  const { result } = renderHook(() => useEventFilters([createEntry('signup'), row]))
  const pick = (aggregation: AggregationType, percentile?: number) => {
    act(() => result.current.setAggregation(row.id, aggregation, percentile))
    const [untouched, changed] = result.current.entries
    expect(untouched).toMatchObject({ kind: 'signup' })
    expect(untouched.aggregation).toBeUndefined()
    return [changed.aggregation, changed.aggregationProperty, changed.percentile]
  }
  return pick
}

describe('picking another measure for a row', () => {
  it('keeps the property for one that reads a property', () => {
    const pick = start({ aggregation: SUM })
    for (const aggregation of [AVG, DISTINCT, STDDEV, SUM]) {
      expect(pick(aggregation)).toEqual([aggregation, 'amount', undefined])
    }
  })

  it('clears it for a count', () => {
    expect(start({ aggregation: STDDEV })(TOTAL)).toEqual([TOTAL, '', undefined])
  })

  it('has a number with a percentile alone', () => {
    const pick = start({ aggregation: SUM })
    expect(pick(PERCENTILE, 50)).toEqual([PERCENTILE, 'amount', 50])
    expect(pick(PERCENTILE, 99.5)).toEqual([PERCENTILE, 'amount', 99.5])
    expect(pick(PERCENTILE)).toEqual([PERCENTILE, 'amount', 90])
    expect(pick(AVG, 50)).toEqual([AVG, 'amount', undefined])
  })
})
