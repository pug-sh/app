import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  HowOftenResultSchema,
  InsightQuerySpecSchema,
  InsightType,
  NewAndLostResultSchema,
  QueryResponseSchema,
  RetentionMeasure,
  RetentionResultSchema,
  TopKQuery_Dimension,
  type TopKRowSchema,
  UserFlowQuery_NodeKind,
  WeekdayHourResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { SUMS } from '@/test/how-often-answers'
import { COUNTRIES } from '@/test/nested-answers'
import { WEEKS } from '@/test/new-and-lost-answers'
import {
  DAY_RANGES,
  ON_OR_AFTER,
  PER_PAYING_PERSON,
  RETURN_BY_CAMPAIGN,
  RETURN_ON_SPEND,
  ROLLING_DAYS,
} from '@/test/retention-answers'
import { sentence } from '@/test/sentence'
import { byTry } from '@/test/tries'
import { howOftenCsv, nestedTotalsCsv, newAndLostCsv, retentionCsv, trendsCsv, weekdayHourCsv } from './csv-export'
import { DEFAULT_MAP, type MapState } from './map'
import { type NestedPart, nestedParts } from './nested-totals'
import { DEFAULT_TOP_K, type TopKState } from './top-k'
import { DEFAULT_USER_FLOW_CONFIG } from './user-flow'

const { query, getFilterSchema, downloadBlob, list, addTiles, trackEvent } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  downloadBlob: vi.fn(),
  list: vi.fn(),
  addTiles: vi.fn(),
  trackEvent: vi.fn(),
}))

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent,
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }), dashboardsRPCAtom: atom({ list, addTiles }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('Asia/Kolkata'),
  }
})

vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))

const Insights = (await import('./index.page')).default

const day = (d: number) => new Date(`2026-12-0${d}T00:00:00+05:30`)
const point = (d: number, value: number) => ({ time: timestampFromDate(day(d)), value })
const button = () => screen.queryByRole('button', { name: 'Download CSV' })

const PURCHASE = { kind: 'purchase', filters: [], aggregation: AggregationType.AVG, aggregationProperty: 'value' }

const open = (
  insightType: InsightType,
  to = day(8),
  events: object[] = [PURCHASE],
  own: Record<string, object | number | string> = {},
) => {
  const params = new URLSearchParams({
    ef: JSON.stringify(events),
    bd: JSON.stringify(['plan']),
    it: String(insightType),
    gr: String(Granularity.DAY),
    tf: String(day(5).getTime()),
    tt: String(to.getTime()),
    ...Object.fromEntries(
      Object.entries(own).map(([param, value]) => [param, typeof value === 'string' ? value : JSON.stringify(value)]),
    ),
  })
  window.history.replaceState(null, '', `/insights?${params}`)
  render(<Insights />)
}

const readDownload = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: 'Download CSV' }))
  expect(downloadBlob).toHaveBeenCalledOnce()
  const [blob, filename] = downloadBlob.mock.calls[0] as [Blob, string]
  expect(filename).toBe(name)
  expect(blob.type).toBe('text/csv;charset=utf-8')
  return (await blob.text()).replace(/^\uFEFF/, '')
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset()
  downloadBlob.mockReset()
  trackEvent.mockReset()
})

it('exports the Trends table with the project dates, split labels, and distinct zeros and missing values', async () => {
  query.mockResolvedValueOnce(
    create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: {
          series: [
            { eventKind: 'purchase', breakdown: { plan: '=Demo, "trial"\nQ4' }, points: [point(5, 12.5), point(7, 0)] },
            { eventKind: 'purchase', breakdown: { plan: 'Paid' }, points: [point(6, 2)] },
          ],
        },
      },
    }),
  )
  query.mockImplementation(() => new Promise(() => {}))
  open(InsightType.TRENDS)
  expect(button()).toBeNull()
  await screen.findByRole('button', { name: 'Download CSV' })
  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  fireEvent.click(screen.getByRole('button', { name: 'Table' }))
  expect(
    screen
      .getAllByRole('row')
      .slice(1)
      .map(row => [...row.querySelectorAll('td')].slice(1).map(cell => cell.textContent)),
  ).toEqual([
    ['12.50', '–'],
    ['–', '2'],
    ['0', '–'],
  ])
  const csv = await readDownload('pug-insights-trends.csv')
  expect(csv).toBe(`Date,"'=Demo, ""trial""\nQ4",Paid\r\n2026-12-05,12.5,\r\n2026-12-06,,2\r\n2026-12-07,0,\r\n`)
  expect(query).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByText('Bots hidden'))
  expect(button()).toBeNull()
})

// A page of a self-hosted Pug may come without HTTPS, and `crypto.randomUUID` is missing there.
it.each([
  ['with HTTPS', crypto],
  ['without HTTPS', {}],
])('counts each download as an export of its own, on a page %s', async (_, given) => {
  vi.stubGlobal('crypto', given)
  onTestFinished(() => void vi.unstubAllGlobals())
  const series = [{ eventKind: 'purchase', breakdown: { plan: 'Paid' }, points: [point(5, 2)] }]
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
  open(InsightType.TRENDS)
  const download = await screen.findByRole('button', { name: 'Download CSV' })
  expect(trackEvent).not.toHaveBeenCalledWith('export_completed', expect.anything())
  fireEvent.click(download)
  fireEvent.click(download)

  expect(downloadBlob).toHaveBeenCalledTimes(2)
  const exports = trackEvent.mock.calls.filter(([kind]) => kind === 'export_completed').map(([, sent]) => sent)
  expect(exports).toEqual(Array(2).fill({ exportId: expect.stringMatching(/^[\da-z-]{10,}$/), exportType: 'csv' }))
  expect(exports[0].exportId).not.toBe(exports[1].exportId)
})

it.each(['Pie', 'Treemap'])("exports the days' own numbers behind a %s, not the average of a line", async view => {
  const series = [
    { eventKind: 'purchase', breakdown: { plan: 'Paid' }, points: [point(5, 2), point(6, 4), point(7, 9)] },
  ]
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
  open(InsightType.TRENDS)
  fireEvent.click(await screen.findByRole('button', { name: /^analysis/ }))
  fireEvent.click(await screen.findByRole('button', { name: '7-day average' }))
  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  fireEvent.click(screen.getByRole('button', { name: view }))
  expect(await readDownload('pug-insights-trends.csv')).toBe(
    'Date,Paid\r\n2026-12-05,2\r\n2026-12-06,4\r\n2026-12-07,9\r\n',
  )
})

// The chart says below it that the event hasn't come in, which a file can't.
it('exports the zeros of an event that the chart leaves out', async () => {
  const events = [{ name: 'purchase', count: 2n }]
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
  const series = [
    { eventKind: 'purchase', eventIndex: 0, points: [point(5, 2)] },
    { eventKind: 'wishlist_added', eventIndex: 1, points: [point(5, 0)] },
  ]
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { series } } }))
  open(InsightType.TRENDS, day(6), rowsOf('purchase', 'wishlist_added'), { bd: [] })
  expect(await screen.findByText(sentence('No wishlist_added events yet'))).toBeTruthy()
  expect(document.querySelectorAll('p.tabular-nums')).toHaveLength(1)
  expect(await readDownload('pug-insights-trends.csv')).toBe('Date,purchase,wishlist_added\r\n2026-12-05,2,0\r\n')
})

it('exports every retention split with a zero for finished buckets and a blank for unfinished ones', async () => {
  query.mockResolvedValueOnce(
    create(QueryResponseSchema, {
      result: {
        case: 'retention',
        value: {
          series: [
            {
              breakdown: { plan: 'Trial' },
              cohorts: [{ cohort: day(5).toISOString(), cohortSize: 80, points: [point(5, 100)] }],
            },
            {
              breakdown: { plan: 'Paid' },
              cohorts: [{ cohort: day(6).toISOString(), cohortSize: 25, points: [point(6, 100)] }],
            },
          ],
        },
      },
    }),
  )
  open(InsightType.RETENTION, new Date('2026-12-07T12:00:00+05:30'))
  const csv = await readDownload('pug-insights-retention.csv')
  expect(csv).toBe(
    'Day,People,plan,Start (%),Period 1 (%),Period 2 (%)\r\n2026-12-05,80,Trial,100,0,\r\n2026-12-06,25,Paid,100,,\r\n',
  )
  expect(query).toHaveBeenCalledOnce()
})

it.each([
  ['a sum per person', AggregationType.SUM, 'Start,Period 1,Period 2'],
  ['a share of people', AggregationType.UNIQUE_USERS, 'Start (%),Period 1 (%),Period 2 (%)'],
])('exports %s with a blank for what is not over yet', async (_, aggregation, heads) => {
  const cohorts = [
    { cohort: day(5).toISOString(), cohortSize: 80, values: [10, 0, 31.25] },
    { cohort: day(6).toISOString(), cohortSize: 25, values: [20.5, 20] },
  ]
  const value = { overall: {}, series: [{ breakdown: { plan: 'Trial' }, cohorts }] }
  query.mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'retention', value } }))
  const added = { ...PURCHASE, aggregation, retentionMeasure: RetentionMeasure.PER_PERSON }
  open(InsightType.RETENTION, day(8), [{ kind: 'signup', filters: [] }, added])
  expect(await readDownload('pug-insights-retention.csv')).toBe(
    `Day,People,plan,${heads}\r\n2026-12-05,80,Trial,10,0,31.25\r\n2026-12-06,25,Trial,20.5,20,\r\n`,
  )
})

// The first number of a row is its people. In a divided sum the second is what it is divided by.
it.each([
  [
    'a sum divided by another event',
    RETURN_ON_SPEND,
    'Divided by,Start (%),Period 1 (%)',
    ['2026-01-01,2,20,50,70', '2026-01-02,1,10,0,'],
  ],
  [
    'the same by campaign',
    RETURN_BY_CAMPAIGN,
    'Divided by,$utmCampaign,Start (%),Period 1 (%)',
    ['2026-01-01,2,20,spring,50,70', '2026-01-02,1,10,summer,0,', '2026-01-01,1,0,,,'],
  ],
  [
    'a sum per person who did it, blank where nobody had',
    PER_PAYING_PERSON,
    'Start,Period 1',
    ['2026-01-01,2,10,8', '2026-01-02,1,,'],
  ],
  [
    'who came back then or later',
    ON_OR_AFTER,
    'Start (%),Period 1 (%),Period 2 (%),Period 3 (%)',
    ['2026-01-01,4,75,50,50,25'],
  ],
  ['who came back by 24-hour days', ROLLING_DAYS, 'Start (%),Period 1 (%)', ['2026-01-01,2,50,50']],
  ['who came back in ranges of days', DAY_RANGES, 'Days 1–3 (%),Days 4–7 (%)', ['2026-01-01,4,50,0']],
  [
    'an amount in ranges of days, with a column for the one still to come',
    {
      spec: { ...PER_PAYING_PERSON.spec, retentionDayRanges: [...DAY_RANGES.spec.retentionDayRanges, { lastDay: 29 }] },
      answer: PER_PAYING_PERSON.answer,
    },
    'Days 1–3,Days 4–7,Days 0–29',
    ['2026-01-01,2,10,8,', '2026-01-02,1,,,'],
  ],
])('exports %s', async (_, { spec, answer }, heads, lines) => {
  const { series } = create(RetentionResultSchema, answer)
  const csv = retentionCsv(series, create(InsightQuerySpecSchema, spec), Granularity.DAY, 'UTC')
  expect(await csv.text()).toBe(['\uFEFFDay,People,' + heads, ...lines, ''].join('\r\n'))
})

it('names the rows of a retention as its table does', async () => {
  const { series } = create(RetentionResultSchema, ON_OR_AFTER.answer)
  const csv = retentionCsv(series, create(InsightQuerySpecSchema, ON_OR_AFTER.spec), Granularity.WEEK, 'UTC')
  expect(await csv.text()).toContain('\uFEFFWeek,People,Start (%)')
})

it('exports what a property adds up to for each person, in ranges that end before their last number', async () => {
  const paid = create(InsightQuerySpecSchema, {
    insightType: InsightType.HOW_OFTEN,
    events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
  })
  const lines = (await howOftenCsv(create(HowOftenResultSchema, SUMS), paid).text()).trimEnd().split('\r\n')
  expect(lines).toHaveLength(10)
  expect([lines[0], lines[1], lines[2], lines[9]]).toEqual([
    '\uFEFFFrom,Below,People,Share (%)',
    `,0,2,${(2 / 1204) * 100}`,
    `0,20,402,${(402 / 1204) * 100}`,
    `140,,45,${(45 / 1204) * 100}`,
  ])
})

it.each([
  [AggregationType.TOTAL, 'Total events per hour'],
  [AggregationType.UNIQUE_USERS, 'Unique users per hour'],
])('says what the hours of a week count, for measure %i', async (aggregation, count) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.WEEKDAY_HOUR,
    events: [{ event: { kind: 'purchase' }, aggregation }],
  })
  const [heads] = (await weekdayHourCsv(create(WeekdayHourResultSchema), spec).text()).split('\r\n')
  expect(heads).toBe(`\uFEFFWeekday,Hour,${count},Hours counted`)
})

it('exports who was new, came back, stayed and was lost, and leaves out who a running week will lose', async () => {
  const lines = (await newAndLostCsv(create(NewAndLostResultSchema, WEEKS), 'UTC').text()).trimEnd().split('\r\n')
  expect(lines).toEqual([
    '\uFEFFWeek,New,Back after a break,Stayed,Lost',
    '2026-11-29,330,55,930,310',
    '2026-12-06,440,60,1000,315',
    '2026-12-13,500,60,1200,300',
    '2026-12-20,270,35,815,',
  ])
})

// Every number is there once, so a pivot table adds up to the whole.
it('has a row for each last part of nested totals, with a column for each breakdown', async () => {
  const breakdowns = ['country', 'city']
  const csv = await nestedTotalsCsv(nestedParts(COUNTRIES, breakdowns) as NestedPart, breakdowns).text()
  expect(
    csv
      .replace(/^\uFEFF/, '')
      .trimEnd()
      .split('\r\n'),
  ).toEqual([
    'country,city,Value',
    'Italy,Naples,300',
    'Italy,Verona,150',
    'Italy,(others),50',
    'France,(not set),300',
    'Norway,Bergen,150',
    '(others),,50',
  ])
})

it('keeps both offsets when a local hour repeats', async () => {
  const csv = trendsCsv(
    [
      { date: new Date('2026-11-01T05:00:00Z'), values: [1] },
      { date: new Date('2026-11-01T06:00:00Z'), values: [2] },
    ],
    ['purchase'],
    Granularity.HOUR,
    'America/New_York',
  )
  expect((await csv.text()).replace(/^\uFEFF/, '')).toBe(
    'Date,purchase\r\n2026-11-01T01:00:00.000-04:00,1\r\n2026-11-01T01:00:00.000-05:00,2\r\n',
  )
})

type Answer = MessageInitShape<typeof QueryResponseSchema>['result']

const answer = (result: Answer) => query.mockResolvedValueOnce(create(QueryResponseSchema, { result }))
const rowsOf = (...kinds: string[]) => kinds.map(kind => ({ kind, filters: [] }))
const readLines = async (name: string) => (await readDownload(name)).trimEnd().split('\r\n')

it('exports each step of a funnel, and of every split of it, the largest first and the rest of them last', async () => {
  const kinds = ['visit', 'signup', 'visit']
  const stepsOf = (...totals: number[]) => totals.map((total, i) => ({ eventKind: kinds[i], total }))
  // As the server sends them: the rest first, then by value.
  const series = [
    { breakdown: { plan: '$others' }, steps: stepsOf(40, 0, 0) },
    { breakdown: { plan: '' }, steps: stepsOf(4, 1, 0) },
    { breakdown: { plan: '=Pro' }, steps: stepsOf(800, 200, 150) },
  ]
  answer({ case: 'funnel', value: { series } })
  open(InsightType.FUNNEL, day(8), rowsOf(...kinds))
  expect(await readLines('pug-insights-funnel.csv')).toEqual([
    'plan,Step,Event,People,From start (%),From previous (%)',
    "'=Pro,1,visit,800,100,",
    "'=Pro,2,signup,200,25,25",
    "'=Pro,3,visit,150,18.75,75",
    ',1,visit,4,100,',
    ',2,signup,1,25,25',
    ',3,visit,0,0,0',
    '$others,1,visit,40,100,',
    '$others,2,signup,0,0,0',
    '$others,3,visit,0,0,0',
  ])
})

it('exports the parts of a funnel from the step that splits it on, and in words whoever never got there', async () => {
  const kinds = ['visit', 'cart', 'payment', 'order']
  const stepsOf = (...totals: number[]) => totals.map((total, i) => ({ eventKind: kinds[i], total }))
  const series = [
    { breakdown: { plan: '' }, steps: stepsOf(50, 50, 50, 10) },
    { breakdown: { plan: 'pro' }, steps: stepsOf(350, 350, 350, 140) },
    { beforeBreakdownStep: true, steps: stepsOf(600, 150, 0, 0) },
  ]
  answer({ case: 'funnel', value: { breakdownStep: 3, series } })
  open(InsightType.FUNNEL, day(8), rowsOf(...kinds), { bs: 3 })
  expect(await readLines('pug-insights-funnel.csv')).toEqual([
    'plan,Step,Event,People,From start (%),From previous (%)',
    'pro,3,payment,350,100,',
    'pro,4,order,140,40,40',
    ',3,payment,50,100,',
    ',4,order,10,20,20',
    'Never got to payment,1,visit,600,100,',
    'Never got to payment,2,cart,150,25,25',
  ])
})

it('heads the numbers of a funnel by a property with what counts once', async () => {
  answer({
    case: 'funnel',
    value: byTry({ visit: 800, signup: 200 }, [
      [800, 0],
      [200, 0],
    ]),
  })
  open(InsightType.FUNNEL, day(8), rowsOf('visit', 'signup'), { fp: 'attempt_id' })
  expect(await readLines('pug-insights-funnel.csv')).toEqual([
    'plan,Step,Event,Counted once per attempt_id,From start (%),From previous (%)',
    ',1,visit,800,100,',
    ',2,signup,200,25,25',
  ])
})

it('opens a timed funnel, then queries, saves and exports the edited window', async () => {
  const kinds = ['visit', 'signup', 'purchase']
  const timing = {
    avg: { seconds: 12n, nanos: 500_000_000 },
    median: { seconds: 0n },
    p95: { seconds: 30n },
  }
  query.mockResolvedValue(
    create(QueryResponseSchema, {
      result: {
        case: 'funnel',
        value: {
          series: [
            {
              breakdown: { plan: 'Trial' },
              steps: [
                { eventKind: 'visit', total: 10 },
                { eventKind: 'signup', total: 3, timing },
                { eventKind: 'purchase', total: 0, timing: {} },
              ],
            },
          ],
        },
      },
    }),
  )
  list.mockReset().mockResolvedValue({ dashboards: [create(DashboardSchema, { id: 'd1', displayName: 'Growth' })] })
  addTiles.mockReset().mockResolvedValue({ tiles: [] })
  open(InsightType.FUNNEL, day(8), rowsOf(...kinds), { fw: 3600, ft: 1 })
  const table = await screen.findByRole('table', { name: 'Time from previous step' })
  expect(within(table).getByText('0s')).toBeTruthy()
  expect(within(table).getByText('No conversions')).toBeTruthy()
  expect(within(table).queryByRole('rowheader', { name: 'visit' })).toBeNull()
  expect(query.mock.lastCall?.[0].spec).toMatchObject({
    conversionWindow: { seconds: 3600n },
    includeStepTiming: true,
  })

  fireEvent.click(screen.getByRole('button', { name: 'Conversion window 1 hour' }))
  const custom = screen.getByRole('textbox', { name: 'Custom window' })
  fireEvent.change(custom, { target: { value: '0' } })
  expect(screen.getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(custom, { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(query.mock.lastCall?.[0].spec?.conversionWindow?.seconds).toBe(7200n))
  expect(new URLSearchParams(window.location.search).get('fw')).toBe('7200')

  fireEvent.click(screen.getByRole('button', { name: 'Add to dashboard' }))
  fireEvent.click(await screen.findByRole('option', { name: 'Growth' }))
  await waitFor(() =>
    expect(addTiles.mock.lastCall?.[0].tiles[0].content.value.spec).toMatchObject({
      conversionWindow: { seconds: 7200n },
      includeStepTiming: true,
    }),
  )
  expect(await readLines('pug-insights-funnel.csv')).toEqual([
    'plan,Step,Event,People,From start (%),From previous (%),Average time (s),Median time (s),95th-percentile time (s)',
    'Trial,1,visit,10,100,,,,',
    'Trial,2,signup,3,30,30,12.5,0,30',
    'Trial,3,purchase,0,0,0,,,',
  ])
})

it('exports the transitions that a user flow draws, step by step', async () => {
  // The largest come first, whatever their step.
  answer({
    case: 'userFlow',
    value: {
      nodes: [
        { id: 'a', label: 'IN', depth: 0 },
        { id: 'b', label: 'NP', depth: 1 },
        { id: 'c', label: '$others', depth: 1, isOthers: true },
        { id: 'd', label: '@home', depth: 2 },
      ],
      links: [
        { source: 'b', target: 'd', value: 25n },
        { source: 'a', target: 'b', value: 20n },
        { source: 'a', target: 'c', value: 12n },
      ],
    },
  })
  const byCountry = { ...DEFAULT_USER_FLOW_CONFIG, nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$country' }
  open(InsightType.USER_FLOW, day(8), [], { uf: byCountry })
  expect(await readLines('pug-insights-user-flow.csv')).toEqual([
    'From step,From,To step,To,Sessions',
    '1,India,2,Nepal,20',
    '1,India,2,(others),12',
    "2,Nepal,3,'@home,25",
  ])
})

const BY_COUNTRY = { ...DEFAULT_TOP_K, dimension: TopKQuery_Dimension.PROPERTY, property: '$country' }
const OTHERS = { dimensionValue: '$others', isOthers: true }

it.each<[string, TopKState, MessageInitShape<typeof TopKRowSchema>[], string[]]>([
  [
    'a sum, with what is outside the top',
    { ...BY_COUNTRY, metric: AggregationType.SUM, metricProperty: 'amount' },
    [
      { dimensionValue: 'IN', value: 37.5 },
      { dimensionValue: '', value: 7.5 },
      { ...OTHERS, value: 5 },
    ],
    ['Rank,$country,Sum (amount),Share (%)', '1,India,37.5,75', '2,(not set),7.5,15', ',(others),5,10'],
  ],
  [
    // Somebody can be in two rows, so theirs don't add up to a whole.
    'unique users, which have no share',
    { ...DEFAULT_TOP_K, metric: AggregationType.UNIQUE_USERS },
    [{ dimensionValue: '=visit', value: 9 }],
    ['Rank,Event,Unique users', "1,'=visit,9"],
  ],
  [
    'a total without what is outside the top, which has none either',
    { ...BY_COUNTRY, omitOthers: true },
    [{ dimensionValue: 'US', value: 9 }],
    ['Rank,$country,Total events', '1,United States,9'],
  ],
  [
    // Two people can have the same name.
    'people, with their ID beside the name',
    { ...DEFAULT_TOP_K, dimension: TopKQuery_Dimension.USER },
    [
      { dimensionValue: 'p1', value: 6, profile: { id: 'p1', externalId: 'acme-7', properties: { name: 'Ada' } } },
      { dimensionValue: 'p2', value: 3, profile: { id: 'p2', properties: { name: 'Ada' } } },
      { dimensionValue: 'anon-1', value: 1 },
      { ...OTHERS, value: 10 },
    ],
    [
      'Rank,User,User ID,Total events,Share (%)',
      '1,Ada,acme-7,6,30',
      '2,Ada,p2,3,15',
      '3,anon-1,anon-1,1,5',
      ',(others),,10,50',
    ],
  ],
])('exports a ranking by %s', async (_, tk, rows, expected) => {
  answer({ case: 'topK', value: { rows } })
  open(InsightType.TOP_K, day(8), [], { tk })
  expect(await readLines('pug-insights-ranking.csv')).toEqual(expected)
})

it.each<[string, MapState, string[]]>([
  [
    'events, and each country’s share of those on it',
    DEFAULT_MAP,
    ['Country,Country code,Total events,Share (%)', 'India,IN,30,75', 'Nepal,NP,10,25'],
  ],
  [
    'an average, which has no share',
    { metric: AggregationType.AVG, metricProperty: 'amount' },
    ['Country,Country code,Average (amount)', 'India,IN,30', 'Nepal,NP,10'],
  ],
])('exports a map of %s', async (_, mp, expected) => {
  const rows = [
    { dimensionValue: 'NP', value: 10 },
    { dimensionValue: 'IN', value: 30 },
  ]
  answer({ case: 'topK', value: { rows } })
  open(InsightType.MAP, day(8), [], { mp })
  expect(await readLines('pug-insights-map.csv')).toEqual(expected)
})

const [A, B] = [{ id: 'a' }, { id: 'b', depth: 1 }]
const A_TO_B = { source: 'a', target: 'b', value: 2n }

it.each<[string, InsightType, Answer]>([
  ['a funnel that nobody started', InsightType.FUNNEL, { case: 'funnel', value: { series: [{ steps: [{}] }] } }],
  ['a user flow without a transition', InsightType.USER_FLOW, { case: 'userFlow', value: {} }],
  [
    'a user flow that can’t be drawn',
    InsightType.USER_FLOW,
    { case: 'userFlow', value: { nodes: [A], links: [{ source: 'a', target: 'gone', value: 1n }] } },
  ],
  // Under the chart a line says so, and in the file nothing would.
  [
    'a user flow that lacks a transition',
    InsightType.USER_FLOW,
    { case: 'userFlow', value: { nodes: [A, B], links: [A_TO_B, { source: 'b', target: 'a', value: 1n }] } },
  ],
  [
    'a user flow with two steps in one',
    InsightType.USER_FLOW,
    { case: 'userFlow', value: { nodes: [A, B, B], links: [A_TO_B] } },
  ],
  ['a ranking of nothing', InsightType.TOP_K, { case: 'topK', value: {} }],
  ['a map without a country', InsightType.MAP, { case: 'topK', value: {} }],
])('offers no file for %s', async (_, insightType, result) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  answer(result)
  open(insightType, day(8), rowsOf('visit'))
  await screen.findByText(/^No (events|transitions|location data)|could not be drawn|may be incomplete/)
  expect(button()).toBeNull()
  warn.mockRestore()
})
