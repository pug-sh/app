import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { insightsSearchFromSpec } from '@/lib/insights-link'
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

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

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

describe('a kind of chart that takes no saved event', () => {
  const pickType = async (from: string, to: string) => {
    fireEvent.click(screen.getByRole('button', { name: `insight ${from}` }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: to })))
    await runClock(5)
  }
  const typesAsked = () => new Set(query.mock.calls.map(([{ spec }]) => spec.insightType))

  it('says where one works and asks for nothing, and the way back loses nothing', async () => {
    await open(trendOf(SIGNED_UP_KIND, 'purchase'))
    await pickType('Trends', 'Retention')
    expect(screen.getByText('Saved events work in Trends and Funnel')).toBeTruthy()
    expect(screen.getByText('Pick another event for this chart')).toBeTruthy()
    expect(screen.getByText('Signed up')).toBeTruthy()
    expect(typesAsked()).toEqual(new Set([InsightType.TRENDS]))

    await pickType('Retention', 'Trends')
    expect(screen.queryByText('Saved events work in Trends and Funnel')).toBeNull()
    expect(query.mock.lastCall?.[0].spec.events).toMatchObject([
      { event: { kind: SIGNED_UP_KIND } },
      { event: { kind: 'purchase' } },
    ])
  })
})

describe('a saved event that was deleted', () => {
  it('is named in place of the chart, which asks for nothing', async () => {
    await open(trendOf('purchase', OLD_TRIAL_KIND))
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
