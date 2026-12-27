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
  RetentionMeasure,
  type RetentionResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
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
const { filterSchemaAtom } = await import('../events/filter-schema.atoms')

const { RETENTION, TRENDS } = InsightType
const { TOTAL, UNIQUE_USERS, SUM, AVG } = AggregationType
const { UNSPECIFIED, PER_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure
const { STRING, FLOAT } = PropertyValueType

const SIGN_UP = { kind: 'signup', filters: [] }
const PURCHASE = { kind: 'purchase', filters: [] }
// As a trend has it, and as a retention adds it up.
const SUMMED = { ...PURCHASE, aggregation: SUM, aggregationProperty: 'amount' }
const AMOUNT = { ...SUMMED, retentionMeasure: PER_PERSON }
const VISIT = { kind: 'page_view', filters: [] }
const ORDER = { ...SUMMED, kind: 'order', aggregationProperty: 'total' }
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
}

const answer = (more: Exclude<MessageInitShape<typeof RetentionResultSchema>, Message> = {}) => {
  const everyone = { personCount: 100n, values: [1, 2.5], maturePersonCounts: [100n, 100n] }
  const cohorts = [{ cohort: '2026-12-24T00:00:00Z', cohortSize: 100, values: [1, 2.5] }]
  const value = { overall: everyone, series: [{ overall: everyone, cohorts }], currencyCodes: ['USD'], ...more }
  return create(QueryResponseSchema, { result: { case: 'retention', value } })
}

const open = (rows: object[], insightType = RETENTION) => {
  const params = {
    it: String(insightType),
    ef: JSON.stringify(rows),
    gr: String(Granularity.DAY),
    tf: String(Date.parse('2026-12-20T00:00:00Z')),
    tt: String(Date.parse('2026-12-26T00:00:00Z')),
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

// The box of the row with this name.
const row = (name: string) => screen.getByText(name).closest('div') as HTMLElement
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
      'Sum per person',
      'Times per person',
      'Share of people so far',
      'Sum',
      'Total events',
      'Number of people',
    ])
    await act(async () => void fireEvent.click(choices[3]))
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

  // An assistant can save such an event.
  it('asks for one that is only a filter', async () => {
    const { CUSTOM: source } = PropertySource
    const filters = [{ kind: 'single', property: 'plan', source, operator: FilterOperator.EQUALS, value: 'pro' }]
    open([{ kind: '', filters }, AMOUNT])
    await asked(1)
    expect(lastSpec().events).toMatchObject([
      { event: { kind: '', filters: [{ property: 'plan', value: 'pro' }] } },
      { event: { kind: 'purchase' } },
    ])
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
