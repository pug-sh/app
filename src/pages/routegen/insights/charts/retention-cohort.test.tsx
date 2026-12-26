import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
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

it('prints a share whole in its cell, and to a tenth in its title', () => {
  const points = [{ value: 37.46 }]
  render(
    <RetentionCohort
      cohorts={[create(RetentionCohortSchema, { cohort: '2026-11-11T00:00:00+05:30', cohortSize: 10, points })]}
      granularity={Granularity.DAY}
      timeZone="Asia/Kolkata"
      seriesColors={[]}
    />,
  )
  expect(screen.getByText('37%').title).toMatch(/ · 37\.5%$/)
})

it('tells the few who came back from nobody, however low every share is', () => {
  // A value in every bucket up to the last, each at its own time.
  const cohort = (start: string, values: number[]) =>
    create(RetentionCohortSchema, {
      cohort: start,
      cohortSize: 5000,
      points: values.map((value, day) => ({ value, time: timestampFromMs(Date.parse(start) + day * 86_400_000) })),
    })
  const { container } = render(
    <RetentionCohort
      cohorts={[
        cohort('2026-11-11T00:00:00+05:30', [0.8, 0.4, 0.96, 0.04]),
        cohort('2026-11-12T00:00:00+05:30', [0, 0, 0]),
      ]}
      granularity={Granularity.DAY}
      timeZone="Asia/Kolkata"
      seriesColors={[]}
    />,
  )
  const cells = [...container.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('[title]')])
  expect(cells.map(row => row.map(cell => cell.textContent))).toEqual([
    ['0.8%', '0.4%', '1%', '<0.1%'],
    ['0%', '0%', '0%', '–'],
  ])
  expect(cells[0].at(-1)?.getAttribute('title')).toMatch(/ · <0\.1%$/)
})
