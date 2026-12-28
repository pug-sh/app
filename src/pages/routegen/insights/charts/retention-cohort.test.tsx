import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity, RetentionCohortSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { shadeOfCell } from '@/test/shade'
import { retentionBuckets } from './retention-buckets'
import { RetentionCohort } from './retention-cohort'

const cohortOf = (cohort: string, points: [Date, number][]) =>
  create(RetentionCohortSchema, {
    cohort,
    cohortSize: 36,
    points: points.map(([time, value]) => ({ time: timestampFromDate(time), value })),
  })

const draw = (
  cohorts: ReturnType<typeof cohortOf>[],
  {
    granularity = Granularity.DAY,
    timeZone = 'UTC',
    to,
    startIsReturn = false,
  }: { granularity?: Granularity; timeZone?: string; to?: Date; startIsReturn?: boolean },
) => {
  const coveredRange = to && { from: new Date(cohorts[0].cohort), to }
  const { container } = render(
    <RetentionCohort
      cohorts={cohorts}
      buckets={retentionBuckets(cohorts, granularity, timeZone, coveredRange)}
      granularity={granularity}
      timeZone={timeZone}
      startIsReturn={startIsReturn}
    />,
  )
  return container
}

describe('retention cohort labels', () => {
  afterEach(() => vi.useRealTimers())

  // What the first cell of each row holds for a wide box, then for a narrow one. Nothing has a width here, so each is
  // found by the classes that show it there.
  const firstCells = (granularity: Granularity, starts: string[]) => {
    const cohorts = starts.map(start => cohortOf(start, [[new Date(start), 1]]))
    const container = draw(cohorts, { granularity, timeZone: 'Asia/Kolkata' })
    return [...container.querySelectorAll('tbody td:first-child')].map(cell => {
      const narrow = cell.querySelector('.hidden.\\@max-2xl\\:block')
      return {
        wide: cell.querySelector('.\\@max-2xl\\:hidden')?.textContent,
        narrow: narrow && [...narrow.children].map(line => line.textContent),
      }
    })
  }
  const rowLabels = (granularity: Granularity, starts: string[]) =>
    firstCells(granularity, starts).map(cell => cell.wide)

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
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T12:00:00+05:30') })
    const narrow = (granularity: Granularity, starts: string[]) =>
      firstCells(granularity, starts).map(cell => cell.narrow)
    expect(narrow(Granularity.DAY, ['2026-12-31T00:00:00+05:30', '2027-01-01T00:00:00+05:30'])).toEqual([
      ['Dec 31, 2026', '36 people'],
      ['Jan 1', '36 people'],
    ])
    // The number's own column goes, with its heading.
    const gone = [...document.querySelectorAll('tr > .\\@max-2xl\\:hidden')]
    expect(gone.map(cell => cell.textContent)).toEqual(['People', '36', '36'])
    expect(narrow(Granularity.HOUR, ['2027-01-01T14:00:00+05:30'])).toEqual([['Jan 1, 14:00', '36 people']])
  })
})

const day = (d: number, hour = 0) => new Date(Date.UTC(2026, 11, d, hour))

// A cohort for each row, from the 1st on, with a share for its own day and each after it.
const daily = (...rows: number[][]) =>
  rows.map((shares, at) =>
    cohortOf(
      day(1 + at).toISOString(),
      shares.map((share, i) => [day(1 + at + i), share]),
    ),
  )

describe('the names', () => {
  it.each([
    [Granularity.HOUR, 'Hour'],
    [Granularity.DAY, 'Day'],
    [Granularity.WEEK, 'Week'],
    [Granularity.MONTH, 'Month'],
  ])('are those of the other tables of who came back, for granularity %s', (granularity, head) => {
    const container = draw(daily([100]), { granularity })
    expect(screen.getByText('Came back')).toBeTruthy()
    expect([...container.querySelectorAll('th')].map(cell => cell.textContent)).toEqual([head, 'People', 'Start'])
  })
})

describe('the shades', () => {
  const shades = (container: HTMLElement) =>
    [...container.querySelectorAll('tbody tr')].map(row =>
      [...row.querySelectorAll<HTMLElement>('[title]')].map(shadeOfCell),
    )

  it('are darkest at the highest share after the start, however low that is', () => {
    expect(shades(draw(daily([100, 8, 4, 1], [100, 6, 2], [100, 5]), {}))).toEqual([
      [100, 100, 50, 13],
      [100, 75, 25, undefined],
      [100, 63, undefined, undefined],
    ])
    expect(screen.getByText('Low')).toBeTruthy()
    expect(screen.getByText('High')).toBeTruthy()
  })

  it('go by the start where nobody came back after it', () => {
    expect(shades(draw(daily([100, 0], [40]), {}))).toEqual([
      [100, 0],
      [40, undefined],
    ])
  })

  // Or two people of two would leave every other row pale.
  it('go by how many people a share is of', () => {
    const cohorts = daily([100, 100, 10, 10], [100, 40, 10])
    cohorts[0].cohortSize = 2
    expect(shades(draw(cohorts, {}))).toEqual([
      [100, 100, 25, 25],
      [100, 100, 25, undefined],
    ])
  })

  it('are not explained where nobody came back at all', () => {
    expect(shades(draw(daily([0, 0]), {}))).toEqual([[0, 0]])
    expect(screen.queryByText('Low')).toBeNull()
  })
})

describe('a share', () => {
  const drawnCells = (values: number[], startIsReturn = false) => {
    const points = values.map((value, i): [Date, number] => [day(1 + i), value])
    const container = draw([cohortOf(day(1).toISOString(), points)], { startIsReturn })
    return [...container.querySelectorAll<HTMLElement>('tbody div[title]')]
  }
  // What a title says after the cohort and the day.
  const said = (cell: HTMLElement) => cell.title.split(' · ').slice(2)
  // What each cell prints, and what its title does.
  const cells = (...values: number[]) => drawnCells(values).map(cell => [cell.textContent, said(cell)[0]])

  it('prints whole in its cell, and to a tenth in its title', () => {
    expect(cells(37.46)).toEqual([['37%', '37.5%']])
  })

  // One and two buyers of 300 are 0.3% and 0.7%. With no share over 1 to go by, they were taken for parts of 1.
  it('is out of 100, also where none is over 1%', () => {
    expect(cells(0, 100 / 300, 200 / 300, 1)).toEqual([
      ['0%', '0.0%'],
      ['0.3%', '0.3%'],
      ['0.7%', '0.7%'],
      ['1%', '1.0%'],
    ])
  })

  it('reads as 0% only when nobody came back', () => {
    expect(cells(100, 0.97, 0.4, 0.01, 0)).toEqual([
      ['100%', '100.0%'],
      ['1%', '1.0%'],
      ['0.4%', '0.4%'],
      ['<0.1%', '<0.1%'],
      ['0%', '0.0%'],
    ])
  })

  // The cohort has 36 people.
  it('has in its title the range that likely holds the true one', () => {
    expect(drawnCells([50, 100, 0]).map(said)).toEqual([
      ['50.0%', 'likely 34.5–65.5%'],
      ['100.0%', 'likely 90.4–100.0%'],
      ['0.0%', 'likely 0.0–9.6%'],
    ])
  })

  it('has no such range at the start where that is a return itself, so that everybody is back', () => {
    const everybody = ['100.0%', 'likely 90.4–100.0%']
    expect(drawnCells([100, 100], true).map(said)).toEqual([['100.0%'], everybody])
    expect(drawnCells([100, 100]).map(said)).toEqual([everybody, everybody])
  })
})

// The server sends no point for a bucket nobody came back in.
describe('a cohort with gaps', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T10:30:00Z') }))
  afterEach(() => vi.useRealTimers())

  const table = (...args: Parameters<typeof draw>) => {
    const container = draw(...args)
    const texts = (cells: string, root: Element) => [...root.querySelectorAll(cells)].map(cell => cell.textContent)
    return {
      heads: texts('th', container).slice(2),
      rows: [...container.querySelectorAll('tbody tr')].map(row => texts('[title]', row)),
    }
  }

  const COHORTS = [
    cohortOf(day(19).toISOString(), [
      [day(19), 100],
      [day(21), 11.1],
      [day(22), 2.8],
    ]),
    // Nobody came back.
    cohortOf(day(20).toISOString(), [[day(20), 0]]),
    cohortOf(day(21).toISOString(), [[day(21), 100]]),
  ]

  it('keeps each return under its own day, with 0% where nobody came back and nothing for a day to come', () => {
    const { heads, rows } = table(COHORTS, { to: new Date(day(23).getTime() - 1) })
    expect(heads).toEqual(['Start', '+1', '+2', '+3'])
    expect(rows).toEqual([
      ['100%', '0%', '11%', '3%'],
      ['0%', '0%', '0%', '–'],
      ['100%', '0%', '–', '–'],
    ])
    expect(screen.getByText('11%').title).toContain('Dec 21')
  })

  it('says nothing of a day that is not over until someone comes back', () => {
    // A 0 in its own day is how the server lists a cohort that nobody has come back from.
    const today = cohortOf(day(22).toISOString(), [[day(22), 0]])
    expect(table([...COHORTS, today], { to: day(22, 9) }).rows).toEqual([
      ['100%', '0%', '11%', '3%'],
      ['0%', '0%', '–', '–'],
      ['100%', '–', '–', '–'],
      ['–', '–', '–', '–'],
    ])
  })

  // A picked range runs to the end of its last day, and an app can date an event in the future.
  it('stops at the hour in progress, but for a later one that someone came back in', () => {
    const cohort = (...back: [Date, number][]) => cohortOf(day(26, 8).toISOString(), [[day(26, 8), 100], ...back])
    const today = { granularity: Granularity.HOUR, to: new Date(day(27).getTime() - 1) }
    expect(table([cohort()], today).rows).toEqual([['100%', '0%', '–']])
    expect(table([cohort([day(26, 12), 5])], today).rows).toEqual([['100%', '0%', '–', '–', '5%']])
  })

  it('names the cohort in each title as its row does, not as the server writes it', () => {
    const cohorts = [24, 25].map(d => cohortOf(day(d).toISOString(), [[day(d), 100]]))
    const cells = draw(cohorts, { to: day(26), startIsReturn: true }).querySelectorAll<HTMLElement>('tbody [title]')
    expect([...cells].map(cell => cell.title)).toEqual([
      'Dec 24, 2026 · Dec 24 · 100.0%',
      'Dec 24, 2026 · Dec 25 · 0.0% · likely 0.0–9.6%',
      'Dec 25, 2026 · Dec 25 · 100.0%',
      'Dec 25, 2026 · N/A',
    ])
  })

  // Its first return is two buckets on, as when the return event isn't the one that starts it.
  it.each([
    // The day between lasts 23 hours.
    ['days', Granularity.DAY, 'America/New_York', '2026-03-07T05:00:00Z', '2026-03-09T04:00:00Z'],
    ['weeks', Granularity.WEEK, 'America/New_York', '2026-10-25T04:00:00Z', '2026-11-08T05:00:00Z'],
    ['months', Granularity.MONTH, 'Asia/Kolkata', '2025-12-31T18:30:00Z', '2026-02-28T18:30:00Z'],
  ])("counts %s on the project's calendar", (_, granularity, timeZone, start, back) => {
    const cohorts = [cohortOf(start, [[new Date(back), 40]])]
    expect(table(cohorts, { granularity, timeZone, to: new Date(back) }).rows).toEqual([['0%', '0%', '40%']])
  })
})
