import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { GetFilterSchemaResponseSchema, PropertyValueType } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  GetActivityFeedResponseSchema,
  GetProfileSessionsResponseSchema,
  GetProfileStatsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { ProfileEventSummarySchema, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const rpc = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getActivityFeed: vi.fn(),
  getProfileSessions: vi.fn(),
  getProfileStats: vi.fn(),
  getFilterSchema: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom(rpc), activityRPCAtom: atom(rpc), insightsRPCAtom: atom(rpc) }
})

const AppRouter = (await import('@/pages/router')).default
const { activeOrgAtom, activeProjectAtom, commitProjectsAtom } = await import('@/data/workspace.atoms')
await Promise.all([
  import('./index.page'),
  import('./_avatar'),
  import('./[profileId]/index.page'),
  import('./[profileId]/events/index.page'),
  import('./[profileId]/sessions/index.page'),
  import('./[profileId]/properties/index.page'),
])

const now = Date.now()
const ago = (minutes: number) => timestampFromDate(new Date(now - minutes * 60_000))
const activity = { firstSeen: ago(90_000), lastSeen: ago(2), pageviews: 4n, totalEvents: 9n, sessions: 2n }
const ada = create(ProfileSchema, {
  id: 'd5kq0prof',
  externalId: 'user_42',
  properties: { name: 'Ada', plan: 'pro', $locale: 'en' },
  createTime: ago(90_000),
  activity: { ...activity, browser: 'Chrome', os: 'macOS', city: 'Pune', country: 'IN' },
})
const bot = create(ProfileSchema, { id: 'bot-1', properties: { name: 'Crawly' }, activity: { ...activity, bot: true } })
const auto = { $browser: 'Chrome', $os: 'macOS', $city: 'Pune', $country: 'IN', $referrer: 'https://google.com/' }
const event = (eventId: string, minutes: number) => ({
  eventId,
  kind: 'page_view',
  distinctId: 'user_42',
  sessionId: 'c0ffee00aa',
  occurTime: ago(minutes),
  autoProperties: auto,
})

const visit = async (path = '') => {
  const project = create(ProjectSchema, { id: 'p1', displayName: 'Test', orgId: 'o1' })
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1' }))
  store.set(commitProjectsAtom, { orgId: 'o1', projects: [project] })
  store.set(activeProjectAtom, project)
  const { hook } = memoryLocation({ path: `/p/p1/profiles${path}` })
  await act(async () => {
    render(
      <Provider store={store}>
        <TooltipProvider>
          <Router hook={hook}>
            <AppRouter />
          </Router>
        </TooltipProvider>
      </Provider>,
    )
  })
  await act(() => vi.dynamicImportSettled())
}

beforeEach(() => {
  speakTestLanguage()
  window.history.replaceState(null, '', '/profiles')
  rpc.list.mockReset().mockImplementation(async function* () {
    yield { profiles: [ada, bot], nextPageToken: 'more' }
  })
  rpc.get.mockReset().mockResolvedValue({ profile: ada })
  rpc.getActivityFeed.mockReset().mockResolvedValue(
    create(GetActivityFeedResponseSchema, {
      events: [event('e1', 1), event('e2', 60 * 24 * 9)],
      nextPageToken: 'more',
    }),
  )
  rpc.getProfileSessions.mockReset().mockResolvedValue(
    create(GetProfileSessionsResponseSchema, {
      sessions: [{ sessionId: 'c0ffee00aa', startedAt: ago(70), endedAt: ago(2), eventCount: 9n, browser: 'Chrome' }],
      nextPageToken: 'more',
    }),
  )
  rpc.getProfileStats.mockReset().mockResolvedValue(
    create(GetProfileStatsResponseSchema, {
      heatmap: [{ date: new Date(now).toISOString().slice(0, 10), count: 3n }],
      stats: { totalEvents: 9n, firstSeen: ago(90_000) },
    }),
  )
  rpc.getFilterSchema.mockReset().mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      events: [{ name: 'page_view', count: 9n }],
      autoPropertyKeys: [{ name: '$country', count: 3n, valueType: PropertyValueType.STRING }],
      profilePropertyKeys: [{ name: 'plan', valueType: PropertyValueType.STRING }],
    }),
  )
})

const press = (text: string) => fireEvent.click(screen.getByText(wide(text)))

it('marks the list’s own text', async () => {
  await visit()
  await screen.findByText('Ada')
  // A city, and the name in "Crawly, automated traffic".
  const values = ['Pune', 'Crawly,']
  expect(unmarkedTexts()).toEqual(values)

  press('Filter')
  expect(unmarkedTexts()).toEqual(values)
  fireEvent.click(await screen.findByText('plan'))
  expect(unmarkedTexts()).toEqual(values)
  press('in')
  expect(unmarkedTexts()).toEqual(values)
})

it.each([
  ['a count', { kind: 'purchase' }],
  ['any event', { kind: '' }],
  ['a sum', { kind: 'purchase', aggregation: 4, aggregationProperty: 'amount' }],
  ['an average', { kind: 'purchase', aggregation: 5, aggregationProperty: 'amount' }],
  ['a minimum', { kind: 'purchase', aggregation: 6, aggregationProperty: 'amount' }],
  ['a maximum', { kind: 'purchase', aggregation: 7, aggregationProperty: 'amount' }],
])('marks a list by event’s own text: %s', async (_, event) => {
  const eventSummary = create(ProfileEventSummarySchema, { count: 3n, value: 12 })
  rpc.list.mockImplementation(async function* () {
    yield { profiles: [{ ...ada, eventSummary }], nextPageToken: 'more' }
  })
  const params = { ef: JSON.stringify([{ filters: [], ...event }]), sort: '{"column":"event","dir":"asc"}' }
  window.history.replaceState(null, '', `/profiles?${new URLSearchParams(params)}`)
  await visit()
  await screen.findByText('Ada')
  expect(screen.getByText(wide('time'))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['Pune'])
})

// Each with a text only its own tab draws, since the header and the tabs are there without it.
it.each([
  ['a person’s overview', '/user_42', 'Recent activity'],
  ['a person’s events', '/user_42/events', 'Load more events'],
  ['a person’s sessions', '/user_42/sessions', 'Load more sessions'],
  ['a person’s properties', '/user_42/properties', 'System traits'],
  ['a cookieless visitor', '/cookieless-Xk2v9QmT4rLw8bZp/events', 'Load more events'],
])('marks its own text: %s', async (_, path, own) => {
  await visit(path)
  expect(screen.getByText(wide(own))).toBeTruthy()
  expect(unmarkedTexts()).toEqual(['Pune'])
})

it('marks its own text: a crawler', async () => {
  const autoProperties = { $bot_reason: 'GPTBot', $crawler_company: 'OpenAI' }
  rpc.getActivityFeed.mockResolvedValue(
    create(GetActivityFeedResponseSchema, { events: [{ ...event('e1', 1), autoProperties }], nextPageToken: 'more' }),
  )
  await visit('/crawler-gptbot/events')
  expect(screen.getByText(wide('Load more events'))).toBeTruthy()
  expect(screen.getByText('OpenAI')).toBeTruthy()
  // The name in "GPTBot, automated traffic".
  expect(unmarkedTexts()).toEqual(['GPTBot,'])
})
