import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryResponse,
  QueryResponseSchema,
  RetentionJoin,
  RetentionMeasure,
  type RetentionResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  DAY_RANGES,
  FIRST_TIME_EVER,
  ON_OR_AFTER,
  PER_PAYING_PERSON,
  RETURN_BY_CAMPAIGN,
  ROLLING_DAYS,
  RETURN_ON_SPEND as WITHOUT_BREAKDOWN,
} from '@/test/retention-answers'
import { sentence } from '@/test/sentence'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

vi.mock('@/components/share-chart-button', () => ({
  ShareChartButton: ({ defaultTitle }: { defaultTitle: string }) => <span>Shared as {defaultTitle}</span>,
}))

const Insights = (await import('./index.page')).default
const { trackEvent } = await import('@/analytics/pug')
const { filterSchemaAtom } = await import('../events/filter-schema.atoms')

const { RETENTION, TRENDS } = InsightType
const { TOTAL, UNIQUE_USERS, SUM, AVG } = AggregationType
const { UNSPECIFIED, CAME_BACK_ON_OR_AFTER, PER_PERSON, PER_CONVERTED_PERSON } = RetentionMeasure
const { TOTAL: IN_TOTAL, RETURN_ON_SPEND } = RetentionMeasure
const { STRING, FLOAT, INTEGER } = PropertyValueType

const SIGN_UP = { kind: 'signup', filters: [] }
const PURCHASE = { kind: 'purchase', filters: [] }
// As a trend has it, and as a retention adds it up.
const SUMMED = { ...PURCHASE, aggregation: SUM, aggregationProperty: 'amount' }
const AMOUNT = { ...SUMMED, retentionMeasure: PER_PERSON }
const VISIT = { kind: 'page_view', filters: [] }
const ORDER = { ...SUMMED, kind: 'order', aggregationProperty: 'total' }
// An assistant can save an event that is only a filter.
const { CUSTOM: source } = PropertySource
const ONLY_PRO = {
  kind: '',
  filters: [{ kind: 'single', property: 'plan', source, operator: FilterOperator.EQUALS, value: 'pro' }],
}
const NO_EVENTS = [
  { kind: '', filters: [] },
  { kind: '', filters: [], retentionMeasure: PER_PERSON },
]

const EVENTS = [{ name: 'signup' }, { name: 'purchase' }]
const PROPERTIES: Record<string, { name: string; valueType: PropertyValueType }[]> = {
  signup: [{ name: 'plan', valueType: STRING }],
  purchase: [
    { name: 'amount', valueType: FLOAT },
    { name: 'tax', valueType: FLOAT },
  ],
  ad_spend: [
    { name: 'amount', valueType: FLOAT },
    { name: 'clicks', valueType: INTEGER },
    { name: 'campaign', valueType: STRING },
    { name: 'campaign_name', valueType: STRING },
  ],
}

const answer = (more: Exclude<MessageInitShape<typeof RetentionResultSchema>, Message> = {}) => {
  const everyone = { personCount: 100n, values: [1, 2.5], maturePersonCounts: [100n, 100n] }
  const cohorts = [{ cohort: '2026-12-24T00:00:00Z', cohortSize: 100, values: [1, 2.5] }]
  const value = { overall: everyone, series: [{ overall: everyone, cohorts }], currencyCodes: ['USD'], ...more }
  return create(QueryResponseSchema, { result: { case: 'retention', value } })
}

const open = (rows: object[], insightType = RETENTION, more = {}) => {
  const params = {
    it: String(insightType),
    ef: JSON.stringify(rows),
    gr: String(Granularity.DAY),
    tf: String(Date.parse('2026-12-20T00:00:00Z')),
    tt: String(Date.parse('2026-12-26T00:00:00Z')),
    ...more,
  }
  window.history.replaceState(null, '', `/insights?${new URLSearchParams(params)}`)
  return render(<Insights />)
}

const asked = (times: number) => waitFor(() => expect(query).toHaveBeenCalledTimes(times))
const askedNothing = async () => {
  await new Promise(resolve => setTimeout(resolve, 400))
  expect(query).not.toHaveBeenCalled()
}
const lastSpec = () => query.mock.lastCall?.[0].spec

// The box of the row with this name, which can be the head of a column too.
const row = (name: string) => screen.getByText(name, { ignore: 'table *' }).closest('div') as HTMLElement
const inRow = (name: string) => within(row(name))
const pick = async (opener: HTMLElement, option: RegExp) => {
  fireEvent.click(opener)
  await act(async () => void fireEvent.click(await screen.findByRole('option', { name: option })))
}
const pickEvent = (name: string, event: RegExp) => pick(inRow(name).getByRole('button', { name: 'Event' }), event)
const switchTo = async (kind: string) => {
  fireEvent.click(screen.getByText('insight'))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: kind })))
}

// The second event's, since the first has none.
const measureTo = async (name: string) => {
  fireEvent.click(screen.getByText('measure'))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
}

const START = 'Pick both events to start'
const DAY_RANGES_SENT = { retentionDayRanges: DAY_RANGES.spec.retentionDayRanges }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-26T12:00:00Z'))
  query.mockReset().mockImplementation(async () => answer())
  getFilterSchema.mockReset().mockImplementation(async ({ eventKind }: { eventKind: string }) =>
    create(GetFilterSchemaResponseSchema, {
      events: EVENTS,
      customPropertyKeys: PROPERTIES[eventKind] ?? Object.values(PROPERTIES).flat(),
    }),
  )
})
afterEach(() => vi.useRealTimers())

describe('the form of a retention that adds up', () => {
  it('asks for the first events, and for a number in the second ones added up', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    expect(lastSpec()).toMatchObject({
      insightType: RETENTION,
      retentionMeasure: PER_PERSON,
      events: [
        { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
        { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
      ],
    })
  })

  it('has both rows from the start, and asks once both have an event', async () => {
    query.mockImplementation(async () => answer({ currencyCodes: [] }))
    open(NO_EVENTS)
    expect(screen.getByText(START)).toBeTruthy()

    await pickEvent('First', /^signup/)
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(screen.getByText(START)).toBeTruthy()
    await askedNothing()

    await pickEvent('Then', /^purchase/)
    await asked(1)
    expect(lastSpec().events[1]).toMatchObject({ event: { kind: 'purchase' }, aggregation: TOTAL })
    expect(await screen.findByRole('table', { name: 'Times per person' })).toBeTruthy()
    // It takes no third event.
    expect(screen.queryByRole('button', { name: 'Event' })).toBeNull()
  })

  it('counts the second event per person or in total, and the first in no way', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    expect(inRow('First').queryByText('measure')).toBeNull()

    fireEvent.click(inRow('Then').getByText('measure'))
    const choices = within(await screen.findByRole('dialog')).getAllByRole('button')
    expect(choices.map(choice => choice.textContent)).toEqual([
      'Came back',
      'Came back on or after',
      'Sum per person',
      'Sum per person who did it',
      'Times per person',
      'Times per person who did it',
      'Share of people so far',
      'Sum',
      'Total events',
      'Number of people',
      'Return on ad spend (ROAS)',
    ])
    await act(async () => void fireEvent.click(choices[6]))
    await asked(2)
    const events = [
      { event: { kind: 'signup' }, aggregation: TOTAL },
      { event: { kind: 'purchase' }, aggregation: UNIQUE_USERS, aggregationProperty: '' },
    ]
    expect(lastSpec()).toMatchObject({ events, retentionMeasure: PER_PERSON })

    await measureTo('Number of people')
    await asked(3)
    expect(lastSpec()).toMatchObject({ events, retentionMeasure: IN_TOTAL })
    expect(await screen.findByRole('table', { name: 'Number of people' })).toBeTruthy()
    // A reload reads the same.
    expect(new URLSearchParams(window.location.search).get('ef')).toContain(`"retentionMeasure":${IN_TOTAL}`)
  })

  it('sums in total, as it does per person', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    await measureTo('Sum')
    await asked(2)
    const events = [{}, { aggregation: SUM, aggregationProperty: 'amount' }]
    expect(lastSpec()).toMatchObject({ events, retentionMeasure: IN_TOTAL })
    expect(inRow('Then').getByText('Sum')).toBeTruthy()
  })

  it('leaves out those who never do the second event', async () => {
    const { answer: value } = PER_PAYING_PERSON
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
    open([SIGN_UP, AMOUNT])
    await asked(1)
    await measureTo('Sum per person who did it')
    await asked(2)
    expect(lastSpec()).toMatchObject({
      retentionMeasure: PER_CONVERTED_PERSON,
      events: [{}, { aggregation: SUM, aggregationProperty: 'amount' }],
    })
    expect(await screen.findByText('–')).toBeTruthy()

    await measureTo('Times per person who did it')
    await asked(3)
    expect(lastSpec()).toMatchObject({
      retentionMeasure: PER_CONVERTED_PERSON,
      events: [{}, { aggregation: TOTAL, aggregationProperty: '' }],
    })
    expect(inRow('Then').queryByText('sum of')).toBeNull()
  })

  it('asks for an event that is only a filter, and shows it', async () => {
    open([ONLY_PRO, AMOUNT])
    await asked(1)
    const events = [{ event: { kind: '', filters: [{ property: 'plan', value: 'pro' }] } }, { event: PURCHASE }]
    expect(lastSpec()).toMatchObject({ retentionMeasure: PER_PERSON, events })
    expect(inRow('First').getByText('Any event')).toBeTruthy()
    expect(inRow('First').getByText('pro')).toBeTruthy()
  })

  it('waits for the property of a sum', async () => {
    open([SIGN_UP, { ...AMOUNT, aggregationProperty: '' }])
    expect(screen.getByText('Pick the property to add up')).toBeTruthy()
    await askedNothing()

    await pick(inRow('Then').getByText('sum of'), /^amount/)
    await asked(1)
    expect(await screen.findAllByText('$2.50')).toHaveLength(2)
  })

  it('keeps a row whose event is cleared, and no way to remove the row', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    expect(row('Then').nextElementSibling).toBeNull()

    const event = inRow('Then').getByText('purchase').closest('button')
    await act(async () => void fireEvent.click(event?.nextElementSibling as Element))
    expect(inRow('Then').getByRole('button', { name: 'Event' })).toBeTruthy()
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(screen.getByText(START)).toBeTruthy()
  })

  // Without its second event it would say who came back, which nobody asked for.
  it('asks nothing while an event is missing, whichever', async () => {
    const page = open([SIGN_UP, { ...AMOUNT, kind: '' }])
    expect(screen.getByText(START)).toBeTruthy()
    await askedNothing()
    page.unmount()

    open([{ ...SIGN_UP, kind: '' }, AMOUNT])
    expect(screen.getByText(START)).toBeTruthy()
    await askedNothing()
  })

  it('keeps its rows when the page reloads, whichever has no event yet', async () => {
    const page = open(NO_EVENTS)
    page.unmount()
    const again = render(<Insights />)
    await pickEvent('Then', /^purchase/)
    again.unmount()
    page.unmount()

    render(<Insights />)
    expect(inRow('First').getByRole('button', { name: 'Event' })).toBeTruthy()
    expect(inRow('Then').getByText('purchase')).toBeTruthy()
    expect(screen.getByText(START)).toBeTruthy()
  })

  it('gives a sum alone the second row, and a reload the same', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open([AMOUNT])
    expect(inRow('Then').getByText('purchase')).toBeTruthy()
    expect(inRow('First').getByRole('button', { name: 'Event' })).toBeTruthy()

    const kept = JSON.parse(new URLSearchParams(window.location.search).get('ef') ?? '')
    expect(kept.map(({ kind }: { kind: string }) => kind)).toEqual(['', 'purchase'])
    expect(warning).not.toHaveBeenCalled()
  })

  // Retention adds an average up, and Trends has it again after.
  it('leaves the measure of a trend as it was', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    await switchTo('Trends')
    await asked(2)
    fireEvent.click(inRow('B').getByText('measure'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Average' })))
    await asked(3)

    await switchTo('Retention')
    await asked(4)
    expect(lastSpec()).toMatchObject({ retentionMeasure: PER_PERSON, events: [{}, { aggregation: SUM }] })
    expect(inRow('Then').getByText('Sum per person')).toBeTruthy()

    await switchTo('Trends')
    await asked(5)
    expect(lastSpec().events[1]).toMatchObject({ aggregation: AVG, aggregationProperty: 'amount' })
  })

  it('leaves no row without an event to another chart, and says nothing of it', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open([AMOUNT])
    await switchTo('Trends')
    await asked(1)
    // The server takes a retention's measure on no other chart.
    expect(lastSpec()).toMatchObject({ insightType: TRENDS, retentionMeasure: UNSPECIFIED, events: [{}] })
    // The one that adds an event.
    expect(screen.getAllByRole('button', { name: 'Event' })).toHaveLength(1)
    expect(warning).not.toHaveBeenCalled()
  })

  it('says who starts when, and for how long the second event counts', async () => {
    open([SIGN_UP, AMOUNT])
    // In place of the letters, and of what they stand for.
    for (const text of ['A', 'B', /^Retention supports up to 2 events/]) expect(screen.queryByText(text)).toBeNull()
    const until = (limit: string) =>
      `People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most ${limit} after the start.`
    expect(screen.getByText(until('90 days'))).toBeTruthy()

    fireEvent.click(screen.getByText('granularity'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Hour' })))
    expect(screen.getByText(until('48 hours'))).toBeTruthy()
  })
})

describe('a retention that says who came back', () => {
  const cohorts = [{ cohort: '2026-12-24T00:00:00Z', cohortSize: 100, points: [{ value: 25 }] }]
  // Without a measure, and with every event counted: what each retention asked before it could add up.
  const CAME_BACK = {
    insightType: RETENTION,
    retentionMeasure: UNSPECIFIED,
    events: [
      { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
      { event: { kind: 'purchase' }, aggregation: TOTAL, aggregationProperty: '' },
    ],
  }

  beforeEach(() => {
    const value = { series: [{ cohorts }] }
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
  })

  it('is what two events ask for until B has another measure', async () => {
    open([SIGN_UP, PURCHASE])
    await asked(1)
    expect(lastSpec()).toMatchObject(CAME_BACK)
    expect(inRow('B').getByText('Came back')).toBeTruthy()
    expect(inRow('A').queryByText('measure')).toBeNull()
    expect(
      screen.getByText(
        sentence(
          'Retention supports up to 2 events (A = cohort, B = return). To add up what people spend or do instead, change the measure of B.',
        ),
      ),
    ).toBeTruthy()

    await measureTo('Times per person')
    await asked(2)
    expect(lastSpec()).toMatchObject({ ...CAME_BACK, retentionMeasure: PER_PERSON })
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(inRow('Then').getByText('purchase')).toBeTruthy()
  })

  it('is one choice away from a sum, whose events it keeps', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    await measureTo('Came back')
    await asked(2)
    expect(lastSpec()).toMatchObject(CAME_BACK)
    expect(inRow('B').queryByText('sum of')).toBeNull()
    expect(new URLSearchParams(window.location.search).get('ef')).not.toContain('retentionMeasure')
  })

  // Links and forms carry a trend's sum along. It has never made a retention of them another chart.
  it('is what the events of a trend ask for, whatever it measured', async () => {
    const page = open([SIGN_UP, SUMMED], TRENDS)
    await asked(1)
    await switchTo('Retention')
    await asked(2)
    expect(lastSpec()).toMatchObject(CAME_BACK)
    expect(inRow('B').getByText('Came back')).toBeTruthy()
    expect(inRow('B').queryByText('sum of')).toBeNull()
    page.unmount()

    open([SIGN_UP, SUMMED])
    await asked(3)
    expect(lastSpec()).toMatchObject(CAME_BACK)
    // Its amount is still there to be added up.
    await measureTo('Sum per person')
    await asked(4)
    expect(lastSpec()).toMatchObject({ retentionMeasure: PER_PERSON, events: [{}, { aggregationProperty: 'amount' }] })
  })

  // Such a server doesn't know the measure, and skips it.
  it('is not shown for a count that a server too old for one answers with it', async () => {
    open([SIGN_UP, { ...PURCHASE, retentionMeasure: PER_PERSON }])
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('Download CSV')).toBeNull()
    expect(screen.queryByText(/^Shared as/)).toBeNull()
  })

  it('starts with an event that is only a filter too, and a reload the same', async () => {
    const page = open([ONLY_PRO, AMOUNT])
    await asked(1)
    await measureTo('Came back')
    await asked(2)
    const events = [{ event: { kind: '', filters: [{ property: 'plan', value: 'pro' }] } }, { event: PURCHASE }]
    expect(lastSpec()).toMatchObject({ retentionMeasure: UNSPECIFIED, events })
    expect(await screen.findByText('Download CSV')).toBeTruthy()
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec()).toMatchObject({ retentionMeasure: UNSPECIFIED, events })
    expect(inRow('A').getByText('Any event')).toBeTruthy()
    expect(inRow('A').getByText('pro')).toBeTruthy()
  })
})

describe('a retention that says who came back then or later', () => {
  const LATER = { insightType: RETENTION, retentionMeasure: CAME_BACK_ON_OR_AFTER }
  const TABLE = { name: 'Came back that day or later' }
  const MEASURE = 'Came back on or after'

  beforeEach(() => {
    const { answer: value } = ON_OR_AFTER
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
  })

  it('is a measure of two events, which keep their letters, and a reload the same', async () => {
    const page = open([SIGN_UP, AMOUNT])
    await asked(1)
    await measureTo(MEASURE)
    await asked(2)
    const events = [
      { event: { kind: 'signup' }, aggregation: TOTAL },
      { event: { kind: 'purchase' }, aggregation: TOTAL, aggregationProperty: '' },
    ]
    expect(lastSpec()).toMatchObject({ ...LATER, events })
    expect(await screen.findByRole('table', TABLE)).toBeTruthy()
    expect(inRow('B').getByText(MEASURE)).toBeTruthy()
    expect(inRow('A').queryByText('measure')).toBeNull()
    expect(trackEvent).toHaveBeenLastCalledWith(
      'insight_queried',
      expect.objectContaining({ retentionMeasure: 'came_back_on_or_after' }),
    )
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec()).toMatchObject({ ...LATER, events })
  })

  it('is one of a single event, where the rest wait for a second', async () => {
    open([SIGN_UP])
    await asked(1)
    fireEvent.click(inRow('A').getByText('measure'))
    const choices = within(await screen.findByRole('dialog')).getAllByRole('button')
    const free = choices.filter(choice => choice.getAttribute('aria-disabled') === 'false')
    expect(free.map(choice => choice.textContent)).toEqual(['Came back', MEASURE])
    await act(async () => void fireEvent.click(choices[3]))
    expect(inRow('A').getByText('Came back')).toBeTruthy()

    await act(async () => void fireEvent.click(free[1]))
    await asked(2)
    expect(lastSpec()).toMatchObject({ ...LATER, events: [{ event: { kind: 'signup' } }] })

    // It stays with the chart as the second event comes, and has its place there.
    await pick(screen.getAllByRole('button', { name: 'Event' }).at(-1) as HTMLElement, /^purchase/)
    await asked(3)
    expect(lastSpec()).toMatchObject({ ...LATER, events: [{}, { event: { kind: 'purchase' } }] })
    expect(inRow('B').getByText(MEASURE)).toBeTruthy()
    expect(inRow('A').queryByText('measure')).toBeNull()
  })

  it('is given up for one that adds up, and for who came back that day', async () => {
    open([SIGN_UP, PURCHASE])
    await asked(1)
    await measureTo(MEASURE)
    await asked(2)
    await measureTo('Times per person')
    await asked(3)
    expect(lastSpec()).toMatchObject({ retentionMeasure: PER_PERSON })
    await measureTo('Came back')
    await asked(4)
    expect(lastSpec()).toMatchObject({ retentionMeasure: UNSPECIFIED })
    expect(new URLSearchParams(window.location.search).has('rt')).toBe(false)
  })

  // The filters below then choose people by A alone, which the letters don't say.
  it('says what the filters look at', async () => {
    const hint = () => {
      fireEvent.focus(document.querySelector('.cursor-help') as HTMLElement)
      return screen.findByText(/^Use up to two events/)
    }
    const page = open([SIGN_UP, PURCHASE])
    expect((await hint()).textContent).not.toContain('look at A')
    page.unmount()

    open([SIGN_UP, PURCHASE], RETENTION, { rt: JSON.stringify({ onOrAfter: true }) })
    expect((await hint()).textContent).toMatch(
      /A is used for both cohort and return\. The filters and the breakdown below look at A\. To narrow B, filter its own row\.$/,
    )
  })

  it('says so when nobody did the first event', async () => {
    const warning = vi.spyOn(console, 'warn')
    query.mockImplementation(async () => answer({ overall: {}, series: [], currencyCodes: [] }))
    open([SIGN_UP], RETENTION, { rt: JSON.stringify({ onOrAfter: true }) })
    expect(await screen.findByText('Nobody did the first event in this period')).toBeTruthy()
    expect(screen.queryByText(/^Shared as/)).toBeNull()
    // It is an answer, which the server isn't to be suspected for.
    expect(warning).not.toHaveBeenCalled()
  })
})

describe('who starts a retention', () => {
  const { FIRST_IN_RANGE, FIRST_EVER } = RetentionJoin
  const EVER =
    'People start the first time they ever do the first event. “Ever” goes back as far as Pug has your events, so in your first weeks everybody looks new.'
  const startWith = async (name: string) => {
    fireEvent.click(screen.getByText('start'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  }

  it('is whoever does its event for the first time ever once that is chosen, and a reload the same', async () => {
    const { answer: value } = FIRST_TIME_EVER
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
    const page = open([SIGN_UP])
    await asked(1)
    expect(lastSpec()).toMatchObject({ retentionJoin: RetentionJoin.UNSPECIFIED })
    expect(inRow('A').getByText('First time in these dates')).toBeTruthy()
    expect(inRow('A').getByText('Came back')).toBeTruthy()

    await startWith('First time ever')
    await asked(2)
    expect(lastSpec()).toMatchObject({ retentionJoin: FIRST_EVER, retentionMeasure: UNSPECIFIED })
    expect(screen.getByText(EVER)).toBeTruthy()
    expect(screen.queryByText(/^Retention supports up to 2 events/)).toBeNull()
    // The table of who came back, as with everybody in it.
    expect((await screen.findAllByText('100%')).length).toBeGreaterThan(0)
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec()).toMatchObject({ retentionJoin: FIRST_EVER })
    await startWith('First time in these dates')
    await asked(4)
    expect(lastSpec()).toMatchObject({ retentionJoin: RetentionJoin.UNSPECIFIED })
    expect(new URLSearchParams(window.location.search).has('rt')).toBe(false)
  })

  it('is chosen on the first of two rows, whatever the second one measures', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    expect(inRow('Then').queryByText('start')).toBeNull()
    expect(inRow('First').queryByText('measure')).toBeNull()
    await startWith('First time ever')
    await asked(2)
    expect(lastSpec()).toMatchObject({ retentionJoin: FIRST_EVER, retentionMeasure: PER_PERSON })
    expect(screen.getByText(`${EVER} The second event counts up to now, at most 90 days after the start.`)).toBeTruthy()

    await measureTo('Came back')
    await asked(3)
    expect(lastSpec()).toMatchObject({ retentionJoin: FIRST_EVER, retentionMeasure: UNSPECIFIED })
    expect(inRow('A').getByText('First time ever')).toBeTruthy()
    expect(inRow('B').queryByText('start')).toBeNull()
  })

  // An assistant can name it.
  it('shows the usual choice by its other name too', async () => {
    open([SIGN_UP], RETENTION, { rt: JSON.stringify({ join: FIRST_IN_RANGE }) })
    await asked(1)
    expect(inRow('A').getByText('First time in these dates')).toBeTruthy()
  })
})

describe('the columns of a retention', () => {
  const { DAY, WEEK } = Granularity
  const NEEDS_A_YEAR = '24-hour days need a time range of at most 365 days. Pick a shorter one, or use day ranges.'
  const chip = () => screen.getByText('columns').closest('button') as HTMLElement
  const chosen = () => chip().textContent?.slice('columns'.length)
  const choose = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  const isOff = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-disabled') === 'true'
  const lastRows = () => query.mock.lastCall?.[0].granularity
  const having = (options: object, granularity = DAY, days = 6) => ({
    rt: JSON.stringify(options),
    gr: String(granularity),
    tf: String(Date.parse('2026-12-26T00:00:00Z') - days * 86_400_000),
  })

  it('are 24-hour days once those are chosen, and a reload the same', async () => {
    const { answer: value } = ROLLING_DAYS
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
    const page = open([SIGN_UP])
    await asked(1)
    expect(chosen()).toBe('Each day')
    expect(lastSpec()).toMatchObject({ retentionRollingDays: false, retentionDayRanges: [] })
    fireEvent.click(chip())
    await choose('24 hours')
    await asked(2)
    expect(lastSpec()).toMatchObject({ retentionRollingDays: true, retentionMeasure: UNSPECIFIED })
    expect(chosen()).toBe('24-hour days')
    expect(
      screen.getByText(
        'A day is 24 hours from the moment somebody starts, so a row gets its first number a day later.',
      ),
    ).toBeTruthy()
    expect(await screen.findByRole('table', { name: 'Came back' })).toBeTruthy()
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec()).toMatchObject({ retentionRollingDays: true })
    fireEvent.click(chip())
    await choose('A calendar day')
    await asked(4)
    expect(lastSpec()).toMatchObject({ retentionRollingDays: false })
    expect(new URLSearchParams(window.location.search).has('rt')).toBe(false)
  })

  it('are ranges of days once some are chosen, sent by their last day', async () => {
    const { answer: value } = DAY_RANGES
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value } }))
    const page = open([SIGN_UP, AMOUNT], RETENTION, having({ dayRanges: [[4, 7]] }))
    await asked(1)
    expect(chosen()).toBe('1 range')
    expect(
      screen.getByText(/even if it isn't their first time\. Each column counts only its own days\. Day 0 is/),
    ).toBeTruthy()
    fireEvent.click(chip())
    await choose('Add days')
    fireEvent.change(screen.getAllByLabelText('First day')[1], { target: { value: '1' } })
    await act(async () => void fireEvent.change(screen.getAllByLabelText('Last day')[1], { target: { value: '3' } }))
    await waitFor(() => expect(lastSpec()).toMatchObject({ retentionMeasure: PER_PERSON, ...DAY_RANGES_SENT }))
    expect(chosen()).toBe('2 ranges')
    page.unmount()

    const times = query.mock.calls.length
    render(<Insights />)
    await asked(times + 1)
    expect(lastSpec()).toMatchObject(DAY_RANGES_SENT)
    expect(await screen.findByText('Days 1–3', { selector: 'th *' })).toBeTruthy()
    fireEvent.click(chip())
    // As they were typed.
    expect(screen.getAllByLabelText('First day').map(field => (field as HTMLInputElement).value)).toEqual(['4', '1'])
  })

  // The server takes 24-hour days by day alone, and ranges by no hour. What was picked is there again without them.
  it('have a row for each day where they need that, until they are given up', async () => {
    open([SIGN_UP], RETENTION, having({ rollingDays: true }, WEEK))
    await asked(1)
    expect(lastRows()).toBe(DAY)
    fireEvent.click(chip())
    await choose('A calendar day')
    await asked(2)
    expect(lastRows()).toBe(WEEK)
    expect(chosen()).toBe('Each week')
  })

  it.each([
    ['24-hour days', { rollingDays: true }, ['Day']],
    ['ranges', { dayRanges: [[1, 3]] }, ['Day', 'Week', 'Month']],
    ['calendar days', {}, ['Hour', 'Day', 'Week', 'Month']],
  ])('leave the rows only the sizes that go with %s', async (_, options, free) => {
    open([SIGN_UP], RETENTION, having(options))
    await asked(1)
    fireEvent.click(screen.getByText('granularity'))
    expect(['Hour', 'Day', 'Week', 'Month'].filter(size => !isOff(size))).toEqual(free)
  })

  it('are no 24-hour days over more than a year, unless in ranges', async () => {
    const page = open([SIGN_UP], RETENTION, having({ rollingDays: true }, WEEK, 700))
    expect(await screen.findByText(NEEDS_A_YEAR)).toBeTruthy()
    await askedNothing()
    fireEvent.click(chip())
    expect(isOff('24 hours')).toBe(false)
    await choose('Days 1–3, 4–7, 8–14, 15–30')
    await asked(1)
    expect(lastRows()).toBe(WEEK)
    expect(screen.queryByText(NEEDS_A_YEAR)).toBeNull()
    page.unmount()

    open([SIGN_UP], RETENTION, having({}, WEEK, 700))
    fireEvent.click(chip())
    expect(isOff('24 hours')).toBe(true)
  })

  it('are no ranges for who came back then or later, nor that for ranges', async () => {
    const page = open([SIGN_UP], RETENTION, having({ onOrAfter: true }))
    await asked(1)
    fireEvent.click(chip())
    expect(isOff('First 7, 30 and 90 days')).toBe(true)
    expect(isOff('24 hours')).toBe(false)
    page.unmount()

    open([SIGN_UP], RETENTION, having({ dayRanges: [[1, 3]] }))
    await asked(2)
    fireEvent.click(screen.getByText('measure'))
    const later = await screen.findByRole('button', { name: 'Came back on or after' })
    expect(later.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(later)
    expect(inRow('A').getByText('Came back')).toBeTruthy()
  })

  it('are chosen for a retention alone', async () => {
    open([SIGN_UP], TRENDS, having({ rollingDays: true }, WEEK))
    await asked(1)
    expect(screen.queryByText('columns')).toBeNull()
    expect(lastRows()).toBe(WEEK)
    expect(lastSpec()).toMatchObject({ retentionRollingDays: false })
  })
})

describe('Lifetime value (LTV) in the list of charts', () => {
  const LTV = 'Lifetime value (LTV)'
  const schemaOf = (names: string[]) =>
    create(GetFilterSchemaResponseSchema, {
      events: names.map(name => ({ name })),
      customPropertyKeys: PROPERTIES.purchase,
    })
  const project = async (names: string[], rows: object[] = [], insightType = TRENDS) => {
    const schema = schemaOf(names)
    getFilterSchema.mockImplementation(async () => schema)
    open(rows, insightType)
    await waitFor(() => expect(getDefaultStore().get(filterSchemaAtom)).toBe(schema))
  }

  it('fills in both events, for a chart like any other', async () => {
    await project(['page_view', 'signup', 'purchase'])
    await switchTo(LTV)
    await asked(1)
    expect(lastSpec()).toMatchObject({
      insightType: RETENTION,
      retentionMeasure: PER_PERSON,
      events: [
        { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
        { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
      ],
    })
    // It is a shortcut, so the chip names the chart.
    expect(screen.getByText('insight').closest('button')?.textContent).toBe('insightRetention')
    expect(inRow('Then').getByText('Sum per person')).toBeTruthy()
  })

  it.each<[string, InsightType, object[], string, string, string]>([
    ['a trend with a sum', TRENDS, [VISIT, ORDER], 'signup', 'order', 'total'],
    ['a funnel that was one', InsightType.FUNNEL, [VISIT, ORDER], 'signup', 'order', 'total'],
    ['who came back', RETENTION, [VISIT, SIGN_UP], 'page_view', 'purchase', 'amount'],
    ['a sum without a first event', RETENTION, [{ kind: '', filters: [] }, AMOUNT], 'signup', 'purchase', 'amount'],
  ])('keeps what is in its place in %s', async (_, insightType, rows, start, payment, aggregationProperty) => {
    await project(['page_view', 'signup', 'purchase', 'order'], rows, insightType)
    await switchTo(LTV)
    await waitFor(() => expect(lastSpec()).toMatchObject({ insightType: RETENTION, retentionMeasure: PER_PERSON }))
    const events = [{ event: { kind: start } }, { event: { kind: payment }, aggregationProperty }]
    expect(lastSpec()).toMatchObject({ events })
  })

  // Pressed sooner, it would leave both rows empty.
  it('waits for the events of the project', async () => {
    let land = (_: GetFilterSchemaResponse) => {}
    getFilterSchema.mockImplementation(() => new Promise(resolve => (land = resolve)))
    getDefaultStore().set(filterSchemaAtom, null)
    open([], TRENDS)
    fireEvent.click(screen.getByText('insight'))
    const option = () => screen.getByRole('button', { name: LTV })
    expect(option().getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(option())
    expect(screen.queryByText('Then')).toBeNull()

    await act(async () => land(schemaOf(['signup', 'purchase'])))
    expect(option().getAttribute('aria-disabled')).toBe('false')
  })

  it('has the sum chosen where the payment has no known name', async () => {
    await project(['signup', 'order_paid'])
    await switchTo(LTV)
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(screen.getByText(START)).toBeTruthy()

    await pickEvent('Then', /^order_paid/)
    expect(inRow('Then').getByText('Sum per person')).toBeTruthy()
    expect(screen.getByText('Pick the property to add up')).toBeTruthy()
    await askedNothing()
  })
})

describe('a return on ad spend', () => {
  const ROAS = 'Return on ad spend (ROAS)'
  const PAID = { ...SUMMED, retentionMeasure: RETURN_ON_SPEND }
  const SPEND = { kind: 'ad_spend', filters: [], aggregationProperty: 'amount' }
  const SPENT = { event: { kind: 'ad_spend', filters: [] }, amountProperty: 'amount' }
  const chosen = (more = {}) => ({ rt: JSON.stringify({ spend: SPEND, ...more }) })
  const PICK = 'Pick the event that has your ad spend'

  const events = ['page_view', 'signup', 'purchase', 'ad_spend'].map(name => ({ name }))
  const sending = async (names = events) => {
    const schema = create(GetFilterSchemaResponseSchema, { events: names })
    getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
      eventKind ? create(GetFilterSchemaResponseSchema, { customPropertyKeys: PROPERTIES[eventKind] }) : schema,
    )
    return () => waitFor(() => expect(getDefaultStore().get(filterSchemaAtom)).toBe(schema))
  }

  beforeEach(async () => {
    await sending()
    query.mockImplementation(async ({ spec }) => {
      const { answer: value } = spec.breakdowns.length > 0 ? RETURN_BY_CAMPAIGN : WITHOUT_BREAKDOWN
      return create(QueryResponseSchema, { result: { case: 'retention', value } })
    })
  })

  it('asks for a third event, which has the spend, and for its amount', async () => {
    query.mockImplementationOnce(async () => answer())
    open([VISIT, AMOUNT])
    await asked(1)
    expect(screen.queryByText('Spend')).toBeNull()

    await measureTo(ROAS)
    expect(screen.getByText(PICK)).toBeTruthy()
    expect(screen.getByText('ad_spend')).toBeTruthy()
    await pickEvent('Spend', /^ad_spend/)
    expect(screen.getByText('Pick the property to add up')).toBeTruthy()
    await pick(inRow('Spend').getByText('sum of'), /^amount/)
    await asked(2)
    expect(lastSpec()).toMatchObject({
      retentionMeasure: RETURN_ON_SPEND,
      events: [{ event: { kind: 'page_view' } }, { event: { kind: 'purchase' }, aggregation: SUM }],
      retentionSpend: { ...SPENT, breakdownProperties: [] },
    })
    expect(await screen.findByRole('table', { name: 'Return on ad spend' })).toBeTruthy()
  })

  it('says which of the spend stands for each breakdown, and takes another', async () => {
    const breakdowns = { bd: JSON.stringify(['$utmCampaign', 'plan']) }
    const page = open([VISIT, PAID], RETENTION, { ...chosen({ spendProperties: { plan: 'tier' } }), ...breakdowns })
    await asked(1)
    expect(lastSpec().retentionSpend).toMatchObject({ ...SPENT, breakdownProperties: ['campaign', 'tier'] })
    expect(inRow('Spend').getByText(sentence('$utmCampaign ='))).toBeTruthy()

    await pick(inRow('Spend').getByText('campaign'), /^campaign_name/)
    await asked(2)
    expect(lastSpec().retentionSpend.breakdownProperties).toEqual(['campaign_name', 'tier'])
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec().retentionSpend).toMatchObject({ ...SPENT, breakdownProperties: ['campaign_name', 'tier'] })
  })

  it('filters the spend in its own row, which a reload keeps', async () => {
    const page = open([VISIT, PAID], RETENTION, chosen())
    await asked(1)
    await pick(inRow('Spend').getByRole('button', { name: 'Filter' }), /^campaign_name/)
    fireEvent.click(screen.getByRole('button', { name: /is set$/ }))
    await asked(2)
    const filters = [{ property: 'campaign_name', operator: FilterOperator.IS_SET }]
    expect(lastSpec()).toMatchObject({ filterGroups: [], retentionSpend: { event: { kind: 'ad_spend', filters } } })
    page.unmount()

    render(<Insights />)
    await asked(3)
    expect(lastSpec().retentionSpend.event).toMatchObject({ kind: 'ad_spend', filters })
  })

  it('takes a spend that is only a filter, and shows it', async () => {
    open([VISIT, PAID], RETENTION, chosen({ spend: { ...SPEND, ...ONLY_PRO } }))
    await asked(1)
    expect(lastSpec().retentionSpend.event).toMatchObject({ kind: '', filters: [{ property: 'plan', value: 'pro' }] })
    expect(inRow('Spend').getByText('Any event')).toBeTruthy()
    expect(inRow('Spend').getByText('pro')).toBeTruthy()
  })

  it('takes one currency on both sides', async () => {
    const mixed = { ...RETURN_BY_CAMPAIGN.answer, currencyCodes: ['EUR', 'USD'], spendCurrencyCodes: ['EUR', 'USD'] }
    query.mockImplementationOnce(async () => answer(mixed))
    open([VISIT, PAID], RETENTION, chosen())
    fireEvent.click(await screen.findByRole('button', { name: 'Only USD' }))
    await asked(2)
    const filters = [{ property: 'currency', operator: FilterOperator.IN, values: ['USD', 'usd'] }]
    expect(lastSpec()).toMatchObject({
      events: [{ event: { filters: [] } }, { event: { kind: 'purchase', filters } }],
      retentionSpend: { event: { kind: 'ad_spend', filters }, amountProperty: 'amount' },
    })
  })

  it('leaves a sum per person as it was, once that is asked for instead', async () => {
    open([VISIT, PAID], RETENTION, chosen())
    await asked(1)
    await measureTo('Sum per person')
    await asked(2)
    expect(screen.queryByText('Spend')).toBeNull()
    expect(lastSpec().retentionSpend).toBeUndefined()
    // It is there again on the way back.
    await measureTo(ROAS)
    await asked(3)
    expect(lastSpec().retentionSpend).toMatchObject(SPENT)
  })

  it('is filled in from the list of charts, by campaign from the first visit ever', async () => {
    const loaded = await sending()
    open([{ ...VISIT, kind: 'signup' }], TRENDS)
    await loaded()
    await switchTo(ROAS)
    await waitFor(() => expect(lastSpec()?.insightType).toBe(RETENTION))
    expect(lastSpec()).toMatchObject({
      retentionMeasure: RETURN_ON_SPEND,
      retentionJoin: RetentionJoin.FIRST_EVER,
      events: [
        { event: { kind: 'page_view' } },
        { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
      ],
      breakdowns: [{ property: '$utmCampaign' }],
      retentionSpend: { ...SPENT, breakdownProperties: ['campaign'] },
    })
    // It is a shortcut, so the chip names the chart.
    expect(screen.getByText('insight').closest('button')?.textContent).toBe('insightRetention')
  })

  it('says what to send where the project has sent no spend', async () => {
    const loaded = await sending(events.slice(0, 3))
    open([], TRENDS)
    await loaded()
    await switchTo(ROAS)
    expect(screen.getByText(PICK)).toBeTruthy()
    expect(
      screen.getByText(
        sentence(
          'Send ad_spend from your server, one per campaign and day, with what it cost. Or pick an event of your own in the Spend row.',
        ),
      ),
    ).toBeTruthy()
    expect(inRow('Spend').getByRole('button', { name: 'Event' })).toBeTruthy()
    await askedNothing()
  })
})

describe('the answer of a retention that adds up', () => {
  it('keeps the words it was asked with while the next one loads', async () => {
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByRole('table', { name: 'Sum of amount per person' })).toBeTruthy()

    let land = (_: QueryResponse) => {}
    query.mockImplementation(() => new Promise(resolve => (land = resolve)))
    await pick(inRow('Then').getByText('sum of'), /^tax/)
    await asked(2)
    expect(screen.getByRole('table', { name: 'Sum of amount per person' })).toBeTruthy()

    await act(async () => land(answer()))
    expect(screen.getByRole('table', { name: 'Sum of tax per person' })).toBeTruthy()
  })

  it('asks for the events in one currency', async () => {
    query.mockImplementationOnce(async () => answer({ currencyCodes: ['EUR', 'USD'] }))
    open([SIGN_UP, AMOUNT])
    fireEvent.click(await screen.findByRole('button', { name: 'Only EUR' }))
    await asked(2)
    expect(lastSpec().events).toMatchObject([
      { event: { kind: 'signup', filters: [] } },
      {
        event: {
          kind: 'purchase',
          filters: [{ property: 'currency', operator: FilterOperator.IN, values: ['EUR', 'eur'] }],
        },
        aggregation: SUM,
        aggregationProperty: 'amount',
      },
    ])
    expect(inRow('Then').getByText('currency')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Only EUR' })).toBeNull())
  })

  // The table stays until the next answer, and who came back has no currency to choose.
  it('offers no currency once the form asks who came back', async () => {
    query.mockImplementationOnce(async () => answer({ currencyCodes: ['EUR', 'USD'] }))
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByRole('button', { name: 'Only EUR' })).toBeTruthy()

    query.mockReturnValue(new Promise(() => {}))
    await measureTo('Came back')
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Only EUR' })).toBeNull()
  })

  it('says so when nobody did the first event', async () => {
    query.mockImplementation(async () => answer({ overall: {}, series: [], currencyCodes: [] }))
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByText('Nobody did the first event in this period')).toBeTruthy()
    expect(screen.queryByText(/^Shared as/)).toBeNull()
  })

  it('names a shared picture after both events', async () => {
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByText('Shared as Retention · signup, purchase')).toBeTruthy()
  })
})
