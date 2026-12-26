import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  AggregationType,
  CohortMetricsBasis,
  CohortMetricsResultSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import { sentence } from '@/test/sentence'
import { CohortMetrics } from './cohort-metrics'

const { TOTAL, UNIQUE_USERS, SUM } = AggregationType

type Answer = Exclude<MessageInitShape<typeof CohortMetricsResultSchema>, Message>

const cohort = (start: string, people: number, values: number[]) => ({
  startTime: timestampFromDate(new Date(`${start}+05:30`)),
  personCount: BigInt(people),
  values,
})
const day = (date: string, people: number, values: number[]) => cohort(`${date}T00:00:00`, people, values)
const total = (people: number, values: number[], mature: number[] = values.map(() => people)) => ({
  personCount: BigInt(people),
  values,
  maturePersonCounts: mature.map(BigInt),
})

// One group, or one for each value of a split.
const answer = (
  overall: ReturnType<typeof total>,
  cohorts: ReturnType<typeof cohort>[],
  more: Answer = {},
): Answer => ({
  overall,
  series: [{ overall, cohorts }],
  currencyCodes: ['USD'],
  ...more,
})

const FIVE_DAYS = answer(total(310, [248 / 290, 308 / 230, 310 / 150, 2.5], [290, 230, 150, 100]), [
  day('2026-12-22', 100, [1, 1.6, 1.9, 2.5]),
  day('2026-12-23', 50, [2, 2.4, 2.4]),
  day('2026-12-24', 80, [0, 0.35]),
  day('2026-12-25', 60, [0.8]),
  day('2026-12-26', 20, []),
])

const BY_PLAN = {
  overall: total(60, [2, 3]),
  series: [
    { breakdown: { plan: 'free' }, overall: total(30, [1, 1.5]), cohorts: [day('2026-12-22', 30, [1, 1.5])] },
    { breakdown: { plan: 'pro' }, overall: total(20, [4, 6]), cohorts: [day('2026-12-23', 20, [4, 6])] },
    { breakdown: { plan: '' }, overall: total(6, [1, 1]), cohorts: [day('2026-12-24', 6, [1, 1])] },
    { breakdown: { plan: '$others' }, overall: total(4, [0, 0]), cohorts: [day('2026-12-25', 4, [0, 0])] },
  ],
  currencyCodes: ['USD'],
} satisfies Answer

type Second = { event?: { kind: string }; aggregation?: AggregationType; aggregationProperty?: string }

const sumOf = (aggregationProperty: string): Second => ({ aggregation: SUM, aggregationProperty })

const asked = (breakdowns: string[] = [], second = sumOf('amount'), cohortMetricsBasis?: CohortMetricsBasis) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.COHORT_METRICS,
    cohortMetricsBasis,
    events: [
      { event: { kind: 'signup' }, aggregation: TOTAL },
      { event: { kind: 'purchase' }, ...second },
    ],
    breakdowns: breakdowns.map(property => ({ property })),
  })

type Shown = Partial<Omit<Parameters<typeof CohortMetrics>[0], 'result'>>
const table = (result: Answer, shown: Shown = {}) => (
  <CohortMetrics
    result={create(CohortMetricsResultSchema, result)}
    spec={asked()}
    granularity={Granularity.DAY}
    timeZone="Asia/Kolkata"
    {...shown}
  />
)
const draw = (result: Answer, shown?: Shown) => render(table(result, shown))

// The table as a wide box shows it. happy-dom knows no container queries, so it also has the number of people that
// only a narrow one draws, under the day.
const read = () =>
  screen.getAllByRole('row').map(row =>
    [...row.querySelectorAll(':is(th, td):not([aria-hidden])')].map(cell => {
      const wide = cell.cloneNode(true) as Element
      wide.querySelector('[class~="@md:hidden"]')?.remove()
      return wide.textContent
    }),
  )
const names = () => read().map(([name]) => name)
const shade = (text: string) => screen.getAllByText(text)[0].style.backgroundColor

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-26T12:00:00+05:30'))
})
afterEach(() => {
  vi.useRealTimers()
})

// What the same people did by the end of the same days, counted instead of added up: no currency, and nothing skipped.
const counted = (all: number[], mature: number[], ...days: number[][]) => {
  const dates = ['2026-12-22', '2026-12-23', '2026-12-24']
  return answer(
    total(230, all, mature),
    days.map((values, i) => day(dates[i], [100, 50, 80][i], values)),
    { currencyCodes: [] },
  )
}
const TIMES = counted([0.41, 1.136, 2.6], [230, 150, 100], [0.38, 1.1, 2.6], [0.6, 1.4], [0])
const SHARES = counted([6.52, 11.33, 21], [230, 150, 100], [8, 14, 21], [12, 16], [0.4])
// In total, where the first row adds up the days old enough.
const TOTALS = counted([68, 180, 260], [230, 150, 100], [38, 110, 260], [30, 70], [0])
const PEOPLE = counted([14, 22, 21], [230, 150, 100], [8, 14, 21], [6, 8], [0])

describe('the table', () => {
  it('has what the people of each day have spent by the end of the days after', () => {
    draw(FIVE_DAYS)
    expect(read()).toEqual([
      ['Day', 'People', 'Start', '+1', '+2', '+3'],
      ['All days', '310', '$0.86', '$1.34', '$2.07', '$2.50'],
      ['Tue, Dec 22', '100', '$1.00', '$1.60', '$1.90', '$2.50'],
      ['Wed, Dec 23', '50', '$2.00', '$2.40', '$2.40', ''],
      ['Thu, Dec 24', '80', '$0.00', '$0.35', '', ''],
      ['Fri, Dec 25', '60', '$0.80', '', '', ''],
      ['Sat, Dec 26', '20', 'Not over yet'],
    ])
    expect(screen.getByRole('table', { name: 'Sum of amount per person' })).toBeTruthy()
    expect(screen.getByText(sentence('signup, then purchase'))).toBeTruthy()
  })

  // No measure is how a tile that an assistant saved can say it.
  it.each([
    ['TOTAL', { aggregation: TOTAL }],
    ['no measure', {}],
  ])('has how often they did it, for %s', (_, second) => {
    draw(TIMES, { spec: asked([], second) })
    expect(screen.getByRole('table', { name: 'Times per person' })).toBeTruthy()
    expect(read().slice(1)).toEqual([
      ['All days', '230', '0.41', '1.1', '2.6'],
      ['Tue, Dec 22', '100', '0.38', '1.1', '2.6'],
      ['Wed, Dec 23', '50', '0.6', '1.4', ''],
      ['Thu, Dec 24', '80', '0', '', ''],
    ])
  })

  it('has how many of them have done it', () => {
    draw(SHARES, { spec: asked([], { aggregation: UNIQUE_USERS }) })
    expect(screen.getByRole('table', { name: 'Share of people' })).toBeTruthy()
    expect(read().slice(1)).toEqual([
      ['All days', '230', '7%', '11%', '21%'],
      ['Tue, Dec 22', '100', '8%', '14%', '21%'],
      ['Wed, Dec 23', '50', '12%', '16%', ''],
      ['Thu, Dec 24', '80', '0.4%', '', ''],
    ])
  })

  it.each([
    ['how much it comes to', sumOf('amount'), TOTALS, 'Sum of amount', ['$68.00', '$180.00', '$260.00']],
    ['how many events', { aggregation: TOTAL }, TOTALS, 'Total events', ['68', '180', '260']],
    ['how many people', { aggregation: UNIQUE_USERS }, PEOPLE, 'Number of people', ['14', '22', '21']],
  ])('has %s in total', (_, second, result, name, all) => {
    const currencyCodes = second.aggregation === SUM ? ['USD'] : []
    draw({ ...result, currencyCodes }, { spec: asked([], second, CohortMetricsBasis.TOTAL) })
    expect(screen.getByRole('table', { name })).toBeTruthy()
    expect(read()[1]).toEqual(['All days', '230', ...all])
    expect(read()[4]).toEqual(['Thu, Dec 24', '80', second.aggregation === SUM ? '$0.00' : '0', '', ''])
  })

  it('shortens a large number of events, and has it whole to point at', async () => {
    const spec = asked([], { aggregation: TOTAL }, CohortMetricsBasis.TOTAL)
    draw(answer(total(80, [12_345]), [day('2026-12-24', 80, [12_345])], { currencyCodes: [] }), { spec })
    fireEvent.pointerOver(screen.getAllByText('12.3K')[1])
    expect(await screen.findByText('Total events: 12,345')).toBeTruthy()
  })

  it("keeps the customer's words as they are in a page that a browser translates", () => {
    draw(FIVE_DAYS)
    for (const word of ['signup', 'purchase', 'amount']) {
      expect(screen.getByText(word).closest('[translate="no"]')).toBeTruthy()
    }
  })

  // An assistant can save one that is only a filter.
  it('names an event without a name', () => {
    draw(FIVE_DAYS, { spec: asked([], { event: { kind: '' }, ...sumOf('amount') }) })
    expect(screen.getByText(sentence('signup, then Any event'))).toBeTruthy()
  })

  describe('on paper, which has no scrollbar', () => {
    const template = () => screen.getByRole('table').style.getPropertyValue('--paper-columns')
    // How wide the browser makes each column in a box of so many px, at the least. A space outside of all brackets is
    // where the next one starts.
    const widthsIn = (box: number, rem = 16): number[] => {
      let depth = 0
      const columns = [...template()].map(sign => {
        depth += Number(sign === '(') - Number(sign === ')')
        return sign === ' ' && depth === 0 ? ',' : sign
      })
      const sums = columns
        .join('')
        .replaceAll('100%', `${box}`)
        .replace(/([\d.]+)rem/g, `($1*${rem})`)
        .replaceAll('px', '')
      const clamp = (least: number, wanted: number, most: number) => Math.max(least, Math.min(wanted, most))
      return new Function('clamp', 'minmax', `return [${sums}]`)(clamp, (least: number) => least)
    }
    const leftOut = (box: number) => {
      const widths = widthsIn(box)
      return read()[0].filter((_, i) => i > 1 && widths[i] === 0)
    }
    const rising = (each: number, start = '2026-08-01') => {
      const values = Array.from({ length: 91 }, (_, n) => n * each)
      return answer(total(100, values), [day(start, 100, values)])
    }
    // What the sheets leave the table: A4 upright, and Letter on its side.
    const UPRIGHT = 712
    const ON_ITS_SIDE = 958

    // "$900.00" takes more room than "$4.50".
    it.each([
      [0.05, '+4 +5 +6 +21 +45', ''],
      [20, '+2 +4 +5 +6 +21 +45', '+4 +5'],
    ])('leaves out what would be cut off, at %s a day', (each, upright, onItsSide) => {
      draw(rising(each))
      expect(leftOut(UPRIGHT).join(' ')).toBe(upright)
      expect(leftOut(ON_ITS_SIDE).join(' ')).toBe(onItsSide)
      expect(leftOut(1200)).toEqual([])
    })

    it('never runs over the edge', () => {
      draw(rising(20))
      const over = Array.from({ length: 1100 }, (_, i) => 160 + i).filter(
        box => widthsIn(box).reduce((sum, width) => sum + width) > box,
      )
      expect(over).toEqual([])
    })

    it('shows all of a column or nothing of it, however little room is left', () => {
      draw(rising(20))
      const whole = widthsIn(2000)
      for (const at of whole.keys()) {
        let [without, within] = [0, 2000]
        while (within - without > 0.0001) {
          const box = (without + within) / 2
          if (widthsIn(box)[at] > 0) within = box
          else without = box
        }
        expect(widthsIn(within)[at]).toBe(whole[at])
      }
    })

    it.each([
      ['a day', FIVE_DAYS, asked()],
      ['a split', BY_PLAN, asked(['plan', 'team'])],
    ])('has a width for every cell of a row, for %s', (_, result, spec) => {
      draw(result, { spec })
      expect(widthsIn(UPRIGHT)).toHaveLength(read()[0].length)
      expect(read()[1]).toHaveLength(read()[0].length)
      for (const row of screen.getAllByRole('row')) {
        expect(row.classList).toContain('print:grid-cols-(--paper-columns)')
        // A cell that goes on the screen has to stay here, or those after it would move up into its width.
        const goes = [...row.children].filter(cell => /(^| )(@\S+:)?hidden( |$)/.test(cell.className))
        expect(goes.map(cell => cell.classList.contains('print:block'))).toEqual([true])
      }
    })

    // "27 mil" for 27K.
    it.each([
      ['en', ''],
      ['pt', '+4 +5'],
    ])('goes by how %s shortens a number', (locale, onItsSide) => {
      i18n.loadAndActivate({ locale, messages: {} })
      onTestFinished(() => i18n.loadAndActivate({ locale: 'en', messages: {} }))
      draw(rising(300), { spec: asked([], { aggregation: TOTAL }, CohortMetricsBasis.TOTAL) })
      expect(leftOut(ON_ITS_SIDE).join(' ')).toBe(onItsSide)
    })

    it('leaves a longer date its room', () => {
      const { unmount } = draw(rising(20))
      const beside = leftOut(UPRIGHT).length
      unmount()
      draw(rising(20, '2025-08-01'))
      expect(leftOut(UPRIGHT)).toHaveLength(beside + 1)
    })

    it.each([
      ['value', 'a plan for the whole team', 'plan'],
      ['property', 'pro', 'subscription_plan_identifier'],
    ])("leaves a split's longer %s its room", (_, value, property) => {
      const by = (plan: string) => {
        const { overall, series = [] } = rising(20)
        return { overall, currencyCodes: ['USD'], series: series.map(one => ({ ...one, breakdown: { plan } })) }
      }
      const { unmount } = draw(by('pro'), { spec: asked(['plan']) })
      const beside = leftOut(UPRIGHT).length
      unmount()
      draw(by(value), { spec: asked([property]) })
      expect(leftOut(UPRIGHT)).toHaveLength(beside + 1)
    })

    it('grows with the font size of the browser, as its texts do', () => {
      const { unmount } = draw(rising(20))
      const widths = widthsIn(UPRIGHT)
      unmount()
      document.documentElement.style.fontSize = '20px'
      onTestFinished(() => {
        document.documentElement.style.fontSize = ''
      })
      draw(rising(20))
      const larger = widthsIn(UPRIGHT * 1.25, 20)
      expect(larger.map(width => (width / 1.25).toFixed(3))).toEqual(widths.map(width => width.toFixed(3)))
    })

    // In a narrow tile the number of people stands under the name, and leaves its room to two more values.
    it.each([
      [518, '+2 +3 +4 +5 +6 +14 +21 +45', true],
      [448, '+1 +2 +3 +4 +5 +6 +14 +21 +45 +60', true],
      [447, '+2 +3 +4 +5 +6 +14 +21 +45', false],
      [328, '+1 +2 +3 +4 +5 +6 +14 +21 +45 +60', false],
      [214, '+1 +2 +3 +4 +5 +6 +7 +14 +21 +30 +45 +60', false],
      [213, 'Start +1 +2 +3 +4 +5 +6 +7 +14 +21 +30 +45 +60', false],
    ])('fills a tile that is %i px wide', (box, heads, people) => {
      draw(rising(0.05))
      expect(leftOut(box).join(' ')).toBe(heads)
      expect(widthsIn(box)[1] > 0).toBe(people)
    })
  })

  it('still has its first column for today alone, whose values are to come', () => {
    draw(answer(total(20, []), [day('2026-12-26', 20, [])]))
    expect(read()).toEqual([
      ['Day', 'People', 'Start'],
      ['All days', '20', 'Not over yet'],
      ['Sat, Dec 26', '20', 'Not over yet'],
    ])
  })

  it('says the number of people under the day too, for a box with no room for the column', () => {
    draw(FIVE_DAYS)
    expect(screen.getByText('100 people')).toBeTruthy()
  })

  it('names the year of a day in another', () => {
    draw(answer(total(5, [1]), [day('2025-12-23', 5, [1])]))
    expect(names()).toContain('Tue, Dec 23, 2025')
  })

  it.each([
    [Granularity.HOUR, 'Hour', 'All hours', '2026-12-26T09:00:00', 'Dec 26, 09:00'],
    [Granularity.WEEK, 'Week', 'All weeks', '2026-12-13T00:00:00', 'Dec 13'],
    [Granularity.MONTH, 'Month', 'All months', '2026-11-01T00:00:00', 'November'],
  ])('goes by the granularity it was asked with: %s, %s', (granularity, head, all, start, name) => {
    draw(answer(total(5, [1]), [cohort(start, 5, [1])]), { granularity })
    expect(names().map(text => text?.replaceAll('\u00a0', ' '))).toEqual([head, all, name])
  })
})

describe('a split', () => {
  it('has a row for each value, the rest last', () => {
    draw(BY_PLAN, { spec: asked(['plan']) })
    expect(read()).toEqual([
      ['plan', 'People', 'Start', '+1'],
      ['All', '60', '$2.00', '$3.00'],
      ['free', '30', '$1.00', '$1.50'],
      ['pro', '20', '$4.00', '$6.00'],
      ['(not set)', '6', '$1.00', '$1.00'],
      ['(others)', '4', '$0.00', '$0.00'],
    ])
    // The customer's word stays as it is in a page that a browser translates, and ours doesn't.
    expect(screen.getByText('pro').closest('[translate="no"]')).toBeTruthy()
    expect(screen.getByText('(others)').closest('[translate="no"]')).toBeNull()
  })

  it('names both properties over their values', () => {
    const breakdown = { plan: 'pro', team: '' }
    const series = [{ breakdown, overall: total(5, [1]), cohorts: [day('2026-12-22', 5, [1])] }]
    draw({ overall: total(5, [1]), series }, { spec: asked(['plan', 'team']) })
    expect(names()).toEqual(['plan / team', 'All', 'pro / (not set)'])
    // Each is cut at the width of the values' names, or a long one would cover the table on a phone.
    expect(screen.getByTitle('plan').closest('th')).toBe(screen.getByTitle('team').closest('th'))
  })

  it('opens the days of a value, which stays open when the next answer has another order', () => {
    const { rerender } = draw(BY_PLAN, { spec: asked(['plan']) })
    const pro = () => screen.getByRole('button', { name: 'pro' })
    expect(pro().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(pro())
    expect(names()).toEqual(['plan', 'All', 'free', 'pro', 'Wed, Dec 23', '(not set)', '(others)'])

    const series = [...(BY_PLAN.series ?? [])].reverse()
    rerender(table({ ...BY_PLAN, series }, { spec: asked(['plan']) }))
    expect(pro().getAttribute('aria-expanded')).toBe('true')
    expect(names()).toEqual(['plan', 'All', '(others)', '(not set)', 'pro', 'Wed, Dec 23', 'free'])

    fireEvent.click(pro())
    expect(names()).not.toContain('Wed, Dec 23')
  })

  it('has a long name whole to point at', () => {
    const plan = 'the-plan-with-the-longest-name-of-all-'.repeat(3)
    const series = [{ breakdown: { plan }, overall: total(5, [1]), cohorts: [day('2026-12-22', 5, [1])] }]
    draw({ overall: total(5, [1]), series }, { spec: asked(['plan']) })
    expect(screen.getByTitle(plan)).toBeTruthy()
  })
})

describe('pointing at a value', () => {
  const pointAt = (text: string) => fireEvent.pointerOver(screen.getByText(text))

  it('says in a total how many of the people are old enough for it', async () => {
    draw(FIVE_DAYS)
    pointAt('$1.34')
    expect(await screen.findByText('From 230 of 310 people. The others started too recently.')).toBeTruthy()
    expect(screen.getByText('Sum per person: $1.34')).toBeTruthy()
    expect(screen.getByText('All days · +1')).toBeTruthy()
  })

  it('says how many people a day had, and an amount in full', async () => {
    draw(answer(total(80, [1234.5]), [day('2026-12-24', 80, [1234.5])]))
    fireEvent.pointerOver(screen.getAllByText('$1.2K')[1])
    expect(await screen.findByText('Sum per person: $1,234.50')).toBeTruthy()
    expect(screen.getByText('Thu, Dec 24 · Start')).toBeTruthy()
    expect(screen.getByText('From 80 people')).toBeTruthy()
  })

  const FROM = 'From 150 of 230 people. The others started too recently.'
  const lines = async () => {
    fireEvent.pointerOver(document.querySelector('[data-row="0"][data-column="1"]') as Element)
    await screen.findByText('All days · +1')
    return [...(screen.getByText('All days · +1').parentElement?.children ?? [])].map(line => line.textContent)
  }

  // The one that the cell has comes first, and more exactly than there.
  it.each([
    ['how often', { aggregation: TOTAL }, TIMES, ['Times per person: 1.14', 'Total events: 170']],
    ['how many of them', { aggregation: UNIQUE_USERS }, SHARES, ['Share of people: 11.3%', 'Number of people: 17']],
  ])('says %s both ways, per person and in total', async (_, second, result, values) => {
    draw(result, { spec: asked([], second) })
    expect(await lines()).toEqual(['All days · +1', ...values, FROM])
  })

  it.each([
    ['a sum', sumOf('amount'), { ...TOTALS, currencyCodes: ['USD'] }, ['Sum: $180.00', 'Sum per person: $1.20']],
    ['events', { aggregation: TOTAL }, TOTALS, ['Total events: 180', 'Times per person: 1.2']],
    ['people', { aggregation: UNIQUE_USERS }, PEOPLE, ['Number of people: 22', 'Share of people: 14.7%']],
  ])('says %s both ways, in total and per person', async (_, second, result, values) => {
    draw(result, { spec: asked([], second, CohortMetricsBasis.TOTAL) })
    expect(await lines()).toEqual(['All days · +1', ...values, FROM])
  })

  it('says until when a week goes, whose row has its first day alone', async () => {
    draw(answer(total(5, [1]), [cohort('2026-12-13T00:00:00', 5, [2])]), { granularity: Granularity.WEEK })
    pointAt('$2.00')
    expect(await screen.findByText('Dec 13 - Dec 19 · Start')).toBeTruthy()
  })

  it('names the value a day belongs to', async () => {
    draw(BY_PLAN, { spec: asked(['plan']) })
    fireEvent.click(screen.getByRole('button', { name: 'pro' }))
    fireEvent.pointerOver(screen.getAllByText('$6.00')[1])
    expect(await screen.findByText('pro · Wed, Dec 23 · +1')).toBeTruthy()
  })

  // It would open under the finger that scrolls the table.
  it('says nothing to a finger', async () => {
    draw(FIVE_DAYS)
    fireEvent.pointerOver(screen.getByText('$1.34'), { pointerType: 'touch' })
    await act(async () => {})
    expect(screen.queryByText('All days · +1')).toBeNull()
  })

  it('says nothing away from the values', async () => {
    draw(FIVE_DAYS)
    pointAt('$1.34')
    await screen.findByText('All days · +1')
    fireEvent.pointerOver(screen.getByText('Tue, Dec 22'))
    await waitFor(() => expect(screen.queryByText('All days · +1')).toBeNull())
  })
})

describe('events in several currencies', () => {
  const ADDED_UP = /are added up without converting them/

  it('say so above the table, and give plain numbers', () => {
    draw({ ...FIVE_DAYS, currencyCodes: ['EUR', 'INR', 'USD'] })
    expect(screen.getByText('Amounts in EUR, INR, and USD are added up without converting them.')).toBeTruthy()
    expect(read()[2]).toEqual(['Tue, Dec 22', '100', '1.00', '1.60', '1.90', '2.50'])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offer each of them on the page', () => {
    const onCurrency = vi.fn()
    draw({ ...FIVE_DAYS, currencyCodes: ['EUR', 'INR', 'USD'] }, { onCurrency })
    expect(screen.getByText('Amounts in 3 currencies are added up without converting them.')).toBeTruthy()
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([
      'Only EUR',
      'Only INR',
      'Only USD',
    ])
    fireEvent.click(screen.getByText('Only EUR'))
    expect(onCurrency).toHaveBeenCalledExactlyOnceWith('EUR')
  })

  it('are counted where there are too many to name', () => {
    const currencyCodes = ['AUD', 'CAD', 'CHF', 'EUR', 'GBP', 'INR', 'USD']
    const { unmount } = draw({ ...FIVE_DAYS, currencyCodes })
    expect(screen.getByText('Amounts in 7 currencies are added up without converting them.')).toBeTruthy()
    unmount()

    draw({ ...FIVE_DAYS, currencyCodes }, { onCurrency: vi.fn() })
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('To see one of them, filter the second event by its currency.')).toBeTruthy()
  })

  it('are no matter with one, or without a word of any', () => {
    const { unmount } = draw(FIVE_DAYS)
    expect(screen.queryByText(ADDED_UP)).toBeNull()
    unmount()
    draw({ ...FIVE_DAYS, currencyCodes: [] })
    expect(screen.queryByText(ADDED_UP)).toBeNull()
    expect(read()[2]).toEqual(['Tue, Dec 22', '100', '1.00', '1.60', '1.90', '2.50'])
  })

  // The answer names the currency of the events, whatever of theirs is added up.
  it("don't make money of a quantity", () => {
    const spec = asked([], sumOf('quantity'))
    const { unmount } = draw(FIVE_DAYS, { spec })
    expect(read()[2]).toEqual(['Tue, Dec 22', '100', '1.00', '1.60', '1.90', '2.50'])
    unmount()
    draw({ ...FIVE_DAYS, currencyCodes: ['EUR', 'USD'] }, { spec })
    expect(screen.queryByText(ADDED_UP)).toBeNull()
  })

  it("say so where a property's name doesn't tell whether it holds money, which has no sign then", () => {
    const spec = asked([], sumOf('gmv'))
    const { unmount } = draw(FIVE_DAYS, { spec })
    expect(read()[2]).toEqual(['Tue, Dec 22', '100', '1.00', '1.60', '1.90', '2.50'])
    unmount()
    draw({ ...FIVE_DAYS, currencyCodes: ['EUR', 'USD'] }, { spec })
    expect(screen.getByText('Amounts in EUR and USD are added up without converting them.')).toBeTruthy()
  })
})

describe('the lines under the table', () => {
  const FALL = 'Totals can fall, since a column counts only the days that are old enough for it.'

  it('say how many events a sum leaves out', () => {
    const { unmount } = draw({ ...FIVE_DAYS, skippedEventCount: 1n })
    expect(screen.getByText("1 event isn't counted: it has no number to add up.")).toBeTruthy()
    unmount()
    draw({ ...FIVE_DAYS, skippedEventCount: 12n }, { compact: true })
    expect(screen.getByText("12 events aren't counted: they have no number to add up.")).toBeTruthy()
  })

  it('explain a total that falls, also in a tile', () => {
    draw(answer(total(30, [2, 1], [30, 10]), [day('2026-12-22', 10, [1, 1]), day('2026-12-23', 20, [2.5])]), {
      compact: true,
    })
    expect(screen.getByText(FALL)).toBeTruthy()
  })

  it('explain one that only a value of the split has', () => {
    const falls = { breakdown: { plan: 'pro' }, overall: total(9, [4, 3], [9, 4]), cohorts: [] }
    draw({ ...BY_PLAN, series: [...(BY_PLAN.series ?? []), falls] }, { spec: asked(['plan']) })
    expect(screen.getByText(FALL)).toBeTruthy()
  })

  // Three people who spent 9.99 each come to a hair more a person than one does.
  it("don't call it a fall when only the adding up differs", () => {
    draw(answer(total(4, [9.990000000000002, 9.99], [4, 1]), [day('2026-12-22', 1, [9.99, 9.99])]))
    expect(screen.queryByText(FALL)).toBeNull()
  })

  it("don't speak of a fall that no column shows", () => {
    const upTo26 = Array.from({ length: 27 }, (_, n) => (n === 25 ? 1 : 2))
    draw(answer(total(30, upTo26), [day('2026-11-30', 30, upTo26)]))
    expect(names()).toHaveLength(3)
    expect(screen.queryByText(FALL)).toBeNull()
  })

  it('say on the page alone who counts', () => {
    const EVERYBODY = 'People who never did the second event count too.'
    const { unmount } = draw(TIMES, { spec: asked([], { aggregation: TOTAL }) })
    expect(screen.getByText(EVERYBODY)).toBeTruthy()
    expect(screen.queryByText(/aren't counted|Totals can fall|Refunds/)).toBeNull()
    unmount()
    draw(TIMES, { spec: asked([], { aggregation: TOTAL }), compact: true })
    expect(screen.queryByText(EVERYBODY)).toBeNull()
  })

  it('say nothing of the kind for a share, which is of everybody', () => {
    draw(SHARES, { spec: asked([], { aggregation: UNIQUE_USERS }) })
    expect(screen.queryByText(/count too|Refunds/)).toBeNull()
  })

  it('leave out who counts where nothing is per person', () => {
    const { unmount } = draw(TOTALS, { spec: asked([], { aggregation: TOTAL }, CohortMetricsBasis.TOTAL) })
    expect(screen.queryByText(/count too|Refunds/)).toBeNull()
    unmount()
    const spec = asked([], sumOf('amount'), CohortMetricsBasis.TOTAL)
    draw({ ...TOTALS, currencyCodes: ['USD'] }, { spec })
    expect(screen.getByText("Refunds aren't taken off.")).toBeTruthy()
  })

  it("say of money that refunds aren't taken off", () => {
    const NOTE = "People who never did the second event count too. Refunds aren't taken off."
    const { unmount } = draw(FIVE_DAYS)
    expect(screen.getByText(NOTE)).toBeTruthy()
    unmount()
    const other = draw(FIVE_DAYS, { spec: asked([], sumOf('quantity')) })
    expect(screen.queryByText(/Refunds/)).toBeNull()
    other.unmount()
    // Without a currency nothing says that it is money.
    draw({ ...FIVE_DAYS, currencyCodes: [] })
    expect(screen.queryByText(/Refunds/)).toBeNull()
  })
})

describe('the shades', () => {
  it('are explained, and darkest at the highest value of a day', () => {
    draw(FIVE_DAYS)
    expect(screen.getByText('Low')).toBeTruthy()
    expect(screen.getByText('High')).toBeTruthy()
    expect([shade('$2.50'), shade('$2.40'), shade('$1.00'), shade('$0.00')]).toEqual([
      'var(--heat-7)',
      'var(--heat-7)',
      'var(--heat-3)',
      'var(--heat-1)',
    ])
  })

  it('go by the row of each value in a split, not by a day of one of them', () => {
    const [free, pro] = BY_PLAN.series
    const odd = { ...pro, cohorts: [day('2026-12-22', 1, [40, 40]), day('2026-12-23', 19, [2, 4])] }
    draw({ ...BY_PLAN, series: [free, odd] }, { spec: asked(['plan']) })
    expect(shade('$6.00')).toBe('var(--heat-7)')
  })

  // In total it adds up the rows below it, so it would be the darkest whatever they are.
  it('leave out the first row of numbers in total', () => {
    draw(TOTALS, { spec: asked([], { aggregation: TOTAL }, CohortMetricsBasis.TOTAL) })
    const cells = screen.getAllByText('260').map(cell => cell.style.backgroundColor)
    expect(cells).toEqual(['', 'var(--heat-7)'])
  })

  it('compare the days of a value with days, where each is only a part of it', () => {
    const cohorts = [day('2026-12-22', 10, [100]), day('2026-12-23', 20, [200])]
    const plans = [
      { breakdown: { plan: 'free' }, overall: total(30, [300]), cohorts },
      { breakdown: { plan: 'pro' }, overall: total(5, [40]), cohorts: [day('2026-12-22', 5, [40])] },
    ]
    const spec = asked(['plan'], { aggregation: TOTAL }, CohortMetricsBasis.TOTAL)
    draw({ overall: total(35, [340]), series: plans }, { spec })
    fireEvent.click(screen.getByRole('button', { name: 'free' }))
    expect([shade('300'), shade('200'), shade('100')]).toEqual(['var(--heat-7)', 'var(--heat-7)', 'var(--heat-4)'])
  })

  it('are all the palest where nobody spent anything, with nothing to explain', () => {
    draw(answer(total(5, [0, 0]), [day('2026-12-24', 5, [0, 0])]))
    expect(screen.queryByText('Low')).toBeNull()
    expect(screen.getAllByText('$0.00').map(cell => cell.style.backgroundColor)).toEqual(
      Array.from({ length: 4 }, () => 'var(--heat-1)'),
    )
  })

  it('are the palest for a value below nothing', () => {
    draw(answer(total(5, [1]), [day('2026-12-23', 3, [3]), day('2026-12-24', 2, [-2])]))
    expect(shade('-$2.00')).toBe('var(--heat-1)')
  })
})
