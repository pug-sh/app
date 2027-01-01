import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  BreakdownSchema,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { insightsSearchFromSpec } from '@/lib/insights-link'
import { isSavedKind } from '@/lib/saved-events'
import { answerByDay } from '@/test/funnel-points'
import { opened } from '@/test/insights-address'
import { runClock } from '@/test/run-clock'
import {
  OLD_TRIAL,
  OLD_TRIAL_KIND,
  READ_BY_AI,
  READ_BY_AI_KIND,
  SIGNED_UP,
  SIGNED_UP_KIND,
  TRACKED,
  TRACKED_KIND,
} from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { sentence } from '@/test/sentence'
import { INSIGHT_TYPE_VALUES, insightTypes } from './constants'

const { query, getFilterSchema, downloadBlob } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  downloadBlob: vi.fn(),
}))

vi.mock('@/lib/capture-chart', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/capture-chart')>()),
  downloadBlob,
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightsRPCAtom: atom({ query, getFilterSchema }), savedEventsRPCAtom: atom(savedEventsRPC) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Acme' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

// Its picture is drawn on a canvas, which happy-dom has none of.
vi.mock('@/components/share-chart-button', () => ({
  ShareChartButton: ({ defaultTitle }: { defaultTitle: string }) => <output>{defaultTitle}</output>,
}))

const Insights = (await import('./index.page')).default
const { eventNames } = await import('../dashboards/names')

const NOW = new Date('2026-12-31T12:00:00Z')
const YESTERDAY = new Date('2026-12-30T00:00:00Z')
const LISTED = create(ListResponseSchema, { savedEvents: [READ_BY_AI, SIGNED_UP, TRACKED, OLD_TRIAL] })

// What the answers call the saved events, and what has come in by now.
let answered: Record<string, string>
let comeIn: string[]

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const trendOf = (...kinds: string[]): Spec => ({
  insightType: InsightType.TRENDS,
  events: kinds.map(kind => ({ event: { kind } })),
})
const open = async (spec?: Spec) => {
  const range = { from: YESTERDAY, to: NOW }
  const search = spec ? insightsSearchFromSpec(create(InsightQuerySpecSchema, spec), range, Granularity.DAY) : ''
  window.history.replaceState(null, '', `/insights?${search}`)
  render(
    <Provider store={createStore()}>
      <Insights />
    </Provider>,
  )
  // A step of the clock would let the chart ask before the page has read the project's list.
  await act(async () => {})
  await runClock(5)
}
const showTable = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Table' })))
}
// Of all the events here, only this one is sent with the property.
const sentWith = (property: string, by: string) =>
  getFilterSchema.mockImplementation(async ({ eventKind }: { eventKind: string }) =>
    create(GetFilterSchemaResponseSchema, {
      events: comeIn.map(name => ({ name, count: 5n })),
      customPropertyKeys: eventKind === by ? [{ name: property, count: 5n }] : [],
    }),
  )
const heads = () => [...document.querySelectorAll('th')].map(({ textContent }) => textContent?.trim())

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  clearSchemaCache()
  answered = {}
  savedEventsRPC.list.mockReset().mockResolvedValue(LISTED)
  comeIn = ['page_view', 'account_created', 'purchase']
  getFilterSchema
    .mockReset()
    .mockImplementation(async () =>
      create(GetFilterSchemaResponseSchema, { events: comeIn.map(name => ({ name, count: 5n })) }),
    )
  query.mockReset().mockImplementation(async ({ spec }: QueryRequest) => {
    if (spec?.insightType !== InsightType.TRENDS) return create(QueryResponseSchema)
    const kinds = spec.events.map(({ event }) => event?.kind ?? '')
    const hasNone = (kind: string) => kind === TRACKED_KIND && !TRACKED.events.some(({ kind }) => comeIn.includes(kind))
    const series = kinds.flatMap((eventKind, eventIndex) => {
      if (hasNone(eventKind)) return []
      return [{ eventIndex, eventKind, points: [{ time: timestampFromDate(YESTERDAY), value: 3 }], total: 3 }]
    })
    return create(QueryResponseSchema, { eventNames: answered, result: { case: 'trends', value: { series } } })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a chart of a saved event', () => {
  // An answer can be older than a new name.
  it('has the name that the project has for it, or that of the answer until that is known', async () => {
    let land = () => {}
    savedEventsRPC.list.mockReturnValue(new Promise(resolve => (land = () => resolve(LISTED))))
    answered = { [SIGNED_UP_KIND]: 'Registered' }
    await open(trendOf(SIGNED_UP_KIND, 'purchase'))
    await showTable()
    expect(heads().slice(-2)).toEqual(['Registered', 'purchase'])

    await act(async () => land())
    expect(heads().slice(-2)).toEqual(['Signed up', 'purchase'])
  })

  it.each([
    ['includes bots where only they do it', READ_BY_AI_KIND, true],
    ['includes none where people do it', SIGNED_UP_KIND, false],
  ])('%s', async (_, kind, includeBots) => {
    await open(trendOf(kind))
    expect(query.mock.lastCall?.[0].spec).toMatchObject({ events: [{ event: { kind } }], includeBots })
    const chip = screen.getByRole('button', { name: includeBots ? 'Bots shown' : 'Bots hidden' })
    expect(chip.getAttribute('aria-disabled')).toBe(includeBots ? 'true' : null)
  })

  it('has it in the title of its picture', async () => {
    await open(trendOf(SIGNED_UP_KIND, 'purchase'))
    expect(screen.getByRole('status').textContent).toBe('Trends · Signed up, purchase')
  })
})

describe('the events to pick from', () => {
  const eventsOf = (insightType: InsightType): Spec => ({ ...trendOf('page_view', 'purchase'), insightType })
  const openPicker = () => {
    const [, second] = screen.getAllByText('event')
    fireEvent.click(second.nextElementSibling as HTMLElement)
  }

  it('have the saved ones, and the chart asks for the one that is picked', async () => {
    await open(eventsOf(InsightType.TRENDS))
    openPicker()
    fireEvent.click(screen.getByRole('option', { name: 'Signed up' }))
    await runClock(5)
    expect(query.mock.lastCall?.[0].spec.events).toMatchObject([
      { event: { kind: 'page_view' } },
      { event: { kind: SIGNED_UP_KIND } },
    ])
    expect(document.body.textContent).not.toContain('@')
  })

  it.each([
    ['are offered in a funnel', InsightType.FUNNEL, true],
    ['are left out of a retention, which the server refuses with one', InsightType.RETENTION, false],
  ])('%s', async (_, insightType, isOffered) => {
    await open(eventsOf(insightType))
    openPicker()
    expect(screen.getAllByRole('option').length).toBeGreaterThan(2)
    expect(!!screen.queryByRole('option', { name: 'Signed up' })).toBe(isOffered)
  })
})

describe('a funnel with a saved event', () => {
  const funnelOf = (...kinds: string[]): Spec => ({ ...trendOf(...kinds), insightType: InsightType.FUNNEL })
  const breakByPlan = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Breakdown' }))
    await act(async () => fireEvent.click(screen.getByRole('option', { name: /^plan/ })))
    await runClock(5)
  }

  beforeEach(() => {
    downloadBlob.mockReset()
    query.mockImplementation(async (request: QueryRequest) => answerByDay(request))
    // One of the two that it counts.
    sentWith('plan', 'account_created')
  })

  it('has its name over time too, and in the file', async () => {
    await open({
      ...funnelOf('page_view', SIGNED_UP_KIND, 'purchase'),
      includePoints: true,
      breakdowns: [create(BreakdownSchema, { property: '$country' })],
      breakdownStep: 2,
    })
    expect(screen.getByText(sentence(/^Each line counts only those who got to Signed up/))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    const [blob] = downloadBlob.mock.calls[0] as [Blob]
    expect(await blob.text()).toContain('Date,$country,Got to Signed up,Completed,Conversion (%),Final\r\n')
    expect(document.body.textContent).not.toContain('@')
  })

  it('is split by it where one of its events has the property', async () => {
    await open(funnelOf('page_view', SIGNED_UP_KIND, 'purchase'))
    await breakByPlan()
    expect(query.mock.lastCall?.[0].spec).toMatchObject({ breakdowns: [{ property: 'plan' }], breakdownStep: 2 })
    const chip = screen.getByRole('button', { name: /^value from step/ })
    expect(chip.textContent).toBe('value from step2. Signed up')
  })

  it.each([
    [SIGNED_UP_KIND, 'Signed up', 'account_created'],
    // The trend includes the bots for it by itself, so its address has none that somebody would have chosen.
    [READ_BY_AI_KIND, 'Read by an assistant', 'crawler_request'],
  ])('says the name of a last step that has the property, and leads to its trend: %s', async (kind, name, counted) => {
    sentWith('plan', counted)
    await open(funnelOf('page_view', kind))
    await breakByPlan()
    expect(screen.getByText(sentence(new RegExp(`^Only ${name} has plan, and it is the last step`)))).toBeTruthy()
    const link = screen.getByText(sentence(`See ${name} by plan in Trends`)).closest('a')
    const { spec } = opened(link?.getAttribute('href')?.split('?')[1] ?? '')
    const trend = { insightType: InsightType.TRENDS, events: [{ event: { kind } }], includeBots: false }
    expect(spec).toMatchObject(trend)
  })
})

describe('a kind of chart that takes no saved event', () => {
  const pickType = async (from: string, to: string) => {
    fireEvent.click(screen.getByRole('button', { name: `insight ${from}` }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: to })))
    await runClock(5)
  }
  const { TRENDS, FUNNEL, USER_FLOW, RETENTION } = InsightType

  // Whatever the server is asked instead, as sessions are asked for as a trend.
  it.each(
    INSIGHT_TYPE_VALUES.filter(type => ![TRENDS, FUNNEL, USER_FLOW].includes(type)).map(
      type => [InsightType[type], type] as const,
    ),
  )('says where one works and asks for nothing, and the way back loses nothing: %s', async (_, type) => {
    const name = insightTypes().find(({ value }) => value === type)?.label ?? ''
    const kinds = type === RETENTION ? [SIGNED_UP_KIND, 'purchase'] : [SIGNED_UP_KIND]
    await open(trendOf(...kinds))
    const asked = query.mock.calls.length
    await pickType('Trends', name)
    expect(screen.getByText('Saved events work in Trends and Funnel')).toBeTruthy()
    expect(screen.getByText('Pick another event for this chart')).toBeTruthy()
    expect(screen.getByText('Signed up')).toBeTruthy()
    expect(query).toHaveBeenCalledTimes(asked)

    await pickType(name, 'Trends')
    expect(screen.queryByText('Saved events work in Trends and Funnel')).toBeNull()
    expect(query.mock.lastCall?.[0].spec.events).toMatchObject(kinds.map(kind => ({ event: { kind } })))
  })

  // A flow has events of its own.
  it('is asked for without it where that is a user flow, and the way back has it again', async () => {
    await open(trendOf(SIGNED_UP_KIND, 'purchase'))
    await pickType('Trends', 'User flow')
    const flow = query.mock.lastCall?.[0].spec as InsightQuerySpec
    expect(flow.insightType).toBe(InsightType.USER_FLOW)
    expect(eventNames(flow).filter(isSavedKind)).toEqual([])
    expect(screen.queryByText('Saved events work in Trends and Funnel')).toBeNull()

    await pickType('User flow', 'Trends')
    expect(query.mock.lastCall?.[0].spec.events).toMatchObject([
      { event: { kind: SIGNED_UP_KIND } },
      { event: { kind: 'purchase' } },
    ])
  })
})

describe('a saved event that was deleted', () => {
  // The page would say of the second that nothing comes after its last step, and no other split helps.
  it.each<[string, Spec]>([
    ['a trend', trendOf('purchase', OLD_TRIAL_KIND)],
    [
      'a funnel that is split by its last step',
      {
        ...trendOf('page_view', OLD_TRIAL_KIND, 'purchase'),
        insightType: InsightType.FUNNEL,
        breakdowns: [create(BreakdownSchema, { property: 'coupon' })],
        breakdownStep: 3,
      },
    ],
  ])('is named in place of the chart, which asks for nothing: %s', async (_, spec) => {
    sentWith('coupon', 'purchase')
    await open(spec)
    expect(screen.getByText('“Trial started” was deleted')).toBeTruthy()
    expect(screen.getByText('Pick another event for this chart')).toBeTruthy()
    expect(query).not.toHaveBeenCalled()
  })
})

describe('a saved event of which nothing has come in', () => {
  const NOT_YET = sentence("“Tracked an order” hasn't happened yet")
  const FILLS = 'None of its events has come in. This chart fills by itself once one does.'

  it('is told of in place of the chart, until one of its events is in', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Any event' }))
    fireEvent.click(screen.getByRole('option', { name: /Tracked an order/ }))
    await runClock(5)
    expect(screen.getByText(NOT_YET)).toBeTruthy()
    expect(screen.getByText(FILLS)).toBeTruthy()
    expect(screen.queryByText(/Did you mean/)).toBeNull()

    comeIn.push('parcel_opened')
    await runClock(65)
    expect(screen.queryByText(NOT_YET)).toBeNull()
    expect(document.body.textContent).not.toContain('@')
    await showTable()
    expect(heads()).toContain('Tracked an order')
  })

  it('is told of below the others', async () => {
    await open(trendOf('purchase', TRACKED_KIND))
    await showTable()
    expect(heads()).toContain('purchase')
    expect(screen.getByText(NOT_YET)).toBeTruthy()
    expect(screen.queryByText(FILLS)).toBeNull()
  })

  it('is not one of which some has', async () => {
    comeIn = ['page_view', 'purchase']
    await open(trendOf(SIGNED_UP_KIND))
    expect(screen.queryByText(/hasn't happened yet/)).toBeNull()
  })
})
