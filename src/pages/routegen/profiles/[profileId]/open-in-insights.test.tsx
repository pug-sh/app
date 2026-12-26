import { create, type JsonObject } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { type ComponentType, Suspense } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  type GetFilterSchemaResponse,
  GetFilterSchemaResponseSchema,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type ActivityEvent,
  ActivityEventSchema,
  GetActivityFeedResponseSchema,
  GetProfileStatsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { GetResponseSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { includeBotsAtom } from '@/data/bots.atoms'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { opened } from '@/test/insights-address'

const { get, getActivityFeed, getFilterSchema, getProfileStats, trackFeature } = vi.hoisted(() => ({
  get: vi.fn(),
  getActivityFeed: vi.fn(),
  getFilterSchema: vi.fn(),
  getProfileStats: vi.fn(),
  trackFeature: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getActivityFeed, getProfileStats }),
    insightsRPCAtom: atom({ getFilterSchema }),
    profilesRPCAtom: atom({ get }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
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

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: 'user-1', sessionId: 's-1' }) }))

const Overview = (await import('./index.page')).default
const Events = (await import('./events/index.page')).default
const Session = (await import('./sessions/[sessionId]/index.page')).default
const Properties = (await import('./properties/index.page')).default

const NOW = new Date(2026, 4, 20, 15, 30)
const YESTERDAY = new Date(2026, 4, 19, 10)
const LAST_30_DAYS = { from: new Date(2026, 3, 20), to: NOW }

const purchase = (at: Date, autoProperties: JsonObject = { $browser: 'Firefox' }) =>
  create(ActivityEventSchema, {
    eventId: 'e1',
    kind: 'purchase',
    distinctId: 'user-1',
    occurTime: timestampFromDate(at),
    autoProperties,
  })
const feed = (event: ActivityEvent) => create(GetActivityFeedResponseSchema, { events: [event] })
const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 5n }] })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  const properties = { plan: 'pro', seats: 3, email: 'ana@example.com', contact: '+1 555 010 0199' }
  get.mockReset().mockResolvedValue(create(GetResponseSchema, { profile: { id: 'user-1', properties } }))
  getActivityFeed.mockReset().mockResolvedValue(feed(purchase(YESTERDAY)))
  getProfileStats.mockReset().mockResolvedValue(create(GetProfileStatsResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(schema)
  trackFeature.mockReset()
})

afterEach(() => vi.useRealTimers())

const open = async (Page: ComponentType) => {
  window.history.replaceState(null, '', '/p/p1/profiles/user-1')
  const store = createStore()
  await act(async () => {
    render(
      <Provider store={store}>
        <Suspense fallback={null}>
          <TooltipProvider>
            <Page />
          </TooltipProvider>
        </Suspense>
      </Provider>,
    )
  })
  return store
}
// A session names its events above its rows as well.
const openRow = async () => fireEvent.click((await screen.findAllByText('purchase')).at(-1) as HTMLElement)
const press = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)))
const linksOf = () => screen.getAllByRole<HTMLAnchorElement>('link', { name: /^(Chart it|Who did this)$/ })
const chartOf = ({ href }: HTMLAnchorElement) => {
  const { pathname, search } = new URL(href)
  expect(pathname).toBe('/p/p1/insights')
  return opened(search.slice(1))
}
const peopleOf = ({ href }: HTMLAnchorElement) => {
  const { pathname, search } = new URL(href)
  expect(pathname).toBe('/p/p1/profiles')
  return { ...readFilterQueryParams(search), includeBots: readIncludeBotsParam(search) }
}

const PAGES = [
  { name: 'the overview', page: Overview, place: 'profile' },
  { name: 'the Events tab', page: Events, place: 'profile' },
  { name: 'a session', page: Session, place: 'session' },
]

it.each(PAGES)('an opened event leads to its chart and to who did it, on $name', async ({ page, place }) => {
  await open(page)
  await openRow()
  const [chart, people] = linksOf()

  const { spec, timeRange } = chartOf(chart)
  expect(spec.events).toMatchObject([{ event: { kind: 'purchase', filters: [] }, aggregation: AggregationType.TOTAL }])
  expect(spec.filterGroups).toEqual([])
  expect(spec.includeBots).toBe(false)
  expect(timeRange).toEqual(LAST_30_DAYS)

  const { eventFilters, propFilters, ...list } = peopleOf(people)
  expect(eventFilters).toMatchObject([{ kind: 'purchase', filters: [] }])
  expect(propFilters).toEqual([])
  expect(list).toMatchObject({ timeRange, includeBots: false })

  fireEvent.click(chart)
  fireEvent.click(people)
  expect(trackFeature.mock.calls).toEqual([
    [{ featureId: `${place}.chart_event`, featureName: 'Chart an event' }],
    [{ featureId: `${place}.who_did`, featureName: 'See who did an event' }],
  ])
})

// Without bots it wouldn't be in its own chart, and no switch here says whether to count them.
it.each(PAGES)('an opened event of a bot has neither link on $name', async ({ page }) => {
  getActivityFeed.mockResolvedValue(feed(purchase(YESTERDAY, { $bot: 'true' })))
  await open(page)
  await openRow()
  expect(screen.getByRole('button', { name: 'Copy raw JSON' })).toBeTruthy()
  expect(screen.queryByText('Chart it')).toBeNull()
  expect(screen.queryByText('Who did this')).toBeNull()
})

// A person's pages have no switch, while Events, Live and Profiles share one.
it.each(PAGES)('who did an event leaves the bots switch as it was chosen on a list, on $name', async ({ page }) => {
  const store = await open(page)
  await act(async () => store.set(includeBotsAtom, true))
  await openRow()
  fireEvent.click(linksOf()[1])
  expect(trackFeature).toHaveBeenCalledOnce()
  expect(store.get(includeBotsAtom)).toBe(true)
})

it('has the dates chosen on the Events tab, before their events are in', async () => {
  getActivityFeed.mockResolvedValueOnce(feed(purchase(YESTERDAY))).mockReturnValue(new Promise(() => {}))
  await open(Events)
  await openRow()
  expect(chartOf(linksOf()[0]).timeRange).toEqual(LAST_30_DAYS)

  await press('All time')
  await press('Last 7 days')
  const { from, to } = TIME_RANGE_PRESETS.find(({ label }) => label === 'Last 7 days')!.resolve(NOW)
  const [chart, people] = linksOf()
  expect(chartOf(chart).timeRange).toEqual({ from, to })
  expect(peopleOf(people).timeRange).toEqual({ from, to })
})

// The rows of a day stay up past midnight.
it('has the day that the Events tab lists, when yesterday has become another one', async () => {
  await open(Events)
  await press('All time')
  // A day of the list is headed so too.
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Yesterday/ })))
  vi.setSystemTime(new Date(2026, 4, 21, 0, 10))
  await openRow()

  const listed = { from: new Date(2026, 4, 19), to: new Date(2026, 4, 19, 23, 59, 59, 999) }
  const [chart, people] = linksOf()
  expect(chartOf(chart).timeRange).toEqual(listed)
  expect(peopleOf(people).timeRange).toEqual(listed)
})

const row = (key: string) => within(screen.getByText(key).closest('tr') as HTMLElement)

it('a property leads to the visitors with the same value, but not one that names the person', async () => {
  await open(Properties)
  const link = row('plan').getByRole<HTMLAnchorElement>('link', { name: 'Chart it' })
  const { spec, timeRange } = chartOf(link)
  expect(spec).toMatchObject({
    events: [{ event: { kind: 'page_view', filters: [] }, aggregation: AggregationType.UNIQUE_USERS }],
    filterGroups: [
      {
        filters: [{ property: 'plan', source: PropertySource.PROFILE, operator: FilterOperator.EQUALS, value: 'pro' }],
      },
    ],
  })
  expect(timeRange).toEqual(LAST_30_DAYS)
  expect(row('seats').getByRole('link', { name: 'Chart it' })).toBeTruthy()
  expect(row('email').queryByText('Chart it')).toBeNull()
  expect(row('contact').queryByText('Chart it')).toBeNull()

  fireEvent.click(link)
  expect(trackFeature.mock.calls).toEqual([
    [{ featureId: 'profile.chart_property', featureName: "Chart a person's property" }],
  ])
})

it("keeps a property's link its room until the project's events are known", async () => {
  let answer: (schema: GetFilterSchemaResponse) => void = () => {}
  getFilterSchema.mockReturnValue(new Promise<GetFilterSchemaResponse>(resolve => (answer = resolve)))
  await open(Properties)
  expect(screen.queryByRole('link', { name: 'Chart it' })).toBeNull()
  expect(row('plan').getByText('Chart it').closest('.invisible')).toBeTruthy()

  await act(async () => answer(schema))
  expect(row('plan').getByRole('link', { name: 'Chart it' })).toBeTruthy()
})

it("gives that room to the value where the project's events can't be read", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  getFilterSchema.mockRejectedValue(new Error('offline'))
  await open(Properties)
  expect(row('plan').getByText('pro')).toBeTruthy()
  expect(screen.queryByText('Chart it')).toBeNull()
})
