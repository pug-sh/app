import { create, type Message, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  CohortMetricsBasis,
  type CohortMetricsResultSchema,
  Granularity,
  InsightType,
  type QueryResponse,
  QueryResponseSchema,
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

const { COHORT_METRICS, RETENTION, TRENDS } = InsightType
const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
const { STRING, FLOAT } = PropertyValueType

const SIGN_UP = { kind: 'signup', filters: [] }
const PURCHASE = { kind: 'purchase', filters: [] }
const AMOUNT = { ...PURCHASE, aggregation: SUM, aggregationProperty: 'amount' }

const EVENTS = [{ name: 'signup' }, { name: 'purchase' }]
const PROPERTIES: Record<string, { name: string; valueType: PropertyValueType }[]> = {
  signup: [{ name: 'plan', valueType: STRING }],
  purchase: [
    { name: 'amount', valueType: FLOAT },
    { name: 'tax', valueType: FLOAT },
  ],
}

const answer = (more: Exclude<MessageInitShape<typeof CohortMetricsResultSchema>, Message> = {}) => {
  const everyone = { personCount: 100n, values: [1, 2.5], maturePersonCounts: [100n, 100n] }
  const startTime = timestampFromDate(new Date('2026-12-24T00:00:00Z'))
  const cohorts = [{ startTime, personCount: 100n, values: [1, 2.5] }]
  const value = { overall: everyone, series: [{ overall: everyone, cohorts }], currencyCodes: ['USD'], ...more }
  return create(QueryResponseSchema, { result: { case: 'cohortMetrics', value } })
}

const open = (rows: object[], insightType = COHORT_METRICS) => {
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

describe('the form of a cohort metrics chart', () => {
  it('asks for the first events, and for a number in the second ones added up', async () => {
    open([SIGN_UP, AMOUNT])
    await asked(1)
    expect(lastSpec()).toMatchObject({
      insightType: COHORT_METRICS,
      events: [
        { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
        { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
      ],
    })
  })

  it('has both rows from the start, and asks once both have an event', async () => {
    query.mockImplementation(async () => answer({ currencyCodes: [] }))
    open([])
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
    open([SIGN_UP, PURCHASE])
    await asked(1)
    expect(inRow('First').queryByText('measure')).toBeNull()

    fireEvent.click(inRow('Then').getByText('measure'))
    const choices = within(await screen.findByRole('dialog')).getAllByRole('button')
    expect(choices.map(choice => choice.textContent)).toEqual([
      'Sum per person',
      'Times per person',
      'Share of people',
      'Sum',
      'Total events',
      'Number of people',
    ])
    await act(async () => void fireEvent.click(choices[2]))
    await asked(2)
    const events = [
      { event: { kind: 'signup' }, aggregation: TOTAL },
      { event: { kind: 'purchase' }, aggregation: UNIQUE_USERS, aggregationProperty: '' },
    ]
    expect(lastSpec()).toMatchObject({ events, cohortMetricsBasis: CohortMetricsBasis.UNSPECIFIED })

    fireEvent.click(inRow('Then').getByText('measure'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Number of people' })))
    await asked(3)
    expect(lastSpec()).toMatchObject({ events, cohortMetricsBasis: CohortMetricsBasis.TOTAL })
    expect(await screen.findByRole('table', { name: 'Number of people' })).toBeTruthy()
    // A reload reads the same.
    expect(new URLSearchParams(window.location.search).get('ef')).toContain('"inTotal":true')
  })

  it('waits for the property of a sum', async () => {
    open([SIGN_UP, { ...PURCHASE, aggregation: SUM }])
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

  it('keeps an event in Then when the page reloads with First still empty', async () => {
    const page = open([])
    await pickEvent('Then', /^purchase/)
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

  it('puts the event whose number Trends adds up second', async () => {
    open([AMOUNT, SIGN_UP], TRENDS)
    await switchTo('Cohort metrics')
    await waitFor(() => expect(lastSpec()?.insightType).toBe(COHORT_METRICS))
    expect(lastSpec().events).toMatchObject([
      { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
      { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
    ])
  })

  it('takes the same event twice, to follow people from their first one', async () => {
    open([PURCHASE, AMOUNT])
    await asked(1)
    expect(lastSpec()).toMatchObject({
      insightType: COHORT_METRICS,
      events: [
        { event: { kind: 'purchase' }, aggregation: TOTAL },
        { event: { kind: 'purchase' }, aggregation: SUM },
      ],
    })
  })

  it('leaves no row without an event to another chart, and says nothing of it', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open([AMOUNT])
    await switchTo('Trends')
    await asked(1)
    expect(lastSpec().events).toHaveLength(1)
    // The one that adds an event.
    expect(screen.getAllByRole('button', { name: 'Event' })).toHaveLength(1)
    expect(warning).not.toHaveBeenCalled()
  })

  it('says who starts when, and for how long the second event counts', async () => {
    open([SIGN_UP, AMOUNT])
    const until = (limit: string) =>
      `People start when they do the first event in the time range, even if it isn't their first time. The second event counts up to now, at most ${limit} after the start.`
    expect(screen.getByText(until('90 days'))).toBeTruthy()

    fireEvent.click(screen.getByText('granularity'))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Hour' })))
    expect(screen.getByText(until('48 hours'))).toBeTruthy()
  })

  it('is offered under Retention, and takes its events along', async () => {
    query.mockImplementation(async () => create(QueryResponseSchema, { result: { case: 'retention', value: {} } }))
    open([SIGN_UP, PURCHASE], RETENTION)
    expect(
      screen.getByText(
        sentence(
          'Retention supports up to 2 events (A = cohort, B = return). For what people spend or do in total, see Cohort metrics.',
        ),
      ),
    ).toBeTruthy()
    await asked(1)

    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Cohort metrics' })))
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(inRow('Then').getByText('purchase')).toBeTruthy()
    await waitFor(() => expect(lastSpec()).toMatchObject({ insightType: COHORT_METRICS, events: [{}, {}] }))
  })
})

describe('Lifetime value (LTV) in the list of charts', () => {
  const LTV = 'Lifetime value (LTV)'
  const project = async (...names: string[]) => {
    const schema = create(GetFilterSchemaResponseSchema, {
      events: names.map(name => ({ name })),
      customPropertyKeys: PROPERTIES.purchase,
    })
    getFilterSchema.mockImplementation(async () => schema)
    open([], TRENDS)
    await waitFor(() => expect(getDefaultStore().get(filterSchemaAtom)).toBe(schema))
  }

  it('fills in both events, for a chart like any other', async () => {
    await project('page_view', 'signup', 'purchase')
    await switchTo(LTV)
    await asked(1)
    expect(lastSpec()).toMatchObject({
      insightType: COHORT_METRICS,
      events: [
        { event: { kind: 'signup' }, aggregation: TOTAL, aggregationProperty: '' },
        { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' },
      ],
    })
    // It is a shortcut, so the chip names the chart.
    expect(screen.getByText('insight').closest('button')?.textContent).toBe('insightCohort metrics')
    expect(inRow('Then').getByText('Sum per person')).toBeTruthy()
  })

  it('has the sum chosen where the payment has no known name', async () => {
    await project('signup', 'order_paid')
    await switchTo(LTV)
    expect(inRow('First').getByText('signup')).toBeTruthy()
    expect(screen.getByText(START)).toBeTruthy()

    await pickEvent('Then', /^order_paid/)
    expect(inRow('Then').getByText('Sum per person')).toBeTruthy()
    expect(screen.getByText('Pick the property to add up')).toBeTruthy()
    await askedNothing()
  })
})

describe('the answer of a cohort metrics chart', () => {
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

  it('says so when nobody did the first event', async () => {
    query.mockImplementation(async () => answer({ overall: undefined, series: [], currencyCodes: [] }))
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByText('Nobody did the first event in this period')).toBeTruthy()
    expect(screen.queryByText(/^Shared as/)).toBeNull()
  })

  it('names a shared picture after both events', async () => {
    open([SIGN_UP, AMOUNT])
    expect(await screen.findByText('Shared as Cohort metrics · signup, purchase')).toBeTruthy()
  })
})
