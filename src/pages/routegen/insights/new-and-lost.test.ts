import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity, NewAndLostResultSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { answerWith, type NewAndLostAnswer, periodFrom, WEEKS } from '@/test/new-and-lost-answers'
import { barsOf, barTitle, hasPeople, looksNewSince, newAndLostFigures, rowsOf } from './new-and-lost'

const { DAY, WEEK, MONTH } = Granularity

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

const answer = (init: NewAndLostAnswer = WEEKS) => create(NewAndLostResultSchema, init)
const bars = (init?: NewAndLostAnswer) => barsOf(answer(init))

const START = '2026-12-13T00:00:00Z'
type Counts = Parameters<typeof periodFrom>[1]
const figuresOf = (granularity: Granularity, ...counts: Counts[]) => {
  const periods = counts.map(each => periodFrom(START, each))
  return newAndLostFigures(bars(answerWith(granularity, periods)), granularity)
}
const rows = (granularity: Granularity, counts: Counts) =>
  rowsOf(bars(answerWith(granularity, [periodFrom(START, counts)]))[0], granularity).map(({ label, value }) => [
    label,
    value,
  ])

describe('the bars', () => {
  it('has who was new, came back, stayed and was lost in each week', () => {
    expect(bars()[2]).toEqual({ start: new Date(START), newcomers: 500, returned: 60, stayed: 1200, lost: 300 })
  })

  it('tells a week that lost nobody from one that is not over', () => {
    const [nobody, running] = bars(
      answerWith(WEEK, [periodFrom(START, [1, 0, 9, 0]), periodFrom('2026-12-20T00:00:00Z', [0, 0, 4])]),
    )
    expect(nobody.lost).toBe(0)
    expect(running.lost).toBeUndefined()
  })

  it('knows whether anybody was there, if only to be lost', () => {
    expect(hasPeople(bars(answerWith(WEEK, [periodFrom(START, [0, 0, 0, 0])])))).toBe(false)
    expect(hasPeople(bars(answerWith(WEEK, [])))).toBe(false)
    expect(hasPeople(bars(answerWith(WEEK, [periodFrom(START, [0, 0, 0, 2])])))).toBe(true)
    expect(hasPeople(bars(answerWith(WEEK, [periodFrom(START, [0, 0, 3])])))).toBe(true)
  })
})

describe('the figures', () => {
  it('heads the chart with who came less who was lost in the last full week, and its four numbers', () => {
    expect(newAndLostFigures(bars(), WEEK)).toEqual({
      headline: '+260',
      unit: 'people in the last full week',
      ratio: '1.9 came for each one lost',
      groups: [
        { group: 'newcomers', label: 'New', value: '500' },
        { group: 'returned', label: 'Back after a break', value: '60' },
        { group: 'stayed', label: 'Stayed', value: '1,200' },
        { group: 'lost', label: 'Lost', value: '300' },
      ],
    })
  })

  it('names the last full day or month as such', () => {
    expect(figuresOf(DAY, [500, 60, 1200, 300]).unit).toBe('people on the last full day')
    expect(figuresOf(MONTH, [500, 60, 1200, 300]).unit).toBe('people in the last full month')
  })

  it('says person where it is one, more or less', () => {
    const { headline, unit } = figuresOf(WEEK, [2, 0, 7, 1])
    expect([headline, unit]).toEqual(['+1', 'person in the last full week'])
    const fewer = figuresOf(WEEK, [0, 1, 7, 2])
    expect([fewer.headline, fewer.unit]).toEqual(['−1', 'person in the last full week'])
  })

  it('writes a loss with a minus, and how few came for each one lost', () => {
    const { headline, ratio } = figuresOf(WEEK, [1000, 46, 500, 2280])
    expect([headline, ratio]).toEqual(['−1,234', '0.46 came for each one lost'])
  })

  // "0 people in the last full week" would read as if nobody had been there.
  it('says that nothing changed, and not that nobody came', () => {
    const { headline, unit, ratio } = figuresOf(WEEK, [40, 10, 900, 50])
    expect([headline, unit, ratio]).toEqual(['±0', 'people in the last full week', '1.0 came for each one lost'])
  })

  it('has nothing to say per lost person where nobody was lost', () => {
    expect(figuresOf(WEEK, [40, 10, 900, 0])).toMatchObject({ headline: '+50', ratio: undefined })
  })

  it('says who came so far where no week is over', () => {
    expect(figuresOf(WEEK, [270, 35, 815])).toEqual({
      headline: '1,120',
      unit: 'people so far this week',
      ratio: undefined,
      groups: [
        { group: 'newcomers', label: 'New', value: '270' },
        { group: 'returned', label: 'Back after a break', value: '35' },
        { group: 'stayed', label: 'Stayed', value: '815' },
        { group: 'lost', label: 'Lost', value: '–' },
      ],
    })
    expect(figuresOf(DAY, [1, 0, 0])).toMatchObject({ headline: '1', unit: 'person so far today' })
    expect(figuresOf(MONTH, [1, 0, 2])).toMatchObject({ headline: '3', unit: 'people so far this month' })
  })
})

describe('what the hover says of a bar', () => {
  it('has the four groups, all who were there, which share of the week before was lost, and the change', () => {
    expect(rows(WEEK, [500, 60, 1200, 300])).toEqual([
      ['New', '500'],
      ['Back after a break', '60'],
      ['Stayed', '1,200'],
      ['Active', '1,760'],
      ['Lost', '300'],
      ['of the week before', '20%'],
      ['Change', '+260'],
    ])
  })

  it('says of a week that is not over that Lost comes later, and nothing that follows from it', () => {
    expect(rows(WEEK, [270, 35, 815])).toEqual([
      ['New', '270'],
      ['Back after a break', '35'],
      ['Stayed', '815'],
      ['Active so far', '1,120'],
      ['Lost', 'known when it ends'],
    ])
  })

  it('names the day or the month before', () => {
    expect(rows(DAY, [5, 0, 3, 1])).toContainEqual(['of the day before', '25%'])
    expect(rows(MONTH, [5, 0, 3, 1])).toContainEqual(['of the month before', '25%'])
  })

  it('has no share of a week in which nobody was there', () => {
    expect(rows(WEEK, [5, 1, 0, 0]).map(([label]) => label)).toEqual([
      'New',
      'Back after a break',
      'Stayed',
      'Active',
      'Lost',
      'Change',
    ])
  })

  it('writes no change without a sign', () => {
    expect(rows(WEEK, [3, 1, 10, 4])).toContainEqual(['Change', '0'])
  })

  it('knows which rows have the colour of a group', () => {
    const [bar] = bars(answerWith(WEEK, [periodFrom(START, [5, 1, 3, 2])]))
    expect(rowsOf(bar, WEEK).map(({ group }) => group)).toEqual([
      'newcomers',
      'returned',
      'stayed',
      undefined,
      'lost',
      undefined,
      undefined,
    ])
  })
})

describe('the name of a bar', () => {
  it('is the first and the last day of a week, a day, or a month', () => {
    const start = new Date(START)
    expect(barTitle(start, WEEK, 'UTC')).toBe('Dec 13 – Dec 19')
    expect(barTitle(start, DAY, 'UTC')).toBe('Sun, Dec 13')
    expect(barTitle(new Date('2026-12-01T00:00:00Z'), MONTH, 'UTC')).toBe('December')
  })

  it('goes by the days of the project, also in the week in which its clocks go back', () => {
    expect(barTitle(new Date('2026-12-12T18:30:00Z'), WEEK, 'Asia/Kolkata')).toBe('Dec 13 – Dec 19')
    expect(barTitle(new Date('2026-11-01T04:00:00Z'), WEEK, 'America/New_York')).toBe('Nov 1 – Nov 7')
  })

  it('has the year where it is another one', () => {
    expect(barTitle(new Date('2025-12-07T00:00:00Z'), WEEK, 'UTC')).toBe('Dec 7, 2025 – Dec 13, 2025')
    expect(barTitle(new Date('2025-12-07T00:00:00Z'), DAY, 'UTC')).toBe('Sun, Dec 7, 2025')
  })
})

describe('since when the event is known', () => {
  const since = (day: string) => ({ ...WEEKS, historyStartTime: timestampFromDate(new Date(`${day}T09:30:00Z`)) })
  const said = (init: NewAndLostAnswer) => looksNewSince(answer(init), bars(init))

  it('is said while the chart shows the four weeks after it, when too many look new', () => {
    expect(said(since('2026-12-02'))).toEqual(new Date('2026-12-02T09:30:00Z'))
    expect(said(since('2026-11-02'))).toEqual(new Date('2026-11-02T09:30:00Z'))
  })

  it('is not said of a chart that starts later than that', () => {
    expect(said(since('2026-10-31'))).toBeUndefined()
  })

  it('is not said when nobody ever did the event', () => {
    expect(said({ ...WEEKS, historyStartTime: undefined })).toBeUndefined()
    expect(looksNewSince(answer(), [])).toBeUndefined()
  })
})
