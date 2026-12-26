import { create } from '@bufbuild/protobuf'
import { timestampFromDate, timestampFromMs } from '@bufbuild/protobuf/wkt'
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
  const cohort = '2026-11-11T00:00:00+05:30'
  const points = [{ value: 37.46, time: timestampFromDate(new Date(cohort)) }]
  render(
    <RetentionCohort
      cohorts={[create(RetentionCohortSchema, { cohort, cohortSize: 10, points })]}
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

// The server sends no share for a bucket nobody came back in, so the shares after it move up by one.
describe('the column of a share', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const ist = (day: number, time = '00:00') => `2026-11-${day}T${time}:00+05:30`

  type Drawn = { now: string; to?: string; granularity?: Granularity; timeZone?: string }
  // Each cohort by its start, with the shares by the start of their buckets.
  const draw = (
    cohorts: Record<string, Record<string, number>>,
    { now, to = now, granularity = Granularity.DAY, timeZone = 'Asia/Kolkata' }: Drawn,
  ) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    const { container } = render(
      <RetentionCohort
        cohorts={Object.entries(cohorts).map(([cohort, shares]) =>
          create(RetentionCohortSchema, {
            cohort,
            cohortSize: 200,
            points: Object.entries(shares).map(([time, value]) => ({ time: timestampFromDate(new Date(time)), value })),
          }),
        )}
        granularity={granularity}
        timeZone={timeZone}
        seriesColors={[]}
        coveredRange={{ from: new Date(Object.keys(cohorts)[0]), to: new Date(to) }}
      />,
    )
    const rows = [...container.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('[title]')])
    return {
      heads: [...container.querySelectorAll('th')].slice(2).map(head => head.textContent),
      shares: rows.map(row => row.map(cell => cell.textContent)),
      titles: rows.map(row => row.map(cell => cell.getAttribute('title'))),
    }
  }

  it('counts the days from the cohort, past those nobody came back on', () => {
    const { heads, shares } = draw(
      {
        [ist(11)]: { [ist(11)]: 100, [ist(13)]: 12, [ist(15)]: 4 },
        [ist(13)]: { [ist(13)]: 100, [ist(14)]: 30, [ist(15)]: 20 },
      },
      { now: ist(15, '18:00') },
    )
    expect(heads).toEqual(['Start', '+1', '+2', '+3', '+4'])
    expect(shares).toEqual([
      ['100%', '0%', '12%', '0%', '4%'],
      ['100%', '30%', '20%', '–', '–'],
    ])
  })

  // As where people sign up on one day and first buy on another.
  it('starts at the day of the cohort, though nobody did the second event then', () => {
    const { shares } = draw({ [ist(11)]: { [ist(12)]: 40 } }, { now: ist(12, '18:00') })
    expect(shares).toEqual([['0%', '40%']])
  })

  // A custom range runs to the end of its last day, which may not have happened yet.
  it('reads 0% up to today, and a dash for the days to come', () => {
    const { shares } = draw(
      { [ist(11)]: { [ist(11)]: 100 }, [ist(13)]: { [ist(13)]: 100 } },
      { now: ist(14, '09:00'), to: ist(17, '23:59') },
    )
    expect(shares).toEqual([
      ['100%', '0%', '0%', '0%'],
      ['100%', '0%', '–', '–'],
    ])
  })

  it('reads a dash for a day that began after the answer was made', () => {
    const { shares } = draw(
      { [ist(11)]: { [ist(11)]: 100, [ist(12)]: 50 }, [ist(12)]: { [ist(12)]: 100 } },
      { now: ist(13, '00:20'), to: ist(12, '23:50') },
    )
    expect(shares).toEqual([
      ['100%', '50%'],
      ['100%', '–'],
    ])
  })

  it('fills the row of a cohort nobody came back from', () => {
    const { shares } = draw({ [ist(11)]: { [ist(11)]: 0 } }, { now: ist(13, '18:00') })
    expect(shares).toEqual([['0%', '0%', '0%']])
  })

  // New York's clocks go forward on March 8, a day of 23 hours, and back on November 1, one of 25.
  it.each([
    [
      'days, over one of 23 hours',
      Granularity.DAY,
      { '2026-03-07T00:00:00-05:00': { '2026-03-07T00:00:00-05:00': 100, '2026-03-10T00:00:00-04:00': 7 } },
      '2026-03-11T00:30:00-04:00',
      ['100%', '0%', '0%', '7%', '0%'],
    ],
    [
      'days, over one of 25 hours',
      Granularity.DAY,
      { '2026-10-31T00:00:00-04:00': { '2026-10-31T00:00:00-04:00': 100, '2026-11-02T00:00:00-05:00': 7 } },
      '2026-11-03T00:30:00-05:00',
      ['100%', '0%', '7%', '0%'],
    ],
    [
      'hours, without the one that is skipped',
      Granularity.HOUR,
      { '2026-03-08T00:00:00-05:00': { '2026-03-08T00:00:00-05:00': 100, '2026-03-08T03:00:00-04:00': 7 } },
      '2026-03-08T04:30:00-04:00',
      ['100%', '0%', '7%', '0%'],
    ],
    [
      'hours, with the one that comes twice',
      Granularity.HOUR,
      { '2026-11-01T00:00:00-04:00': { '2026-11-01T00:00:00-04:00': 100, '2026-11-01T01:00:00-05:00': 7 } },
      '2026-11-01T02:30:00-05:00',
      ['100%', '0%', '7%', '0%'],
    ],
    [
      'weeks from Sunday',
      Granularity.WEEK,
      { '2026-10-25T00:00:00-04:00': { '2026-10-25T00:00:00-04:00': 100, '2026-11-08T00:00:00-05:00': 7 } },
      '2026-11-15T00:30:00-05:00',
      ['100%', '0%', '7%', '0%'],
    ],
    [
      'months, however long',
      Granularity.MONTH,
      { '2026-01-01T00:00:00-05:00': { '2026-01-01T00:00:00-05:00': 100, '2026-03-01T00:00:00-05:00': 7 } },
      '2026-04-01T00:30:00-04:00',
      ['100%', '0%', '7%', '0%'],
    ],
  ])('counts %s', (_, granularity, cohorts, now, row) => {
    expect(draw(cohorts, { now, granularity, timeZone: 'America/New_York' }).shares).toEqual([row])
  })

  it('has the cohort and the day in its title, both as the table writes them', () => {
    const { titles } = draw({ [ist(11)]: { [ist(11)]: 100 }, [ist(12)]: { [ist(12)]: 100 } }, { now: ist(12, '18:00') })
    expect(titles).toEqual([
      ['Nov 11, 2026 · Nov 11 · 100.0%', 'Nov 11, 2026 · Nov 12 · 0.0%'],
      ['Nov 12, 2026 · Nov 12 · 100.0%', 'Nov 12, 2026 · N/A'],
    ])
  })
})
