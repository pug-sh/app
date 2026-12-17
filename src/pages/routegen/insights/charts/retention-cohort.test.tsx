import { create } from '@bufbuild/protobuf'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Granularity, RetentionCohortSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { RetentionCohort } from './retention-cohort'

const rowLabels = (granularity: Granularity, starts: string[]) => {
  const { container } = render(
    <RetentionCohort
      cohorts={starts.map(cohort => create(RetentionCohortSchema, { cohort, cohortSize: 10, points: [{ value: 1 }] }))}
      granularity={granularity}
      timeZone="Asia/Kolkata"
      seriesColors={[]}
    />,
  )
  return [...container.querySelectorAll('tbody tr')].map(row => row.querySelector('td')?.textContent)
}

describe('retention cohort labels', () => {
  it('name the hour of an hourly cohort, so no two rows of a day read the same', () => {
    expect(
      rowLabels(Granularity.HOUR, [
        '2026-11-11T00:00:00+05:30',
        '2026-11-11T01:00:00+05:30',
        '2026-11-11T14:00:00+05:30',
      ]),
    ).toEqual(['Nov 11, 2026, 00:00', 'Nov 11, 2026, 01:00', 'Nov 11, 2026, 14:00'])
  })

  it('name the day alone for a daily cohort', () => {
    expect(rowLabels(Granularity.DAY, ['2026-11-11T00:00:00+05:30', '2026-11-12T00:00:00+05:30'])).toEqual([
      'Nov 11, 2026',
      'Nov 12, 2026',
    ])
  })
})
