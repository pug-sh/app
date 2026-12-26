import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Granularity, RetentionCohortSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { RetentionCohort } from './retention-cohort'

// What the first cell of each row holds for a wide box, then for a narrow one.
const firstCells = (granularity: Granularity, starts: string[]) => {
  const { container } = render(
    <RetentionCohort
      cohorts={starts.map(cohort => create(RetentionCohortSchema, { cohort, cohortSize: 10, points: [{ value: 1 }] }))}
      granularity={granularity}
      timeZone="Asia/Kolkata"
      seriesColors={[]}
    />,
  )
  return [...container.querySelectorAll('tbody td:first-child')].map(cell => {
    const [wide, narrow] = cell.children
    return { wide: wide?.textContent, narrow: narrow && [...narrow.children].map(line => line.textContent) }
  })
}
const rowLabels = (granularity: Granularity, starts: string[]) => firstCells(granularity, starts).map(cell => cell.wide)

describe('retention cohort labels', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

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

  it('in a narrow box, name the people under the date, and the year only where it is another', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-01-20T12:00:00+05:30'))
    const narrow = (granularity: Granularity, starts: string[]) =>
      firstCells(granularity, starts).map(cell => cell.narrow)
    expect(narrow(Granularity.DAY, ['2026-12-31T00:00:00+05:30', '2027-01-01T00:00:00+05:30'])).toEqual([
      ['Dec 31, 2026', '10 people'],
      ['Jan 1', '10 people'],
    ])
    expect(narrow(Granularity.HOUR, ['2027-01-01T14:00:00+05:30'])).toEqual([['Jan 1, 14:00', '10 people']])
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
