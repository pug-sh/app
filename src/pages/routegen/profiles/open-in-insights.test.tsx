import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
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

const Profiles = (await import('./index.page')).default

const schema = create(GetFilterSchemaResponseSchema, {
  events: [
    { name: 'purchase', count: 9n },
    { name: 'page_view', count: 2n },
  ],
})

const ada = { profiles: [create(ProfileSchema, { id: 'ada' })], nextPageToken: '' }

beforeEach(() => {
  list.mockReset().mockImplementation(async function* () {
    yield ada
  })
  getFilterSchema.mockReset().mockResolvedValue(schema)
  trackFeature.mockReset()
})

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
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
    events: [{ event: { kind: 'page_view', filters: [] }, aggregation: AggregationType.UNIQUE_USERS }],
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

it('charts a list that takes in people without a profile', async () => {
  await open([param('pf', [notPro])])
  const same = { property: 'plan', source: PropertySource.PROFILE, operator: FilterOperator.NOT_EQUALS, value: 'pro' }
  expect(chart().spec.filterGroups).toMatchObject([{ filters: [same] }])
})

// The chart would count every visitor, and not those who did the event.
it("isn't there for a list about an event", async () => {
  const buyer = create(ProfileSchema, { id: 'ada', eventSummary: { count: 2n } })
  list.mockImplementation(async function* () {
    yield { profiles: [buyer], nextPageToken: '' }
  })
  await open([param('ef', [{ kind: 'purchase', filters: [] }])])
  expect(asked().eventCondition.event.kind).toBe('purchase')
  expect(screen.queryByText('Open in Insights')).toBeNull()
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
