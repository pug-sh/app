import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  ActivityEventSchema,
  type GetEventExplorerResponse,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { includeBotsAtom } from '@/data/bots.atoms'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { opened } from '@/test/insights-address'
import { filterSchemaAtom, filterSchemaProjectIdAtom } from './filter-schema.atoms'

const { getEventExplorer, getFilterSchema, trackFeature } = vi.hoisted(() => ({
  getEventExplorer: vi.fn(),
  getFilterSchema: vi.fn(),
  trackFeature: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getEventExplorer }),
    insightsRPCAtom: atom({ getFilterSchema }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature,
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const EventExplorer = (await import('./index.page')).default

const schema = create(GetFilterSchemaResponseSchema, {
  events: [
    { name: 'purchase', count: 3n },
    { name: 'page_view', count: 2n },
  ],
})
const listing = (...kinds: string[]) =>
  create(GetEventExplorerResponseSchema, {
    events: kinds.map((kind, i) => create(ActivityEventSchema, { eventId: `e${i}`, kind, distinctId: 'ada' })),
  })

beforeEach(() => {
  getEventExplorer.mockReset().mockResolvedValue(listing('page_view'))
  getFilterSchema.mockReset().mockResolvedValue(schema)
  trackFeature.mockReset()
  const store = getDefaultStore()
  store.set(includeBotsAtom, false)
  store.set(filterSchemaAtom, null)
  store.set(filterSchemaProjectIdAtom, null)
})

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const DATES = `tf=${Date.UTC(2026, 2, 4, 9)}&tt=${Date.UTC(2026, 2, 12, 21, 30)}`
const over100 = createFilter('amount', PropertySource.CUSTOM, FilterOperator.GT, '100')
const inIndia = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')
const gptBot = createFilter('$bot_reason', PropertySource.AUTO, FilterOperator.EQUALS, 'GPTBot')

const open = async (...params: string[]) => {
  window.history.replaceState(null, '', `/events?${params.join('&')}`)
  await act(async () => {
    render(<EventExplorer />)
  })
}
const link = (name = 'Open in Insights') => screen.queryByRole<HTMLAnchorElement>('link', { name })
const chart = (name?: string) => {
  const { pathname, search } = new URL(link(name)?.href ?? '')
  expect(pathname).toBe('/p/p1/insights')
  return opened(search.slice(1))
}

const purchases = param('ef', [
  { kind: 'purchase', filters: [over100] },
  { kind: 'refund', filters: [] },
])
const lastAsked = () => getEventExplorer.mock.calls.at(-1)?.[0]

it.each([
  { name: 'with bots hidden', shown: false },
  { name: 'with bots shown', shown: true },
])('asks for just what the list asked for, $name', async ({ shown }) => {
  getDefaultStore().set(includeBotsAtom, shown)
  await open(DATES, purchases, param('pf', [inIndia]))

  const { spec, timeRange } = chart()
  const asked = lastAsked()
  expect(asked.includeBots).toBe(shown)
  expect(spec.events.map(({ event }) => event)).toMatchObject(asked.events)
  expect(spec.filterGroups.flatMap(({ filters }) => filters)).toMatchObject(asked.propertyFilters)
  expect(spec.includeBots).toBe(asked.includeBots)
  expect(timeRange?.from.getTime()).toBe(timestampMs(asked.timeRange.from))
  expect(timeRange?.to.getTime()).toBe(timestampMs(asked.timeRange.to))
})

const byBotReason = param('es', { property: '$bot_reason', dir: 'asc' })
it.each([
  { name: 'a filter, for which Insights shows them by itself', needs: param('pf', [gptBot]), there: true },
  { name: 'a sort, which stays behind', needs: byBotReason, there: false },
])("doesn't choose bots for anyone: they only show for $name", async ({ needs, there }) => {
  await open(DATES, purchases, needs)
  expect(lastAsked().includeBots).toBe(true)

  expect(new URL(link()?.href ?? '').searchParams.has('bots')).toBe(false)
  expect(chart().spec.includeBots).toBe(there)
})

it('charts page views where no event is chosen', async () => {
  await open(param('pf', [inIndia]))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'page_view' } }])
})

it('charts what is listed where a filter leaves no page views', async () => {
  getEventExplorer.mockResolvedValue(listing('purchase'))
  await open(param('pf', [over100]))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'purchase' } }])
})

const keepsItsRoom = () => {
  expect(link()).toBeNull()
  expect(screen.getByText('Open in Insights').closest('.invisible')).toBeTruthy()
}

it("doesn't go by rows left from other filters, which stay up until the answer", async () => {
  getEventExplorer.mockResolvedValue(listing('purchase'))
  await open(param('pf', [over100]))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'purchase' } }])

  let answer: (list: GetEventExplorerResponse) => void = () => {}
  getEventExplorer.mockReturnValue(new Promise<GetEventExplorerResponse>(resolve => (answer = resolve)))
  await act(async () => fireEvent.click(screen.getByText('Bots hidden')))
  expect(screen.getByText('purchase')).toBeTruthy()
  keepsItsRoom()

  await act(async () => answer(listing('refund')))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'refund' } }])
})

// The page asks for a project's events once it is drawn, so it is drawn once with those of the project before.
it("never leads to another project's event", async () => {
  const store = getDefaultStore()
  store.set(filterSchemaAtom, create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup', count: 9n }] }))
  store.set(filterSchemaProjectIdAtom, 'p0')
  const drawnFirst = vi.fn(keepsItsRoom)
  const Opening = () => {
    useLayoutEffect(() => drawnFirst(), [])
    return <EventExplorer />
  }
  window.history.replaceState(null, '', '/events')
  await act(async () => {
    render(<Opening />)
  })

  expect(drawnFirst).toHaveBeenCalledOnce()
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'page_view' } }])
})

const onlyAda = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(await screen.findByText('User ID'))
  const input = screen.getByPlaceholderText('Type a value...')
  fireEvent.change(input, { target: { value: 'ada' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(getEventExplorer.mock.calls.at(-1)?.[0].distinctId).toBe('ada'))
}

it("isn't there for one person's events", async () => {
  await open()
  await onlyAda()
  expect(screen.queryByText('Open in Insights')).toBeNull()
})

it("isn't there for all time", async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: /Last 30 days/ }))
  fireEvent.click(await screen.findByText('All time'))

  await waitFor(() => expect(getEventExplorer.mock.calls.at(-1)?.[0].timeRange).toBeUndefined())
  expect(screen.queryByText('Open in Insights')).toBeNull()
})

it("keeps its room until the project's events are known", async () => {
  let answer: (schema: GetFilterSchemaResponse) => void = () => {}
  getFilterSchema.mockReturnValue(new Promise<GetFilterSchemaResponse>(resolve => (answer = resolve)))
  await open()
  keepsItsRoom()

  await act(async () => answer(schema))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'page_view' } }])
  expect(screen.getByText('Open in Insights').closest('.invisible')).toBeNull()
})

it('is there at once where they are known from an earlier page, while they are read again', async () => {
  const store = getDefaultStore()
  store.set(filterSchemaAtom, schema)
  store.set(filterSchemaProjectIdAtom, 'p1')
  getFilterSchema.mockReturnValue(new Promise(() => {}))
  await open()
  expect(getFilterSchema).toHaveBeenCalledOnce()
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'page_view' } }])
})

it("isn't pushed onto a line of its own by the number of events, which has its room from the start", async () => {
  let answer: (list: GetEventExplorerResponse) => void = () => {}
  getEventExplorer.mockReturnValue(new Promise<GetEventExplorerResponse>(resolve => (answer = resolve)))
  await open()
  const count = () => screen.getByText(/^\d+ events?$/)
  expect(count().closest('.invisible')).toBeTruthy()

  await act(async () => answer(listing('page_view', 'purchase')))
  expect(count().textContent).toBe('2 events')
  expect(count().closest('.invisible')).toBeNull()
})

describe("where the project's events can't be read", () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getFilterSchema.mockRejectedValue(new Error('offline'))
  })

  it('charts what is listed', async () => {
    getEventExplorer.mockResolvedValue(listing('purchase'))
    await open()
    expect(chart().spec.events).toMatchObject([{ event: { kind: 'purchase' } }])
  })

  it('keeps its room until the list is there', async () => {
    let answer: (list: GetEventExplorerResponse) => void = () => {}
    getEventExplorer.mockReturnValue(new Promise<GetEventExplorerResponse>(resolve => (answer = resolve)))
    await open()
    keepsItsRoom()

    await act(async () => answer(listing('purchase')))
    expect(chart().spec.events).toMatchObject([{ event: { kind: 'purchase' } }])
  })

  it('gives its room up where nothing is', async () => {
    getEventExplorer.mockResolvedValue(listing())
    await open()
    expect(screen.queryByText('Open in Insights')).toBeNull()
  })
})

it('counts its use, and says nothing of what is listed', async () => {
  await open(purchases)
  fireEvent.click(link() as HTMLAnchorElement)
  expect(trackFeature.mock.calls).toEqual([
    [{ featureId: 'events.open_insights', featureName: 'Open events in Insights' }],
  ])
  // Part of the entry, so that Insights starts anew from its address.
  expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
})

describe('an opened row', () => {
  const bought = create(ActivityEventSchema, {
    eventId: 'e1',
    kind: 'purchase',
    distinctId: 'ada',
    occurTime: timestampFromDate(new Date(Date.UTC(2026, 2, 8, 10))),
    // A row opens for what it doesn't show.
    autoProperties: { $browser: 'Firefox' },
  })
  const openRow = async () => fireEvent.click(await screen.findByText('Firefox'))

  beforeEach(() => {
    getEventExplorer.mockResolvedValue(create(GetEventExplorerResponseSchema, { events: [bought] }))
  })

  it.each([false, true])("charts its event for everybody, over the page's dates and with its bots: %s", async bots => {
    getDefaultStore().set(includeBotsAtom, bots)
    await open(DATES, purchases, param('pf', [inIndia]))
    await openRow()

    const { spec, timeRange } = chart('Chart it')
    expect(spec.events).toMatchObject([{ event: { kind: 'purchase', filters: [] } }])
    expect(spec.filterGroups).toEqual([])
    expect(spec.includeBots).toBe(bots)
    expect(timeRange).toEqual(chart().timeRange)
  })

  it.each([
    ["for a bot's event, which would be missing without them", true],
    ["not for a person's, listed next to them", false],
  ])('has the bots that only the sort shows %s', async (_name, isBot) => {
    const event = { ...bought, autoProperties: { ...bought.autoProperties, $bot: isBot } }
    getEventExplorer.mockResolvedValue(create(GetEventExplorerResponseSchema, { events: [event] }))
    await open(DATES, byBotReason)
    await openRow()

    expect(lastAsked().includeBots).toBe(true)
    expect(chart('Chart it').spec.includeBots).toBe(isBot)
    fireEvent.click(link('Who did this') as HTMLAnchorElement)
    expect(getDefaultStore().get(includeBotsAtom)).toBe(isBot)
  })

  it.each([false, true])('leads to everybody whom its chart counts, with bots as listed: %s', async bots => {
    getDefaultStore().set(includeBotsAtom, bots)
    await open(DATES, purchases, param('pf', [inIndia]))
    await openRow()

    const { pathname, search } = new URL(link('Who did this')?.href ?? '')
    expect(pathname).toBe('/p/p1/profiles')
    const people = readFilterQueryParams(search)
    expect(people.eventFilters).toMatchObject([{ kind: 'purchase', filters: [] }])
    expect(people.propFilters).toEqual([])
    // From the start of the chart's first day.
    expect(people.timeRange).toEqual({ ...chart('Chart it').timeRange, from: new Date(Date.UTC(2026, 2, 4)) })
    expect(readIncludeBotsParam(search)).toBe(bots)
  })

  // The rows of a day stay up past midnight, and past a refresh that fails.
  it("leads to the day that is listed when yesterday has become another one, as the page's link does", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 9, 23, 50) })
    onTestFinished(() => void vi.useRealTimers())
    const press = (element: HTMLElement) => act(async () => void fireEvent.click(element))
    await open()
    await press(screen.getByRole('button', { name: /^time/ }))
    await press(await screen.findByText('Yesterday'))
    const { timeRange } = lastAsked()
    const listed = { from: timestampDate(timeRange.from), to: timestampDate(timeRange.to) }

    vi.setSystemTime(new Date(2026, 2, 10, 0, 10))
    getEventExplorer.mockRejectedValueOnce(new Error('offline'))
    await press(screen.getByRole('button', { name: 'Refresh events' }))
    await openRow()
    expect(chart().timeRange).toEqual(listed)
    expect(chart('Chart it').timeRange).toEqual(listed)
    expect(readFilterQueryParams(new URL(link('Who did this')?.href ?? '').search).timeRange?.to).toEqual(listed.to)
  })

  it("charts one person's event for everybody too", async () => {
    await open()
    await onlyAda()
    await openRow()
    expect(chart('Chart it').spec.events).toMatchObject([{ event: { kind: 'purchase', filters: [] } }])
  })

  it.each([
    ['Chart it', { featureId: 'events.chart_event', featureName: 'Chart an event' }],
    ['Who did this', { featureId: 'events.who_did', featureName: 'See who did an event' }],
  ])('counts the use of %s, and stays open', async (name, feature) => {
    await open()
    await openRow()
    fireEvent.click(link(name) as HTMLAnchorElement)

    expect(trackFeature.mock.calls).toEqual([[feature]])
    expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
    expect(link(name)).toBeTruthy()
  })
})
