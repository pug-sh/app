import { create } from '@bufbuild/protobuf'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { includeBotsAtom } from '@/data/bots.atoms'
import { clickFound } from '@/test/click-found'
import { opened } from '@/test/insights-address'
import { PROFILE_AUTO_PROPERTIES } from './_sort'

const { list, getFilterSchema, trackFeature } = vi.hoisted(() => ({
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  trackFeature: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  const { browserTimezone } = await import('@/lib/timezone')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    // So that the dates here are whole days in the project too.
    activeProjectTimezoneAtom: atom(browserTimezone()),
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

const Profiles = (await import('./index.page')).default

const { SUM, UNIQUE_USERS } = AggregationType
const schema = create(GetFilterSchemaResponseSchema, {
  events: [
    { name: 'purchase', count: 9n },
    { name: 'page_view', count: 2n },
  ],
})

// Whoever did the event has their count, without which the page takes the server for one that can't list by event.
const ada = { profiles: [create(ProfileSchema, { id: 'ada', eventSummary: { count: 2n } })], nextPageToken: '' }

beforeEach(() => {
  list.mockReset().mockImplementation(async function* () {
    yield ada
  })
  getFilterSchema.mockReset().mockResolvedValue(schema)
  trackFeature.mockReset()
})

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const DATES = `tf=${Date.UTC(2026, 2, 4, 9)}&tt=${Date.UTC(2026, 2, 12, 21, 30)}`
const over100 = createFilter('amount', PropertySource.CUSTOM, FilterOperator.GT, '100')
const onPro = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
const notPro = createFilter('plan', PropertySource.PROFILE, FilterOperator.NOT_EQUALS, 'pro')
const gptBot = createFilter('$bot_reason', PropertySource.AUTO, FilterOperator.EQUALS, 'GPTBot')

const open = async (params: string[] = [], bots = false) => {
  window.history.replaceState(null, '', `/profiles?${params.join('&')}`)
  const store = createStore()
  store.set(includeBotsAtom, bots)
  await act(async () => {
    render(
      <Provider store={store}>
        <Profiles />
      </Provider>,
    )
  })
}
const asked = () => list.mock.lastCall?.[0]
const askedDates = () => {
  const { from, to } = asked().eventCondition.timeRange
  return { from: timestampDate(from), to: timestampDate(to) }
}
const link = () => screen.queryByRole<HTMLAnchorElement>('link', { name: 'Open in Insights' })
const chart = () => {
  const { pathname, search } = new URL(link()?.href ?? '')
  expect(pathname).toBe('/p/p1/insights')
  return opened(search.slice(1))
}

it.each(Object.keys(PROFILE_AUTO_PROPERTIES))("charts the visitors with the list's filter on %s", async property => {
  const value = 'São Paulo & "5G+", 50%'
  await open([param('pf', [createFilter(property, PropertySource.AUTO, FilterOperator.EQUALS, value)])])

  const same = { property, source: PropertySource.AUTO, operator: FilterOperator.EQUALS, value }
  expect(asked().filterGroups).toMatchObject([{ filters: [same] }])
  expect(chart().spec).toMatchObject({
    events: [{ event: { kind: 'page_view', filters: [] }, aggregation: UNIQUE_USERS }],
    filterGroups: [{ filters: [same] }],
  })
})

// The Overview, whose visitors it charts, never counts them.
it.each([
  ['no bots', onPro, false],
  ['only bots where a filter fits nobody else', gptBot, true],
])('charts %s, also for a list that shows bots', async (_name, filter, charted) => {
  await open([param('pf', [filter])], true)
  expect(asked().includeBots).toBe(true)
  expect(new URL(link()?.href ?? '').searchParams.has('bots')).toBe(false)
  expect(chart().spec.includeBots).toBe(charted)
})

const purchases = { kind: 'purchase', filters: [over100], aggregation: SUM, aggregationProperty: 'amount' }
it.each([
  { name: 'with bots hidden', shown: false, filters: [over100], bots: false },
  { name: 'with bots shown', shown: true, filters: [over100], bots: true },
  // It lists bots by itself.
  { name: 'by what only bots have', shown: false, filters: [gptBot], bots: true },
])('charts the event that a list is about just as the list asks for it, $name', async ({ shown, filters, bots }) => {
  await open([DATES, param('ef', [{ ...purchases, filters }]), param('pf', [onPro])], shown)

  const { spec, timeRange } = chart()
  const { eventCondition, filterGroups, includeBots } = asked()
  expect(includeBots).toBe(bots)
  expect(spec.includeBots).toBe(bots)
  expect(spec.events).toMatchObject([
    { event: eventCondition.event, aggregation: SUM, aggregationProperty: eventCondition.measure.property },
  ])
  expect(spec.filterGroups).toMatchObject(filterGroups)
  // By day, so from the start of the first one.
  expect(timeRange).toEqual({ ...askedDates(), from: new Date(2026, 2, 4) })
})

describe('the chart of a list about an event', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 12, 23, 50) }))
  afterEach(() => vi.useRealTimers())

  const press = (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
  const pick = async (dates: string) => {
    await press(/^time/)
    await clickFound(screen.findByText(dates))
  }

  // The rows of a day stay up past midnight, and past a refresh that fails.
  it('has the dates that its rows were asked with, when yesterday has become another day', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await open([param('ef', [purchases])])
    await pick('Yesterday')
    const listed = askedDates()
    expect(chart().timeRange).toEqual(listed)

    vi.setSystemTime(new Date(2026, 2, 13, 0, 10))
    list.mockImplementationOnce(async function* () {
      yield await Promise.reject(new Error('offline'))
    })
    await press('Refresh profiles')
    expect(askedDates()).not.toEqual(listed)
    expect(chart().timeRange).toEqual(listed)

    await press('Refresh profiles')
    expect(chart().timeRange).toEqual(askedDates())
    expect(chart().timeRange).not.toEqual(listed)
  })

  it('has the dates just picked, before their rows are there', async () => {
    await open([DATES, param('ef', [purchases])])
    list.mockImplementation(async function* () {
      yield await new Promise(() => {})
    })
    await pick('Last 7 days')
    expect(askedDates().from).toEqual(new Date(2026, 2, 5))
    expect(chart().timeRange).toEqual(askedDates())
  })
})

it.each([
  { name: 'a list', params: [] },
  { name: 'a list about an event', params: [param('ef', [purchases])] },
])('charts $name that takes in people without a profile', async ({ params }) => {
  await open([...params, param('pf', [notPro])])
  const same = { property: 'plan', source: PropertySource.PROFILE, operator: FilterOperator.NOT_EQUALS, value: 'pro' }
  expect(chart().spec.filterGroups).toMatchObject([{ filters: [same] }])
})

it('opens an Any event chart for a list about any event', async () => {
  await open([DATES, param('ef', [{ kind: '', filters: [] }])])
  expect(list).toHaveBeenCalled()
  const { spec, timeRange } = chart()
  expect(spec.events).toMatchObject([
    { event: { kind: '', filters: [] }, aggregation: UNIQUE_USERS, combineKinds: true },
  ])
  expect(timeRange).toEqual({ ...askedDates(), from: new Date(2026, 2, 4) })
})

it("keeps its room until the project's events are known, and stays while a refresh reads them again", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  let answer: (schema: GetFilterSchemaResponse) => void = () => {}
  getFilterSchema.mockReturnValueOnce(new Promise<GetFilterSchemaResponse>(resolve => (answer = resolve)))
  await open()
  expect(link()).toBeNull()
  expect(screen.getByText('Open in Insights').closest('.invisible')).toBeTruthy()

  await act(async () => answer(schema))
  expect(chart().spec.events).toMatchObject([{ event: { kind: 'page_view' } }])

  let fail: (error: Error) => void = () => {}
  getFilterSchema.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Refresh profiles' })))
  expect(getFilterSchema).toHaveBeenCalledTimes(2)
  expect(link()).toBeTruthy()
  await act(async () => fail(new Error('offline')))
  expect(link()).toBeTruthy()
})

it("isn't pushed onto a line of its own by the time of the answer, which has its room from the start", async () => {
  let answer = () => {}
  list.mockImplementation(async function* () {
    await new Promise<void>(resolve => (answer = resolve))
    yield ada
  })
  await open()
  const updated = () => screen.getByText('Updated just now')
  expect(updated().closest('.invisible')).toBeTruthy()

  await act(async () => answer())
  expect(updated().closest('.invisible')).toBeNull()
})

it("gives its room up where the project's events can't be read", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getFilterSchema.mockRejectedValue(new Error('offline'))
  await open()
  expect(screen.queryByText('Open in Insights')).toBeNull()
})

it('counts its use, and says nothing of who is listed', async () => {
  await open([param('pf', [onPro])])
  fireEvent.click(link() as HTMLAnchorElement)
  expect(trackFeature.mock.calls).toEqual([
    [{ featureId: 'profiles.open_insights', featureName: 'Open profiles in Insights' }],
  ])
  expect(window.history.state).toEqual({ openedChart: expect.any(Number) })
})
