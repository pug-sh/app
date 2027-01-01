import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
  RetentionMeasure,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SUMS, TIMES } from '@/test/how-often-answers'
import { COUNTRIES } from '@/test/nested-answers'
import { WEEKS } from '@/test/new-and-lost-answers'
import { DAY_RANGES, PER_PAYING_PERSON, RETURN_ON_SPEND } from '@/test/retention-answers'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { byTry } from '@/test/tries'
import { EIGHT_WEEKS } from '@/test/weekday-hour-answers'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    insightsRPCAtom: atom({ query, getFilterSchema, getPropertyValues: async () => ({ values: [] }) }),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
    dashboardsRPCAtom: atom({ list: async () => ({ dashboards: [] }) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.ADMIN }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const NOW = new Date('2026-12-16T13:00:00Z')
const day = (ago: number) => new Date(NOW.getTime() - ago * 86_400_000)
const time = (ago: number) => timestampFromDate(day(ago))
const points = (...values: number[]) => values.map((value, i) => ({ time: time(values.length - i), value }))

type Result = MessageInitShape<typeof QueryResponseSchema>['result']
// Two currencies, an event without a number and a total that falls bring all of its lines.
const ADDED_UP: Result = {
  case: 'retention',
  value: {
    overall: { personCount: 30n, values: [2, 1], maturePersonCounts: [30n, 10n] },
    series: ['Chrome', '$others'].map(browser => ({
      breakdown: { $browser: browser },
      overall: { personCount: 15n, values: [2, 1], maturePersonCounts: [15n, 5n] },
      cohorts: [
        { cohort: day(2).toISOString(), cohortSize: 5, values: [1, 1] },
        { cohort: day(0).toISOString(), cohortSize: 10 },
      ],
    })),
    currencyCodes: ['EUR', 'USD'],
    skippedEventCount: 1n,
  },
}

const ANSWERS: Partial<Record<InsightType, Result>> = {
  [InsightType.TRENDS]: {
    case: 'trends',
    value: {
      series: [
        { eventIndex: 0, eventKind: 'visit', points: points(10, 30) },
        { eventIndex: 1, eventKind: 'signup', points: points(1, 9) },
      ],
    },
  },
  [InsightType.FUNNEL]: {
    case: 'funnel',
    value: {
      series: ['Chrome', 'Safari'].map(browser => ({
        breakdown: { $browser: browser },
        steps: [
          { eventKind: 'visit', total: 40 },
          { eventKind: 'signup', total: 9 },
        ],
      })),
    },
  },
  [InsightType.RETENTION]: {
    case: 'retention',
    value: {
      series: [
        {
          cohorts: [
            { cohort: '', cohortSize: 20, points: points(1, 0.5) },
            { cohort: '2026-12-15', cohortSize: 9, points: points(1) },
          ],
        },
      ],
    },
  },
  [InsightType.TOP_K]: {
    case: 'topK',
    value: {
      rows: [
        { dimensionValue: 'visit', value: 40 },
        { dimensionValue: '', value: 9 },
        { isOthers: true, value: 3 },
      ],
    },
  },
  [InsightType.USER_FLOW]: {
    case: 'userFlow',
    value: {
      nodes: [
        { id: '0:visit', label: 'visit', depth: 0 },
        { id: '1:signup', label: 'signup', depth: 1 },
        { id: '1:others', isOthers: true, depth: 1 },
      ],
      links: [
        { source: '0:visit', target: '1:signup', value: 9n },
        { source: '0:visit', target: '1:others', value: 3n },
      ],
    },
  },
}

// The letters of the events.
const LETTERS = ['A', 'B']

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const rows = (aggregation = AggregationType.TOTAL) =>
  ['visit', 'signup'].map(kind => ({ kind, filters: [], aggregation }))
const DAYS = `gr=${Granularity.DAY}&tf=${day(3).getTime()}&tt=${NOW.getTime()}`

const open = async (...search: string[]) => {
  window.history.replaceState(null, '', `/insights?${[DAYS, ...search].join('&')}`)
  render(
    <Provider store={createStore()}>
      <TooltipProvider>
        <Insights />
      </TooltipProvider>
    </Provider>,
  )
  await act(async () => {})
}
const answered = async (times = 1) => {
  await waitFor(() => expect(query).toHaveBeenCalledTimes(times))
  await act(async () => {})
}
const press = (name: string) =>
  act(async () => fireEvent.click(screen.getAllByRole('button', { name: new RegExp(wide(name)) })[0]))
const unmarked = () => unmarkedTexts().sort()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  speakTestLanguage()
  const events = ['visit', 'signup'].map((name, index) => ({ name, count: BigInt(9 - index) }))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  query
    .mockReset()
    .mockImplementation(async ({ spec }: QueryRequest) =>
      create(QueryResponseSchema, { result: spec && ANSWERS[spec.insightType] }),
    )
})
afterEach(() => vi.useRealTimers())

it('marks the text of a fresh Trends page except for the Any event row letter', async () => {
  await open()
  expect(unmarked()).toEqual(['A'])
})

it.each([
  ['trends', InsightType.TRENDS, LETTERS],
  ['funnel', InsightType.FUNNEL, LETTERS],
  ['retention', InsightType.RETENTION, LETTERS],
  ['top-k', InsightType.TOP_K, []],
  ['map', InsightType.MAP, []],
])('marks the text of a %s insight', async (_, type, others) => {
  await open(`it=${type}`, param('ef', rows()), param('bd', ['$browser']))
  await answered()
  expect(unmarked()).toEqual(others)
})

it('marks the text of the list of what a funnel counts once per', async () => {
  await open(`it=${InsightType.FUNNEL}`, param('ef', rows()))
  await answered()
  await press('^Count once per')
  expect(screen.getByText(new RegExp(wide('see one')))).toBeTruthy()
  expect(unmarked()).toEqual(LETTERS)
})

it.each<[string, number[], [number, number][]]>([
  [
    'some events of a step lack it',
    [40, 9],
    [
      [40, 0],
      [20, 11],
    ],
  ],
  [
    'a step never has it',
    [40, 0],
    [
      [40, 0],
      [20, 20],
    ],
  ],
  [
    'nobody has the same one',
    [40, 0],
    [
      [40, 0],
      [20, 0],
    ],
  ],
  [
    'no try begins',
    [0, 0],
    [
      [40, 40],
      [20, 0],
    ],
  ],
])('marks the text of a funnel once per property where %s', async (_, [visit, signup], events) => {
  const value = byTry({ visit, signup }, events)
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'funnel', value } }))
  await open(`it=${InsightType.FUNNEL}`, param('ef', rows()), 'fp=attempt_id')
  await answered()
  // In its chip, and in what the chart says.
  expect(screen.getAllByText('attempt_id').length).toBeGreaterThan(1)
  expect(unmarked()).toEqual(LETTERS)
})

it('marks the text of a user flow', async () => {
  const flow = {
    nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
    nodeProperty: '',
    groupBy: UserFlowQuery_GroupBy.SESSION,
    scope: { kind: 'visit', filters: [] },
    steps: 4,
  }
  await open(`it=${InsightType.USER_FLOW}`, param('uf', flow))
  await answered()
  // The drawing names its events, and can't say that a customer's name isn't to be translated.
  expect(unmarked()).toEqual(['signup', 'visit'])
})

it.each([
  // The two codes read the same in every language.
  [
    'a sum',
    { aggregation: AggregationType.SUM, aggregationProperty: 'amount' },
    'Sum per person: 2.00',
    ['EUR', 'USD'],
  ],
  ['times', { aggregation: AggregationType.TOTAL }, 'Times per person: 2', []],
  ['a share', { aggregation: AggregationType.UNIQUE_USERS }, 'Share of people: 2.0%', []],
])(
  'marks the text of %s per person, opened to its days and with the text of a value',
  async (_, measure, text, kept) => {
    query.mockResolvedValue(create(QueryResponseSchema, { result: ADDED_UP }))
    const [first, second] = rows()
    await open(
      `it=${InsightType.RETENTION}`,
      param('ef', [first, { ...second, ...measure, retentionMeasure: RetentionMeasure.PER_PERSON }]),
      param('bd', ['$browser']),
    )
    await answered()
    fireEvent.click(screen.getByRole('button', { name: 'Chrome' }))
    fireEvent.pointerOver(document.querySelector('[data-row="0"][data-column="0"]') as Element, {
      pointerType: 'mouse',
    })
    await screen.findByText(wide(text))
    expect(unmarked()).toEqual(kept)
  },
)

it('marks the text of a sum per person who did it', async () => {
  const { spec, answer: value } = PER_PAYING_PERSON
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const [first, second] = rows()
  const paid = { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
  const events = [first, { ...second, ...paid, retentionMeasure: spec.retentionMeasure }]
  await open(`it=${InsightType.RETENTION}`, param('ef', events))
  await answered()
  fireEvent.pointerOver(document.querySelector('[data-row="0"][data-column="1"]') as Element, { pointerType: 'mouse' })
  await screen.findByText(wide('Sum per person who did it: $8.00'))
  expect(screen.getByText(new RegExp(wide('1 more started too recently.')))).toBeTruthy()
  expect(unmarked()).toEqual([])
})

it('marks the text of a sum divided by another event, and of one that lacks the event', async () => {
  const { spec, answer } = RETURN_ON_SPEND
  const value = { ...answer, currencyCodes: ['EUR', 'USD'], spendCurrencyCodes: ['USD'], skippedSpendEventCount: 1n }
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const [first, second] = rows()
  const paid = { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
  const events = param('ef', [first, { ...second, ...paid, retentionMeasure: spec.retentionMeasure }])
  const spend = { kind: 'ad_spend', filters: [], aggregationProperty: 'amount' }
  const is = (property: string, value: string) =>
    param('pf', [createFilter(property, PropertySource.AUTO, FilterOperator.EQUALS, value)])
  const customPropertyKeys = [{ name: 'campaign', count: 9n }]
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { customPropertyKeys }))

  await open(`it=${InsightType.RETENTION}`, events, is('$utmCampaign', 'spring'), param('rt', { spend }))
  await answered()
  expect(screen.getByRole('button', { name: wide('Filter it the same way') })).toBeTruthy()
  fireEvent.pointerOver(document.querySelector('[data-row="0"][data-column="0"]') as Element, { pointerType: 'mouse' })
  await screen.findByText(wide('Sum divided by another event: 33.3%'))
  // The codes read the same in every language.
  expect(unmarked()).toEqual(['EUR、USD', 'USD'])
  cleanup()

  await open(`it=${InsightType.RETENTION}`, events, is('$country', 'IN'), param('rt', { spend }))
  await answered(2)
  expect(screen.getByText(new RegExp(wide('Filter that event in its own row too')))).toBeTruthy()
  expect(unmarked()).toEqual(['EUR、USD', 'USD'])
  cleanup()

  await open(`it=${InsightType.RETENTION}`, events)
  expect(screen.getByText(wide('Pick the event to divide by'))).toBeTruthy()
  expect(unmarked()).toEqual([])
})

it('marks the text of ranges of 24-hour days, and of the menu they are chosen in', async () => {
  const { answer: value } = DAY_RANGES
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const dayRanges = [
    [1, 3],
    [7, 7],
  ]
  await open(`it=${InsightType.RETENTION}`, param('ef', rows()), param('rt', { rollingDays: true, dayRanges }))
  await answered()
  expect(screen.getByText(wide('Days 1–3'))).toBeTruthy()
  await press('^columns')
  expect(screen.getAllByRole('textbox')).toHaveLength(4)
  expect(unmarked()).toEqual(LETTERS)
})

it('marks the text of a percentile, and of the menus that its row opens', async () => {
  const series = [{ eventIndex: 0, eventKind: 'visit', points: points(10, 30), total: 28 }]
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
  const [first] = rows(AggregationType.PERCENTILE)
  await open(param('ef', [{ ...first, percentile: 90, aggregationProperty: 'amount' }]))
  await answered()

  const letter = LETTERS.slice(0, 1)

  await press('^measure')
  expect(screen.getByText(wide('Of a property'))).toBeTruthy()
  expect(unmarked()).toEqual(letter)
  await press('^measure')

  await press('^percentile')
  expect(screen.getByRole('textbox')).toBeTruthy()
  expect(unmarked()).toEqual(letter)
})

it.each([
  ['times', {}, TIMES, 'times per person'],
  ['a sum', { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }, SUMS, 'per person'],
])('marks the text of how often, by %s', async (_, measure, value, unit) => {
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'howOften', value } }))
  await open(`it=${InsightType.HOW_OFTEN}`, param('ef', [{ ...rows()[0], ...measure }]))
  await answered()
  expect(screen.getByText(wide(unit))).toBeTruthy()
  expect(unmarked()).toEqual(LETTERS.slice(0, 1))
})

it('marks the text of new and lost', async () => {
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'newAndLost', value: WEEKS } }))
  await open(`it=${InsightType.NEW_AND_LOST}`, param('ef', rows().slice(0, 1)))
  await answered()
  expect(screen.getAllByText(wide('Back after a break')).length).toBeGreaterThan(0)
  expect(unmarked()).toEqual(LETTERS.slice(0, 1))
})

it('marks the text of the hours of a week, and of the card over one', async () => {
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'weekdayHour', value: EIGHT_WEEKS } }))
  await open(`it=${InsightType.WEEKDAY_HOUR}`, param('ef', rows().slice(0, 1)))
  await answered()
  fireEvent.pointerOver(screen.getAllByRole('gridcell')[0])
  expect(screen.getByText(wide('Average of'))).toBeTruthy()
  expect(unmarked()).toEqual(LETTERS.slice(0, 1))
})

it('marks the text of a sunburst, of its card and of a part that is opened', async () => {
  // It draws in pixels, once its box has some.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  await open(param('ef', rows().slice(0, 1)), param('bd', ['country', 'city']))
  await answered()
  query.mockResolvedValue(
    create(QueryResponseSchema, { result: { case: 'trends', value: { nestedTotals: COUNTRIES } } }),
  )
  await press('^view')
  await press('^Sunburst$')
  expect(await screen.findByRole('img', { name: wide('Sunburst chart') })).toBeTruthy()
  fireEvent.mouseMove(document.querySelector('[data-slice="0.0"]') as Element)
  // Over the table's column, and in the card.
  await waitFor(() => expect(screen.getAllByText(wide('Value'))).toHaveLength(2))
  expect(unmarked()).toEqual(LETTERS.slice(0, 1))
  fireEvent.click(document.querySelector('[data-slice="0"]') as Element)
  expect(screen.getByRole('button', { name: wide('All') })).toBeTruthy()
  expect(unmarked()).toEqual(LETTERS.slice(0, 1))
})

it('marks the text of a formula, and of one that does not parse', async () => {
  await open(param('ef', rows()), param('fm', [{ expression: 'B / A' }, { expression: 'B /' }]))
  await answered()
  expect(unmarked()).toEqual([...LETTERS, 'B / A'])
})

it('marks the text of an answer with nothing in it, and of one that fails', async () => {
  query.mockResolvedValue(create(QueryResponseSchema, {}))
  await open(param('ef', rows()))
  await answered()
  expect(unmarked()).toEqual(LETTERS)
  cleanup()

  vi.spyOn(console, 'error').mockImplementation(() => {})
  query.mockReset().mockRejectedValue(new ConnectError('down', Code.Unavailable))
  await open(param('ef', rows()))
  await answered()
  expect(screen.getByText(wide("The server isn't available right now. Try again in a few minutes."))).toBeTruthy()
  expect(unmarked()).toEqual(LETTERS)
})

it.each([
  ['trends', InsightType.TRENDS, ['insight', 'granularity', 'view', 'analysis', 'measure', 'Add to dashboard']],
  ['top-k', InsightType.TOP_K, ['rank', 'limit', 'measure']],
])('marks the text of the menus of a %s insight', async (_, type, menus) => {
  await open(`it=${type}`, param('ef', rows()))
  await answered()
  const before = unmarked()
  for (const menu of menus) {
    const shown = document.body.textContent
    await press(`^${menu}`)
    expect(document.body.textContent).not.toBe(shown)
    expect(unmarked()).toEqual(before)
    await press(`^${menu}`)
  }
})
