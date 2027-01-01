import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
  RetentionResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { i18n } from '@/lib/language'
import {
  DAY_RANGES,
  ON_OR_AFTER,
  PER_PAYING_PERSON,
  RETURN_BY_CAMPAIGN,
  RETURN_ON_SPEND,
  ROLLING_DAYS,
} from '@/test/retention-answers'
import { sentence } from '@/test/sentence'
import { shadeOfCell } from '@/test/shade'
import { speak } from '@/test/speak'
import { RetentionTotals } from './retention-totals'

const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
const { PER_PERSON } = RetentionMeasure

type Answer = Exclude<MessageInitShape<typeof RetentionResultSchema>, Message>

const cohort = (start: string, people: number, values: number[]) => ({
  cohort: `${start}+05:30`,
  cohortSize: people,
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

const asked = (breakdowns: string[] = [], second = sumOf('amount'), retentionMeasure = PER_PERSON) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.RETENTION,
    retentionMeasure,
    events: [
      { event: { kind: 'signup' }, aggregation: TOTAL },
      { event: { kind: 'purchase' }, ...second },
    ],
    breakdowns: breakdowns.map(property => ({ property })),
  })

type Shown = Partial<Omit<Parameters<typeof RetentionTotals>[0], 'result'>>
const table = (result: Answer, shown: Shown = {}) => (
  <RetentionTotals
    result={create(RetentionResultSchema, result)}
    spec={asked()}
    granularity={Granularity.DAY}
    timeZone="Asia/Kolkata"
    {...shown}
  />
)
const draw = (result: Answer, shown?: Shown) => render(table(result, shown))

type Spec = Exclude<MessageInitShape<typeof InsightQuerySpecSchema>, Message>
type Example = { at: string; spec: Spec; answer: Answer }
const drawExample = ({ at, spec, answer: result }: Example, more: Answer = {}, shown: Shown = {}, asks: Spec = {}) => {
  vi.setSystemTime(new Date(at))
  return draw(
    { ...result, ...more },
    { spec: create(InsightQuerySpecSchema, { ...spec, ...asks }), timeZone: 'UTC', ...shown },
  )
}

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
const linesAt = async (row: number, column: number, heading: string) => {
  fireEvent.pointerOver(document.querySelector(`[data-row="${row}"][data-column="${column}"]`) as Element)
  const head = await screen.findByText(heading)
  return [...(head.parentElement?.children ?? [])].slice(1).map(line => line.textContent)
}
const template = () => screen.getByRole('table').style.getPropertyValue('--paper-columns')
// How wide the browser makes each column on paper in a box of so many px, at the least. A space outside of all brackets
// is where the next one starts.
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
const names = () => read().map(([name]) => name)
const shade = (text: string) => shadeOfCell(screen.getAllByText(text)[0])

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
    expect(screen.getByRole('table', { name: 'Share of people so far' })).toBeTruthy()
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
    draw({ ...result, currencyCodes }, { spec: asked([], second, RetentionMeasure.TOTAL) })
    expect(screen.getByRole('table', { name })).toBeTruthy()
    expect(read()[1]).toEqual(['All days', '230', ...all])
    expect(read()[4]).toEqual(['Thu, Dec 24', '80', second.aggregation === SUM ? '$0.00' : '0', '', ''])
  })

  it('shortens a large number of events, and has it whole to point at', async () => {
    const spec = asked([], { aggregation: TOTAL }, RetentionMeasure.TOTAL)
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

    it.each<[string, Answer, InsightQuerySpec, number]>([
      ['a day', FIVE_DAYS, asked(), 1],
      ['a split', BY_PLAN, asked(['plan', 'team']), 1],
      ['a divided sum', RETURN_ON_SPEND.answer, create(InsightQuerySpecSchema, RETURN_ON_SPEND.spec), 2],
    ])('has a width for every cell of a row, for %s', (_, result, spec, beside) => {
      draw(result, { spec })
      expect(widthsIn(UPRIGHT)).toHaveLength(read()[0].length)
      expect(read()[1]).toHaveLength(read()[0].length)
      for (const row of screen.getAllByRole('row')) {
        expect(row.classList).toContain('print:grid-cols-(--paper-columns)')
        // A cell that goes on the screen has to stay here, or those after it would move up into its width.
        const goes = [...row.children].filter(cell => /(^| )(@\S+:)?hidden( |$)/.test(cell.className))
        expect(goes.map(cell => cell.classList.contains('print:block'))).toEqual(Array(beside).fill(true))
      }
    })

    // "27 mil" for 27K.
    it.each([
      ['en', ''],
      ['pt', '+4 +5'],
    ])('goes by how %s shortens a number', (locale, onItsSide) => {
      i18n.loadAndActivate({ locale, messages: {} })
      onTestFinished(() => i18n.loadAndActivate({ locale: 'en', messages: {} }))
      draw(rising(300), { spec: asked([], { aggregation: TOTAL }, RetentionMeasure.TOTAL) })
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
    // As the server sends them, by name.
    const breakdown = { plan: 'pro', team: '' }
    const series = [{ breakdown, overall: total(5, [1]), cohorts: [day('2026-12-22', 5, [1])] }]
    draw({ overall: total(5, [1]), series }, { spec: asked(['team', 'plan']) })
    expect(names()).toEqual(['team / plan', 'All', '(not set) / pro'])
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

  // The one that the cell has comes first, and more exactly than there. A share has the range that likely holds the true
  // one, of the people who are old enough.
  it.each([
    ['how often', { aggregation: TOTAL }, TIMES, ['Times per person: 1.14', 'Total events: 170']],
    [
      'how many of them',
      { aggregation: UNIQUE_USERS },
      SHARES,
      ['Share of people: 11.3%', 'likely 7.2–17.4%', 'Number of people: 17'],
    ],
  ])('says %s both ways, per person and in total', async (_, second, result, values) => {
    draw(result, { spec: asked([], second) })
    expect(await lines()).toEqual(['All days · +1', ...values, FROM])
  })

  it.each([
    ['a sum', sumOf('amount'), { ...TOTALS, currencyCodes: ['USD'] }, ['Sum: $180.00', 'Sum per person: $1.20']],
    ['events', { aggregation: TOTAL }, TOTALS, ['Total events: 180', 'Times per person: 1.2']],
    [
      'people',
      { aggregation: UNIQUE_USERS },
      PEOPLE,
      ['Number of people: 22', 'Share of people: 14.7%', 'likely 9.9–21.2%'],
    ],
  ])('says %s both ways, in total and per person', async (_, second, result, values) => {
    draw(result, { spec: asked([], second, RetentionMeasure.TOTAL) })
    expect(await lines()).toEqual(['All days · +1', ...values, FROM])
  })

  // Worked out from their number, the share of 57 people in 57 is 100.00000000000001%.
  it('has no likely range at the start of the same event twice, in total either', async () => {
    const everybody = answer(total(57, [57, 57]), [day('2026-12-22', 57, [57, 57])], { currencyCodes: [] })
    const again = { event: { kind: 'signup' }, aggregation: UNIQUE_USERS }
    draw(everybody, { spec: asked([], again, RetentionMeasure.TOTAL) })
    const share = ['Number of people: 57', 'Share of people: 100.0%']
    expect(await linesAt(1, 0, 'Tue, Dec 22 · Start')).toEqual([...share, 'From 57 people'])
    expect(await linesAt(1, 1, 'Tue, Dec 22 · +1')).toEqual([...share, 'likely 93.7–100.0%', 'From 57 people'])
  })

  it('says until when a week goes, whose row has its first day alone', async () => {
    draw(answer(total(5, [1]), [cohort('2026-12-13T00:00:00', 5, [2])]), { granularity: Granularity.WEEK })
    pointAt('$2.00')
    expect(await screen.findByText('Dec 13 – Dec 19 · Start')).toBeTruthy()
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
  // The answer names the currency of the events, whatever of theirs is added up. What gmv is, its name doesn't say.
  it.each([
    ['amount', ['USD'], '$1.00', undefined],
    ['amount', [], '1.00', undefined],
    ['amount', ['EUR', 'INR', 'USD'], '1.00', 'Amounts in EUR, INR, and USD are added up without converting them.'],
    ['quantity', ['USD'], '1.00', undefined],
    ['quantity', ['EUR', 'USD'], '1.00', undefined],
    ['gmv', ['USD'], '1.00', undefined],
    ['gmv', ['EUR', 'USD'], '1.00', 'Amounts in EUR and USD are added up without converting them.'],
  ])('leave the %s in %j as %s, and say: %s', (property, currencyCodes, amount, line) => {
    draw({ ...FIVE_DAYS, currencyCodes }, { spec: asked([], sumOf(property)) })
    expect(read()[2][2]).toBe(amount)
    expect(screen.queryByText(/without converting them/)?.textContent).toBe(line)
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
    const { unmount } = draw(TOTALS, { spec: asked([], { aggregation: TOTAL }, RetentionMeasure.TOTAL) })
    expect(screen.queryByText(/count too|Refunds/)).toBeNull()
    unmount()
    const spec = asked([], sumOf('amount'), RetentionMeasure.TOTAL)
    draw({ ...TOTALS, currencyCodes: ['USD'] }, { spec })
    expect(screen.getByText("Refunds aren't taken off.")).toBeTruthy()
  })

  it('have no space between them in Chinese', () => {
    speak('zh')
    draw(FIVE_DAYS)
    expect(screen.getByText(/退款未扣除。/).textContent).toMatch(/。\S/)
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

describe('a sum per person who did it', () => {
  const JOINED = 'People count once they have done the second event, so a number falls when somebody joins with less.'

  it('has a dash where nobody has done it yet, in no shade', () => {
    drawExample(PER_PAYING_PERSON)
    expect(read()).toEqual([
      ['Day', 'People', 'Start', '+1'],
      ['All days', '3', '$10.00', '$8.00'],
      ['Thu, Jan 1', '2', '$10.00', '$8.00'],
      ['Fri, Jan 2', '1', '–', ''],
    ])
    expect(['$10.00', '$8.00'].map(shade)).toEqual([100, 80])
    expect(shade('–')).toBeUndefined()
    expect(screen.getByText('–').className).toContain('text-muted-foreground')
    expect(screen.getByText('$8.00', { selector: '[data-row="1"]' }).className).not.toContain('text-muted-foreground')
    expect(screen.getByRole('table', { name: 'Sum of amount per person who did it' })).toBeTruthy()
  })

  it('says how many had done it by then, whose sum it is', async () => {
    drawExample(PER_PAYING_PERSON)
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Start')).toEqual([
      'Sum per person who did it: $10.00',
      'Sum: $10.00',
      '1 of 2 people had done it.',
    ])
    expect(await linesAt(0, 1, 'All days · +1')).toEqual([
      'Sum per person who did it: $8.00',
      'Sum: $16.00',
      '2 of 2 people had done it. 1 more started too recently.',
    ])
    expect(await linesAt(2, 0, 'Fri, Jan 2 · Start')).toEqual(['0 of 1 person had done it.'])
  })

  it('says how often they have done it, where that is counted', async () => {
    const [first, { event }] = PER_PAYING_PERSON.spec.events
    drawExample(PER_PAYING_PERSON, { currencyCodes: [] }, {}, { events: [first, { event, aggregation: TOTAL }] })
    expect(screen.getByRole('table', { name: 'Times per person who did it' })).toBeTruthy()
    expect((await linesAt(0, 1, 'All days · +1')).slice(0, 2)).toEqual([
      'Times per person who did it: 8',
      'Total events: 16',
    ])
  })

  it('says why a number falls, and not that those who never did it count', () => {
    drawExample(PER_PAYING_PERSON)
    expect(screen.getByText(`${JOINED} Refunds aren't taken off.`)).toBeTruthy()
    expect(screen.queryByText(/count too|Totals can fall/)).toBeNull()
  })

  it('says so in a tile where one falls that is on screen', () => {
    const rises = { ...PER_PAYING_PERSON.answer.overall, values: [6, 8] }
    const { series } = PER_PAYING_PERSON.answer
    const { unmount } = drawExample(PER_PAYING_PERSON, {}, { compact: true })
    expect(screen.getByText(JOINED)).toBeTruthy()
    unmount()

    const byPlan = { overall: rises, series: [{ ...series[0], breakdown: { plan: 'pro' }, overall: rises }] }
    drawExample(PER_PAYING_PERSON, byPlan, { compact: true }, { breakdowns: [{ property: 'plan' }] })
    expect(screen.queryByText(JOINED)).toBeNull()
    // The days of the value, one of which falls.
    fireEvent.click(screen.getByRole('button', { name: 'pro' }))
    expect(screen.getByText(JOINED)).toBeTruthy()
  })

  // Fewer days are old enough for the second column, so fewer people had done it, and that is another reason.
  it('says of a total over fewer people that it falls for that too', () => {
    const overall = { ...PER_PAYING_PERSON.answer.overall, convertedPersonCounts: [2n, 1n] }
    drawExample(PER_PAYING_PERSON, { overall })
    expect(screen.getByText(/^Totals can fall, since a column counts only the days/)).toBeTruthy()
  })
})

describe('who came back then or later', () => {
  const TODAY = 'What people do today counts too, so these numbers can still rise.'

  it('is a share of the people, darkest at the highest after the start', () => {
    drawExample(ON_OR_AFTER)
    expect(read()).toEqual([
      ['Day', 'People', 'Start', '+1', '+2', '+3'],
      ['All days', '4', '75%', '50%', '50%', '25%'],
      ['Thu, Jan 1', '4', '75%', '50%', '50%', '25%'],
    ])
    expect(screen.getByRole('table', { name: 'Came back that day or later' })).toBeTruthy()
    expect(screen.getByText(sentence('sign_up, then app_open'))).toBeTruthy()
    expect(['75%', '50%', '25%'].map(shade)).toEqual([100, 100, 50])
  })

  it('says how many they are', async () => {
    drawExample(ON_OR_AFTER)
    expect(await linesAt(1, 1, 'Thu, Jan 1 · +1')).toEqual([
      'Came back that day or later: 50.0%',
      'likely 15.0–85.0%',
      'Number of people: 2',
      'From 4 people',
    ])
  })

  it.each([
    [Granularity.HOUR, 'Came back that hour or later'],
    [Granularity.WEEK, 'Came back that week or later'],
    [Granularity.MONTH, 'Came back that month or later'],
  ])('is named by its columns, for granularity %s', (granularity, name) => {
    drawExample(ON_OR_AFTER, {}, { granularity })
    expect(screen.getByRole('table', { name })).toBeTruthy()
  })

  it('names one event twice, which people come back to', () => {
    drawExample(ON_OR_AFTER, {}, {}, { events: [ON_OR_AFTER.spec.events[1]] })
    expect(screen.getByText(sentence('app_open, then app_open'))).toBeTruthy()
  })

  it('says on the page alone that its numbers can still rise', () => {
    const { unmount } = drawExample(ON_OR_AFTER)
    expect(screen.getByText(`${TODAY} Older rows have had longer to come back.`)).toBeTruthy()
    // Every row goes down, which is no surprise.
    expect(screen.queryByText(/^Totals can|count too/)).toBeNull()
    unmount()
    drawExample(ON_OR_AFTER, {}, { compact: true })
    expect(screen.queryByText(/today/)).toBeNull()
  })

  // Only a row of several days can, where the younger ones drop out.
  it('explains a total that rises, also in a tile', () => {
    const overall = { personCount: 6n, values: [75, 50, 60], maturePersonCounts: [6n, 6n, 5n] }
    drawExample(ON_OR_AFTER, { overall }, { compact: true })
    expect(
      screen.getByText('Totals can rise, since a column counts only the days that are old enough for it.'),
    ).toBeTruthy()
  })
})

describe('who came back by 24-hour days', () => {
  it('has the shares of the people by position', async () => {
    drawExample(ROLLING_DAYS)
    expect(read()).toEqual([
      ['Day', 'People', 'Start', '+1'],
      ['All days', '2', '50%', '50%'],
      ['Thu, Jan 1', '2', '50%', '50%'],
    ])
    expect(screen.getByRole('table', { name: 'Came back' })).toBeTruthy()
    expect(shade('50%')).toBe(100)
    expect(await linesAt(1, 1, 'Thu, Jan 1 · +1')).toEqual([
      'Came back: 50.0%',
      'likely 9.5–90.5%',
      'Number of people: 1',
      'From 2 people',
    ])
  })

  // Everybody can also be back to another event by chance, and the next ones may not be.
  it('has a likely range at the start, but for that of one event alone', async () => {
    const { overall, series } = ROLLING_DAYS.answer
    const values = [100, 100]
    const cohorts = [{ ...series[0].cohorts[0], values }]
    const everybody = { overall: { ...overall, values }, series: [{ ...series[0], cohorts }] }
    const people = ['Number of people: 2', 'From 2 people']
    const measured = ['Came back: 100.0%', 'likely 34.2–100.0%', ...people]
    const { unmount } = drawExample(ROLLING_DAYS, everybody)
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Start')).toEqual(measured)
    unmount()
    drawExample(ROLLING_DAYS, everybody, {}, { events: [ROLLING_DAYS.spec.events[1]] })
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Start')).toEqual(['Came back: 100.0%', ...people])
    expect(await linesAt(1, 1, 'Thu, Jan 1 · +1')).toEqual(measured)
  })

  // Or two people of two would leave every other row pale.
  it('goes by how many people a share is of for its shades', () => {
    const [{ cohorts, overall }] = ROLLING_DAYS.answer.series
    const few = { ...cohorts[0], cohortSize: 2, values: [100, 100] }
    const many = { ...cohorts[0], cohort: '2026-01-02T00:00:00Z', cohortSize: 40, values: [100, 40] }
    const { unmount } = drawExample(ROLLING_DAYS, { series: [{ cohorts: [few, many] }] })
    expect(shade('40%')).toBe(100)
    unmount()

    const ofPlan = (plan: string, over: bigint, share: number) => ({
      breakdown: { plan },
      overall: { ...overall, personCount: 60n, values: [100, share], maturePersonCounts: [60n, over] },
    })
    const byPlan = { series: [ofPlan('free', 2n, 100), ofPlan('pro', 50n, 40)] }
    drawExample(ROLLING_DAYS, byPlan, {}, { breakdowns: [{ property: 'plan' }] })
    expect(shade('40%')).toBe(100)
  })

  it('goes by the start for its shades where nobody came back later', () => {
    const { overall, series } = ROLLING_DAYS.answer
    const cohorts = [{ ...series[0].cohorts[0], values: [50, 0] }]
    drawExample(ROLLING_DAYS, { overall: { ...overall, values: [50, 0] }, series: [{ ...series[0], cohorts }] })
    expect(['50%', '0%'].map(shade)).toEqual([100, 0])
  })
})

describe("a split's word", () => {
  const ofPlan = (plan: string, share: number, people = 400n, name = plan) => ({
    breakdown: { plan: name },
    overall: { personCount: people, values: [100, share], maturePersonCounts: [people, people] },
    cohorts: [{ cohort: '2026-01-01T00:00:00Z', cohortSize: Number(people), values: [100, share] }],
  })
  const PLANS = [ofPlan('free', 15), ofPlan('pro', 30), ofPlan('team', 31), ofPlan('(others)', 30, 400n, '$others')]
  const drawPlans = (series = PLANS, asks: Spec = {}) =>
    drawExample(ROLLING_DAYS, { series }, {}, { breakdowns: [{ property: 'plan' }], ...asks })
  const wordAt = async (row: number, column: number, heading: string) => {
    const lines = await linesAt(row, column, heading)
    return lines.find(line => line?.startsWith('Compared with the others'))
  }

  it('is said where its share is, held against all the others together', async () => {
    drawPlans()
    expect(await linesAt(1, 1, 'free · +1')).toEqual([
      'Came back: 15.0%',
      'likely 11.8–18.8%',
      'Number of people: 60',
      'Compared with the others: likely real',
      'From 400 people',
    ])
    expect(await wordAt(2, 1, 'pro · +1')).toBe('Compared with the others: could be chance')
  })

  it('is left out for everybody, for the others, and where all did it', async () => {
    drawPlans()
    expect(await wordAt(0, 1, 'All · +1')).toBeUndefined()
    expect(await wordAt(4, 1, '(others) · +1')).toBeUndefined()
    expect(await wordAt(1, 0, 'free · Start')).toBeUndefined()
    // The days of a value are a part of its people.
    fireEvent.click(screen.getByRole('button', { name: 'free' }))
    expect(await wordAt(2, 1, 'free · Thu, Jan 1 · +1')).toBeUndefined()
  })

  // One of two columns is enough for a split to look special.
  it('gets stricter with every further column', async () => {
    // Its chance is 0.017, against a line of 0.025 for two splits.
    const two = [ofPlan('free', 15, 100n), ofPlan('pro', 30, 100n)]
    const ranges = (count: number) => ({
      retentionDayRanges: Array.from({ length: count }, (_, i) => ({ firstDay: i + 1, lastDay: i + 1 })),
    })
    const inColumns = (count: number) =>
      two.map(plan => {
        const values = Array<number>(count).fill(plan.overall.values[1])
        return { ...plan, overall: { ...plan.overall, values, maturePersonCounts: values.map(() => 100n) } }
      })
    const { unmount } = drawPlans(inColumns(1), ranges(1))
    expect(await wordAt(1, 0, 'free · Day 1')).toBe('Compared with the others: likely real')
    unmount()
    drawPlans(inColumns(2), ranges(2))
    expect(await wordAt(1, 0, 'free · Day 1')).toBe('Compared with the others: could be chance')
  })

  it('is said of who did the second event so far too, also in a table of how many', async () => {
    const counted = { aggregation: UNIQUE_USERS }
    const { unmount } = draw({ overall: total(1600, [100, 26.5]), series: PLANS }, { spec: asked(['plan'], counted) })
    expect(await linesAt(1, 1, 'free · +1')).toEqual([
      'Share of people: 15.0%',
      'likely 11.8–18.8%',
      'Number of people: 60',
      'Compared with the others: likely real',
      'From 400 people',
    ])
    unmount()

    const series = PLANS.map(plan => ({ ...plan, overall: total(400, [400, 4 * plan.overall.values[1]]) }))
    const spec = asked(['plan'], counted, RetentionMeasure.TOTAL)
    draw({ overall: total(1600, [1600, 424]), series }, { spec })
    expect(await linesAt(1, 1, 'free · +1')).toEqual([
      'Number of people: 60',
      'Share of people: 15.0%',
      'likely 11.8–18.8%',
      'Compared with the others: likely real',
      'From 400 people',
    ])
    expect(await wordAt(2, 1, 'pro · +1')).toBe('Compared with the others: could be chance')
  })

  it('is left out for what is no share of the people', async () => {
    const { unmount } = draw(BY_PLAN, { spec: asked(['plan']) })
    expect(await wordAt(1, 1, 'free · +1')).toBeUndefined()
    unmount()
    draw(BY_PLAN, { spec: asked(['plan'], { aggregation: TOTAL }) })
    expect(await wordAt(1, 1, 'free · +1')).toBeUndefined()
  })
})

describe('ranges of days', () => {
  const RANGES = { retentionDayRanges: DAY_RANGES.spec.retentionDayRanges }
  const { series, overall } = DAY_RANGES.answer

  it('have a column each, whose name says which days it counts', async () => {
    drawExample(DAY_RANGES)
    expect(read()).toEqual([
      ['Day', 'People', 'Days 1–3', 'Days 4–7'],
      ['All days', '4', '50%', '0%'],
      ['Thu, Jan 1', '4', '50%', '0%'],
    ])
    expect(screen.getByRole('table', { name: 'Came back' })).toBeTruthy()
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Days 1–3')).toEqual([
      'Came back: 50.0%',
      'likely 15.0–85.0%',
      'Number of people: 2',
      'From 4 people',
    ])
  })

  it('have a likely range where everybody is back, but for one that has the start of the same event', async () => {
    const values = [100, 100]
    const events = [DAY_RANGES.spec.events[1]]
    const cohorts = [{ ...series[0].cohorts[0], values }]
    const retentionDayRanges = [
      { firstDay: 0, lastDay: 3 },
      { firstDay: 4, lastDay: 7 },
    ]
    const everybody = { overall: { ...overall, values }, series: [{ ...series[0], cohorts }] }
    const people = ['Number of people: 4', 'From 4 people']
    const { unmount } = drawExample(DAY_RANGES, everybody, {}, { retentionDayRanges, events })
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Days 0–3')).toEqual(['Came back: 100.0%', ...people])
    unmount()
    drawExample(DAY_RANGES, everybody, {}, { events })
    expect(await linesAt(1, 0, 'Thu, Jan 1 · Days 1–3')).toEqual(['Came back: 100.0%', 'likely 51.0–100.0%', ...people])
  })

  // Nearly everybody is back on the day they start, and every other day would be pale beside it.
  it.each([
    ['without the one that has the first day', { firstDay: 0, lastDay: 0 }, [100, 10, 5], [100, 100, 50]],
    ['by all of them where none has it', { firstDay: 1, lastDay: 1 }, [50, 10, 5], [100, 20, 10]],
  ])('are shaded %s', (_, first, values, shades) => {
    const counted = { ...overall, values, maturePersonCounts: [4n, 4n, 4n] }
    const cohorts = [{ ...series[0].cohorts[0], values }]
    const retentionDayRanges = [first, { firstDay: 2, lastDay: 7 }, { firstDay: 8, lastDay: 30 }]
    drawExample(DAY_RANGES, { overall: counted, series: [{ overall: counted, cohorts }] }, {}, { retentionDayRanges })
    expect(values.map(value => shade(`${value}%`))).toEqual(shades)
  })

  // Somebody chose it, so it says that it is still to come.
  it('have a column that is not over for anybody too', () => {
    const young = { ...overall, values: [50], maturePersonCounts: [4n] }
    const cohorts = [{ ...series[0].cohorts[0], values: [50] }]
    drawExample(DAY_RANGES, { overall: young, series: [{ overall: young, cohorts }] })
    expect(read()).toEqual([
      ['Day', 'People', 'Days 1–3', 'Days 4–7'],
      ['All days', '4', '50%', ''],
      ['Thu, Jan 1', '4', '50%', ''],
    ])
  })

  it('can go up and down, which is no surprise', () => {
    const twice = { ...overall, values: [2, 1, 3], maturePersonCounts: [4n, 3n, 2n] }
    const retentionDayRanges = [...RANGES.retentionDayRanges, { firstDay: 30, lastDay: 30 }]
    const times = {
      retentionDayRanges,
      retentionMeasure: PER_PERSON,
      events: [DAY_RANGES.spec.events[0], { event: { kind: 'purchase' }, aggregation: TOTAL }],
    }
    drawExample(DAY_RANGES, { overall: twice, series: [{ ...series[0], overall: twice }] }, {}, times)
    expect(read()[0]).toEqual(['Day', 'People', 'Days 1–3', 'Days 4–7', 'Day 30'])
    expect(screen.getByRole('table', { name: 'Times per person' })).toBeTruthy()
    expect(screen.queryByText(/^Totals can/)).toBeNull()
  })

  // "So far" would take in the days before.
  it('name a share of people by its own days', () => {
    const counted = { ...DAY_RANGES.spec.events[1], aggregation: UNIQUE_USERS }
    const events = [DAY_RANGES.spec.events[0], counted]
    drawExample(DAY_RANGES, {}, {}, { events, retentionMeasure: PER_PERSON })
    expect(screen.getByRole('table', { name: 'Share of people' })).toBeTruthy()
  })

  it('count only who did it on those days', async () => {
    drawExample(PER_PAYING_PERSON, {}, {}, RANGES)
    expect(await linesAt(0, 1, 'All days · Days 4–7')).toEqual([
      'Sum per person who did it: $8.00',
      'Sum: $16.00',
      '2 of 2 people did it in that time. 1 more started too recently.',
    ])
    // On other days other people do it, whether anybody joins or not.
    expect(screen.queryByText(/^People count once they have done the second event/)).toBeNull()
  })

  it.each([
    [
      'the last but one first, and never the last',
      6,
      ['Days 500–550'],
      ['Days 300–350', 'Days 400–450', 'Days 500–550'],
    ],
    ["those that aren't over for anybody first", 4, ['Days 600–650'], ['Days 300–350', 'Days 500–550', 'Days 600–650']],
  ])('leave out %s where paper has no room', (_, over, one, three) => {
    const retentionDayRanges = [1, 2, 3, 4, 5, 6].map(n => ({ firstDay: 100 * n, lastDay: 100 * n + 50 }))
    const values = Array<number>(over).fill(1234.5)
    const wide = { ...overall, values, maturePersonCounts: values.map(() => 4n) }
    const summed = { events: PER_PAYING_PERSON.spec.events, retentionMeasure: PER_PERSON, retentionDayRanges }
    const cohorts = [{ ...series[0].cohorts[0], values }]
    drawExample(DAY_RANGES, { overall: wide, series: [{ overall: wide, cohorts }] }, {}, summed)
    expect(leftOut(760)).toEqual(one)
    expect(leftOut(600)).toEqual(three)
    expect(leftOut(1200)).toEqual([])
  })
})

describe('a sum divided by another event', () => {
  const inIndia = { property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }

  it('has what each row is divided by beside its people, and its sum as a share of that', () => {
    drawExample(RETURN_ON_SPEND)
    expect(read()).toEqual([
      ['Day', 'People', 'Divided by', 'Start', '+1'],
      ['All days', '3', '$30.00', '33%', '70%'],
      ['Thu, Jan 1', '2', '$20.00', '50%', '70%'],
      ['Fri, Jan 2', '1', '$10.00', '0%', ''],
    ])
    expect(screen.getByRole('table', { name: 'Sum of amount divided by ad_spend' })).toBeTruthy()
    expect(screen.getByText(sentence('sign_up, then purchase'))).toBeTruthy()
  })

  it('names an event that is only a filter', () => {
    const event = { filters: [inIndia] }
    drawExample(RETURN_ON_SPEND, {}, {}, { retentionSpend: { ...RETURN_ON_SPEND.spec.retentionSpend, event } })
    expect(screen.getByRole('table', { name: 'Sum of amount divided by Any event' })).toBeTruthy()
  })

  // By what they are divided by, the most first, as the server sends them.
  it('keeps the order of the campaigns, and says where there is nothing to divide by', () => {
    drawExample(RETURN_BY_CAMPAIGN)
    expect(read()).toEqual([
      ['$utmCampaign', 'People', 'Divided by', 'Start', '+1'],
      ['All', '4', '$30.00', '33%', '70%'],
      ['spring', '2', '$20.00', '50%', '70%'],
      ['summer', '1', '$10.00', '0%', ''],
      ['(not set)', '1', '$0.00', 'Nothing to divide by'],
    ])
    fireEvent.click(screen.getByRole('button', { name: '(not set)' }))
    expect(read().at(-1)).toEqual(['Thu, Jan 1', '1', '$0.00', 'Nothing to divide by'])
  })

  it('keeps a campaign that cost money and brought nobody, and waits for a day that is still going', () => {
    const wasted = {
      breakdown: { $utmCampaign: 'wasted' },
      overall: { personCount: 0n, spend: 50, values: [0], matureSpends: [50], maturePersonCounts: [0n] },
      cohorts: [
        { cohort: '2026-01-02T00:00:00Z', cohortSize: 0, spend: 50, values: [0] },
        { cohort: '2026-01-03T00:00:00Z', cohortSize: 0, spend: 5, values: [] },
      ],
    }
    drawExample(RETURN_BY_CAMPAIGN, { series: [wasted] })
    fireEvent.click(screen.getByRole('button', { name: 'wasted' }))
    expect(read().slice(2)).toEqual([
      ['wasted', '0', '$50.00', '0%', ''],
      ['Fri, Jan 2', '0', '$50.00', '0%', ''],
      ['Sat, Jan 3', '0', '$5.00', 'Not over yet'],
    ])
  })

  it('goes past 100%, and is darkest at the highest of its rows', () => {
    drawExample(RETURN_ON_SPEND, {
      series: [{ cohorts: [{ cohort: '2026-01-01T00:00:00Z', cohortSize: 2, spend: 20, values: [50, 1250.4] }] }],
    })
    expect(read()[2]).toEqual(['Thu, Jan 1', '2', '$20.00', '50%', '1250%'])
    expect(['1250%', '50%'].map(shade)).toEqual([100, 4])
  })

  it('says what is divided by what', async () => {
    drawExample(RETURN_BY_CAMPAIGN)
    // The people with nothing to divide by aren't too recent.
    expect(await linesAt(0, 0, 'All · Start')).toEqual([
      'Sum divided by another event: 33.3%',
      '$10.00 divided by $30.00',
      'From 3 of 4 people. The others started too recently, or there was nothing to divide by.',
    ])
    // By that of the cohorts old enough, not of all of them.
    expect(await linesAt(0, 1, 'All · +1')).toEqual([
      'Sum divided by another event: 70.0%',
      '$14.00 divided by $20.00',
      'From 2 of 4 people. The others started too recently, or there was nothing to divide by.',
    ])
    fireEvent.click(screen.getByRole('button', { name: 'spring' }))
    expect(await linesAt(2, 0, 'spring · Thu, Jan 1 · Start')).toEqual([
      'Sum divided by another event: 50.0%',
      '$10.00 divided by $20.00',
      'From 2 people',
    ])
  })

  it('has what it is divided by under the people, for a box with no room for either column', () => {
    drawExample(RETURN_ON_SPEND)
    expect(screen.getByText('2 people · $20.00')).toBeTruthy()
  })

  describe('in other currencies', () => {
    const warning = () => screen.queryByText(/without converting|says? (its|their) currency/)?.textContent
    const cells = () => [read()[2][2], read()[2][3]]

    it.each<[string[], string[], string | undefined, string]>([
      [['USD'], ['USD'], undefined, '$20.00'],
      [['INR'], ['USD'], 'Amounts in INR are divided by amounts in USD without converting them.', '$20.00'],
      [
        ['EUR', 'USD'],
        ['USD'],
        'Amounts in EUR and USD are divided by amounts in USD without converting them.',
        '$20.00',
      ],
      [
        ['USD'],
        ['EUR', 'USD'],
        'Amounts in USD are divided by amounts in EUR and USD without converting them.',
        '20.00',
      ],
      [
        ['EUR', 'USD'],
        ['EUR', 'USD'],
        'Amounts in EUR and USD are divided by amounts in EUR and USD without converting them.',
        '20.00',
      ],
      [['USD'], [], "Amounts in USD are divided by amounts that don't say their currency.", '20.00'],
      [[], ['USD'], "Amounts that don't say their currency are divided by amounts in USD.", '$20.00'],
      [[], [], 'Neither of the two sums says its currency.', '20.00'],
    ])('says of %j over %j: %s', (currencyCodes, spendCurrencyCodes, line, dividedBy) => {
      drawExample(RETURN_ON_SPEND, { currencyCodes, spendCurrencyCodes })
      expect(warning()).toBe(line)
      expect(cells()).toEqual([dividedBy, '50%'])
    })

    describe('where a sum can be no money', () => {
      const MIXED = 'Amounts in EUR and USD are added up without converting them.'
      const over = (aggregationProperty: string, amountProperty: string): Spec => {
        const { events, retentionSpend } = RETURN_ON_SPEND.spec
        const [first, second] = events
        return {
          events: [first, { ...second, aggregationProperty }],
          retentionSpend: { ...retentionSpend, amountProperty },
        }
      }

      it.each<[string, string, string[], string[], string | undefined]>([
        ['minutes', 'seats', [], [], undefined],
        ['amount', 'seats', ['USD'], [], undefined],
        ['minutes', 'amount', [], ['USD'], undefined],
        ['quantity', 'amount', ['EUR', 'USD'], ['USD'], undefined],
        ['amount', 'seats', ['EUR', 'USD'], [], MIXED],
        ['minutes', 'amount', [], ['EUR', 'USD'], MIXED],
        // A name that doesn't say goes by its currency.
        ['gmv', 'bill', ['INR'], ['USD'], 'Amounts in INR are divided by amounts in USD without converting them.'],
      ])('says of %s over %s in %j and %j: %s', (summed, dividedBy, currencyCodes, spendCurrencyCodes, line) => {
        drawExample(RETURN_ON_SPEND, { currencyCodes, spendCurrencyCodes }, {}, over(summed, dividedBy))
        expect(warning()).toBe(line)
      })

      // It would filter both events, and only one of them has a currency.
      it('offers no currency alone', () => {
        const codes = { currencyCodes: ['EUR', 'USD'], spendCurrencyCodes: [] }
        drawExample(RETURN_ON_SPEND, codes, { onCurrency: vi.fn() }, over('amount', 'seats'))
        expect(warning()).toBe(MIXED)
        expect(screen.queryByRole('button')).toBeNull()
      })
    })

    // There is no currency in an answer without a payment.
    it('says nothing while nobody has paid, or without anything to divide by', () => {
      const unpaid = { overall: { personCount: 1n, spend: 10, values: [0], matureSpends: [10] }, series: [] }
      const { unmount } = drawExample(RETURN_ON_SPEND, { ...unpaid, currencyCodes: [] })
      expect(warning()).toBeUndefined()
      unmount()
      const undivided = { overall: { personCount: 1n }, series: [] }
      drawExample(RETURN_ON_SPEND, { ...undivided, currencyCodes: ['INR'], spendCurrencyCodes: [] })
      expect(warning()).toBeUndefined()
    })

    it('has each of the two in its own', async () => {
      drawExample(RETURN_ON_SPEND, { currencyCodes: ['INR'] })
      expect(await linesAt(1, 0, 'Thu, Jan 1 · Start')).toContain('₹10.00 divided by $20.00')
    })

    it('offers those that both sides have, where the chart can be changed', () => {
      const onCurrency = vi.fn()
      const codes = { currencyCodes: ['EUR', 'INR', 'USD'], spendCurrencyCodes: ['EUR', 'GBP', 'USD'] }
      const { unmount } = drawExample(RETURN_ON_SPEND, codes)
      expect(screen.queryByRole('button')).toBeNull()
      unmount()
      drawExample(RETURN_ON_SPEND, codes, { onCurrency })
      expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Only EUR', 'Only USD'])
      fireEvent.click(screen.getByText('Only USD'))
      expect(onCurrency).toHaveBeenCalledExactlyOnceWith('USD')
    })
  })

  describe('that can read too low', () => {
    const SAME = 'Filter it the same way'
    const OWN_ROW = 'Filter that event in its own row too, if it has a property for this.'
    const { retentionSpend, events } = RETURN_ON_SPEND.spec
    const [first, second] = events
    const { EQUALS, GT, IN, IS_NOT_SET, IS_SET } = FilterOperator
    type Filter = { property: string; operator: FilterOperator; value?: string; values?: string[]; source?: number }
    const is = (property: string, value: string): Filter => ({ property, operator: EQUALS, value })
    const either = (property: string, ...values: string[]): Filter => ({ property, operator: IN, values })
    const isSet = (property: string): Filter => ({ property, operator: IS_SET })
    type Filters = Partial<Record<'chart' | 'people' | 'spend', Filter[]>>

    const drawFiltered = ({ chart = [], people = [], spend = [] }: Filters, shown: Shown = {}, kind = 'ad_spend') =>
      drawExample(RETURN_ON_SPEND, {}, shown, {
        filterGroups: [{ operator: LogicalOperator.AND, filters: chart }],
        events: [{ event: { ...first.event, filters: people } }, second],
        retentionSpend: { ...retentionSpend, event: { kind, filters: spend } },
      })
    const warning = () => screen.queryByText(sentence(/can read too low\.$/))?.textContent
    const low = (names: string) =>
      `People are filtered by ${names}, but the event you divide by isn't, so these numbers can read too low.`

    const spring = is('$utmCampaign', 'spring')
    const google = is('$utmSource', 'google')
    const seasons = ['spring', 'summer']
    const ofPeople = (filter: Filter) => ({ ...filter, source: PropertySource.PROFILE })
    const began = { ...is('$pathname', '/pricing'), source: PropertySource.SESSION_ENTRY }
    const ended = { ...is('$pathname', '/thanks'), source: PropertySource.SESSION_EXIT }

    it.each<[string, Filters, string]>([
      ['the chart by what that event may not have', { chart: [inIndia] }, '$country'],
      ['the chart by having that', { chart: [isSet('$country')] }, '$country'],
      ['the chart by having a trait', { chart: [ofPeople(isSet('campaign'))] }, 'campaign'],
      [
        'the chart by that, and that one by its source',
        { chart: [inIndia], spend: [is('source', 'google')] },
        '$country',
      ],
      [
        'the chart by that, and that one by its currency',
        { chart: [inIndia], spend: [is('currency', 'USD')] },
        '$country',
      ],
      ...['amount', 'clicks', 'impressions'].map<[string, Filters, string]>(count => [
        `the chart by that, and that one by its ${count}`,
        { chart: [inIndia], spend: [{ property: count, operator: GT, value: '0' }] },
        '$country',
      ]),
      ['the chart by a campaign', { chart: [spring] }, '$utmCampaign'],
      ['the first event by a campaign', { people: [spring] }, '$utmCampaign'],
      ["the first event by a project's own name for it", { people: [is('campaign', 'spring')] }, 'campaign'],
      [
        'the first event, and that one by something else',
        { people: [spring], spend: [is('source', 'google')] },
        '$utmCampaign',
      ],
      [
        "the first event, and that one by what pug doesn't know",
        { people: [spring], spend: [is('market', 'India')] },
        '$utmCampaign',
      ],
      [
        'the first event, and that one by having a campaign',
        { people: [spring], spend: [isSet('campaign')] },
        '$utmCampaign',
      ],
      [
        'both by a campaign, and the chart by more',
        { chart: [spring, inIndia], spend: [is('campaign', 'spring')] },
        '$country',
      ],
      // As a board leaves it, whose own filter goes on both.
      [
        'both by two campaigns, and the first event by one of them',
        { chart: [either('$utmCampaign', ...seasons)], people: [spring], spend: [either('campaign', ...seasons)] },
        '$utmCampaign',
      ],
      ['people by two things', { chart: [google], people: [spring] }, '$utmSource and $utmCampaign'],
      // Both go by $pathname, so it takes the names on their chips.
      ['the chart by where visits began and ended', { chart: [began, ended] }, 'Entry page and Exit page'],
      [
        'people by having no campaign',
        { people: [{ property: '$utmCampaign', operator: IS_NOT_SET }] },
        '$utmCampaign',
      ],
    ])('says so with filters on %s', (_, filters, names) => {
      for (const compact of [false, true]) {
        const { unmount } = drawFiltered(filters, { compact })
        expect(warning()).toBe(low(names))
        unmount()
      }
    })

    it.each<[string, Filters, string[]?]>([
      ['no filters', {}],
      ['the same one on both', { people: [spring], spend: [is('campaign', 'spring')] }],
      [
        'the same two on both',
        { chart: [spring], people: [google], spend: [is('source', 'google'), is('campaign', 'spring')] },
      ],
      ["a campaign spelled the ad network's way", { chart: [spring], spend: [is('campaign', 'Spring Sale')] }],
      ["the same one by a name pug doesn't know", { chart: [inIndia], spend: [is('market', 'India')] }],
      ['that one beside a source', { chart: [inIndia], spend: [is('source', 'google'), is('market', 'India')] }],
      ['the same one by the same name', { chart: [is('currency', 'USD')], spend: [is('currency', 'USD')] }],
      ['a currency in either case', { chart: [is('currency', 'USD')], spend: [either('currency', 'USD', 'usd')] }],
      [
        "one on people's own trait of that name",
        { chart: [ofPeople(is('campaign', 'spring'))], spend: [is('campaign', 'spring')] },
      ],
      // Each of these can be what makes the two match.
      ['people who came by any campaign', { people: [isSet('$utmCampaign')] }],
      ['a chart of people who came by any campaign', { chart: [isSet('$utmCampaign')] }],
      ['people who came to one page', { people: [is('$pathname', '/offer')] }],
      ['people who signed up from one place', { people: [is('source', 'navbar')] }],
      ['people who came by an ad, where that event names no medium', { people: [is('$utmMedium', 'cpc')] }, ['amount']],
      [
        'a campaign that it has by another name',
        { chart: [spring], spend: [is('campaign_name', 'Spring')] },
        ['amount', 'campaign_name'],
      ],
    ])('says nothing with %s', (_, filters, spendHas) => {
      drawFiltered(filters, { spendHas })
      expect(warning()).toBeUndefined()
    })

    it.each<[string, Filters, string[]?]>([
      ['where nobody knows what it has', { chart: [inIndia], people: [spring] }],
      ['where it has the property', { chart: [inIndia], people: [spring] }, ['amount', 'campaign']],
    ])('offers the same filter %s', (_, filters, spendHas) => {
      const onFilterSpend = vi.fn()
      const { unmount } = drawFiltered(filters, { onFilterSpend, spendHas })
      expect(warning()).toBe(low('$country and $utmCampaign'))
      expect(screen.queryByText(OWN_ROW)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: SAME }))
      expect(onFilterSpend).toHaveBeenCalledOnce()
      unmount()

      // A tile has no button, and its editor has the row.
      drawFiltered(filters, { spendHas })
      expect(warning()).toBe(low('$country and $utmCampaign'))
      expect(screen.queryByRole('button', { name: SAME })).toBeNull()
      expect(screen.getByText(OWN_ROW)).toBeTruthy()
    })

    it.each<[string, Filters, string, string[]?]>([
      ['it has no name for', { chart: [inIndia] }, '$country'],
      ['none of its events has', { chart: [is('$utmMedium', 'cpc')] }, '$utmMedium', ['amount', 'campaign']],
      ['asks for any value', { chart: [isSet('$country')] }, '$country'],
    ])('says where to filter it by what %s', (_, filters, names, spendHas) => {
      drawFiltered(filters, { onFilterSpend: vi.fn(), spendHas })
      expect(warning()).toBe(low(names))
      expect(screen.queryByRole('button', { name: SAME })).toBeNull()
      expect(screen.getByText(OWN_ROW)).toBeTruthy()
    })

    // A project can send what it spends as any event.
    it.each<[string, Filters, string[], string | undefined, boolean?]>([
      ['has the same tag', { people: [spring] }, ['cost', 'utm_campaign'], '$utmCampaign', true],
      ['has it by a plain name', { chart: [google] }, ['cost', 'campaign', 'source'], '$utmSource', true],
      [
        "has a project's own property",
        { people: [is('campaign_id', '7')] },
        ['cost', 'campaign_id'],
        'campaign_id',
        true,
      ],
      [
        'is filtered by that, but not by another',
        { chart: [inIndia], people: [is('campaign_id', '7')], spend: [is('campaign_id', '7')] },
        ['cost', 'campaign_id'],
        '$country',
      ],
      ["names campaigns the ad network's way", { people: [spring] }, ['cost', 'campaign_name'], '$utmCampaign'],
      ['names campaigns without their IDs', { people: [is('campaign_id', '7')] }, ['cost', 'campaign'], 'campaign_id'],
      [
        'is filtered by that name',
        { people: [spring], spend: [is('campaign_name', 'Spring')] },
        ['cost', 'campaign_name'],
        undefined,
      ],
      ['is filtered by the same tag', { people: [spring], spend: [is('campaign', 'spring')] }, ['campaign'], undefined],
      // Each of these can be what makes the two match: all of it can be for one source, or for ads.
      ['names no source', { people: [google] }, ['cost', 'campaign_name'], undefined],
      ['names no campaign', { people: [spring] }, ['cost'], undefined],
      ['is for people who came by any campaign', { people: [isSet('$utmCampaign')] }, ['campaign_name'], undefined],
      ['is all for ads, on a chart of any campaign', { chart: [isSet('$utmCampaign')] }, ['campaign_name'], undefined],
      ['is all for ads, on a chart of any source', { chart: [isSet('$utmSource')] }, ['campaign_name'], undefined],
      ['is all for ads, on a chart of any ID of one', { chart: [isSet('campaign_id')] }, ['campaign'], undefined],
      // Each can mean something else there, such as the button somebody pressed, so that is for the person to say.
      ['has a plain source too', { people: [is('source', 'navbar')] }, ['cost', 'source'], 'source'],
      ["has pug's own property too", { people: [is('$pathname', '/offer')] }, ['cost', '$pathname'], '$pathname'],
      ['has neither', { people: [is('source', 'navbar'), is('$pathname', '/offer')] }, ['cost', 'campaign'], undefined],
      ["has a person's trait by its name", { people: [ofPeople(is('market', 'IN'))] }, ['cost', 'market'], undefined],
      [
        'has an amount and a currency too',
        { people: [is('amount', '50'), is('currency', 'USD')] },
        ['amount', 'currency'],
        undefined,
      ],
      // Nothing says that what it adds up is spent on ads.
      ['says nothing of ads', { chart: [isSet('$utmCampaign')] }, ['cost'], '$utmCampaign'],
    ])('goes by what any other event has, which %s', (_, filters, spendHas, names, offers = false) => {
      drawFiltered(filters, { onFilterSpend: vi.fn(), spendHas }, 'marketing_cost')
      expect(warning()).toBe(names && low(names))
      expect(!!screen.queryByRole('button', { name: SAME })).toBe(offers)
      expect(!!screen.queryByText(OWN_ROW)).toBe(!!names && !offers)
    })
  })

  describe('under its table', () => {
    const EVERYBODY =
      'Everybody who did the first event counts. If the event you divide by is about only some of them, filter the first event or add a breakdown.'
    const REFUNDS = "Refunds aren't taken off."

    it('says that everybody counts, on the page alone', () => {
      const { unmount } = drawExample(RETURN_ON_SPEND)
      expect(screen.getByText(`${EVERYBODY} ${REFUNDS}`)).toBeTruthy()
      expect(screen.queryByText(/never did the second event/)).toBeNull()
      unmount()
      drawExample(RETURN_ON_SPEND, {}, { compact: true })
      expect(screen.queryByText(/^Everybody|count too|Refunds/)).toBeNull()
    })

    it('leaves that out with a breakdown, and where the first event is filtered', () => {
      const { unmount } = drawExample(RETURN_BY_CAMPAIGN)
      expect(screen.getByText(REFUNDS)).toBeTruthy()
      unmount()
      const [first, second] = RETURN_ON_SPEND.spec.events
      const fromAds = [{ event: { ...first.event, filters: [inIndia] } }, second]
      drawExample(RETURN_ON_SPEND, {}, {}, { events: fromAds })
      expect(screen.getByText(REFUNDS)).toBeTruthy()
    })

    it('says how many events of each of the two could not be read', () => {
      const { unmount } = drawExample(RETURN_ON_SPEND, { skippedSpendEventCount: 1n, skippedEventCount: 3n })
      expect(screen.getByText("1 event to divide by isn't counted: it has no number to add up.")).toBeTruthy()
      expect(screen.getByText("3 events aren't counted: they have no number to add up.")).toBeTruthy()
      unmount()
      drawExample(RETURN_ON_SPEND, { skippedSpendEventCount: 2n }, { compact: true })
      expect(screen.getByText("2 events to divide by aren't counted: they have no number to add up.")).toBeTruthy()
    })
  })
})

describe('the shades', () => {
  it('are explained, and darkest at the highest value of a day', () => {
    draw(FIVE_DAYS)
    expect(screen.getByText('Low')).toBeTruthy()
    expect(screen.getByText('High')).toBeTruthy()
    expect(['$2.50', '$2.40', '$1.00', '$0.00'].map(shade)).toEqual([100, 96, 40, 0])
  })

  it('go by the row of each value in a split, not by a day of one of them', () => {
    const [free, pro] = BY_PLAN.series
    const odd = { ...pro, cohorts: [day('2026-12-22', 1, [40, 40]), day('2026-12-23', 19, [2, 4])] }
    draw({ ...BY_PLAN, series: [free, odd] }, { spec: asked(['plan']) })
    expect(shade('$6.00')).toBe(100)
  })

  // In total it adds up the rows below it, so it would be the darkest whatever they are.
  it('leave out the first row of numbers in total', () => {
    draw(TOTALS, { spec: asked([], { aggregation: TOTAL }, RetentionMeasure.TOTAL) })
    expect(screen.getAllByText('260').map(shadeOfCell)).toEqual([undefined, 100])
  })

  it('compare the days of a value with days, where each is only a part of it', () => {
    const cohorts = [day('2026-12-22', 10, [100]), day('2026-12-23', 20, [200])]
    const plans = [
      { breakdown: { plan: 'free' }, overall: total(30, [300]), cohorts },
      { breakdown: { plan: 'pro' }, overall: total(5, [40]), cohorts: [day('2026-12-22', 5, [40])] },
    ]
    const spec = asked(['plan'], { aggregation: TOTAL }, RetentionMeasure.TOTAL)
    draw({ overall: total(35, [340]), series: plans }, { spec })
    fireEvent.click(screen.getByRole('button', { name: 'free' }))
    expect(['300', '200', '100'].map(shade)).toEqual([100, 100, 50])
  })

  it('are all the palest where nobody spent anything, with nothing to explain', () => {
    draw(answer(total(5, [0, 0]), [day('2026-12-24', 5, [0, 0])]))
    expect(screen.queryByText('Low')).toBeNull()
    expect(screen.getAllByText('$0.00').map(shadeOfCell)).toEqual([0, 0, 0, 0])
  })
})
