import { create } from '@bufbuild/protobuf'
import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { act, render } from '@testing-library/react'
import type { ComponentType } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  GetRecordingStatusResponseSchema,
  ListRecordingsResponseSchema,
} from '@/api/genproto/dashboard/recordings/v1/recordings_pb'
import {
  GetActivityFeedResponseSchema,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { InsightType, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { TooltipProvider } from '@/components/ui/tooltip'
import { layOut } from '@/test/lay-out'
import { TrafficFilterBar } from './routegen/overview/traffic-filter-bar'

const occurTime = timestampFromMs(Date.UTC(2026, 8, 1, 10))
const events = [{ eventId: 'e1', kind: 'page_view', distinctId: 'ana', sessionId: 's1', occurTime }]

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const open = () => new Promise(() => {})
  return {
    insightsRPCAtom: atom({
      query: async () => create(QueryResponseSchema, { result: { case: 'trends', value: { series: [] } } }),
      getFilterSchema: async () => create(GetFilterSchemaResponseSchema, {}),
    }),
    activityRPCAtom: atom({
      getEventExplorer: async () => create(GetEventExplorerResponseSchema, { events }),
      getActivityFeed: async () => create(GetActivityFeedResponseSchema, { events }),
    }),
    profilesRPCAtom: atom({
      list: async function* () {
        yield { profiles: [{ id: 'p1', externalId: 'ana', properties: {} }], nextPageToken: '' }
      },
      get: open,
      getByExternalId: open,
    }),
    recordingsRPCAtom: atom({
      getRecordingStatus: async () => create(GetRecordingStatusResponseSchema, { available: true }),
      listRecordings: async () =>
        create(ListRecordingsResponseSchema, {
          recordings: [{ sessionId: 's1', distinctId: 'ana', startTime: occurTime, endTime: occurTime }],
        }),
    }),
    annotationsRPCAtom: atom({ list: open }),
    goalsRPCAtom: atom({ list: open }),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/data/workspace.atoms')>()),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: 'ana', sessionId: 's1' }) }))

const Insights = (await import('./routegen/insights/index.page')).default
const Events = (await import('./routegen/events/index.page')).default
const Profiles = (await import('./routegen/profiles/index.page')).default
const Replays = (await import('./routegen/replays/index.page')).default
const PersonsEvents = (await import('./routegen/profiles/[profileId]/events/index.page')).default
const Session = (await import('./routegen/profiles/[profileId]/sessions/[sessionId]/index.page')).default
const OverviewFilters = () => (
  <TrafficFilterBar
    filters={[createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')]}
    onRemove={() => {}}
    onClear={() => {}}
  />
)

const SCREEN = 800
const HALF = SCREEN / 2
const open = async (Page: ComponentType, height: number, search = '') => {
  layOut(height, SCREEN)
  window.history.replaceState(null, '', `/${search}`)
  await act(async () => void render(<Page />, { wrapper: TooltipProvider }))
}
const bar = () => {
  const bars = document.querySelectorAll('.-mx-page-gutter.border-b')
  expect(bars).toHaveLength(1)
  return [...bars[0].classList]
}

beforeEach(() => window.localStorage.clear())

describe.each([
  ['Insights', Insights],
  ['the filters on the Overview', OverviewFilters],
  ['Events', Events],
  ['Profiles', Profiles],
  ["a person's events", PersonsEvents],
  ["a session's timeline", Session],
  ['Replays', Replays],
])('the bar of %s', (_, Page) => {
  it('stays at the top while it leaves half of the screen to the page', async () => {
    await open(Page, HALF)
    expect(bar()).toContain('sticky')
  })

  // Five events on Insights covered the chart they had drawn.
  it('scrolls away with the page where it is taller', async () => {
    await open(Page, HALF + 1)
    expect(bar()).not.toContain('sticky')
  })
})

describe.each([
  ["the head of the events' table", Events, 'thead'],
  ["the head of the people's table", Profiles, 'thead'],
  ["a day's title on Replays", Replays, 'section > .bg-background'],
])('%s', (_, Page, selector) => {
  const head = () => document.querySelector<HTMLElement>(selector)!

  it('stays right under the bar', async () => {
    await open(Page, HALF)
    expect(head().style.top).toBe(`${HALF}px`)
    expect(head().classList).toContain('z-9')
  })

  // Under the panel's own fade (App), which is on layer 10, it would be washed out.
  it('stays at the top once the bar scrolls away, over the fade there', async () => {
    await open(Page, HALF + 1)
    expect(head().style.top).toBe('0px')
    expect(head().classList).toContain('z-10')
  })
})

it('lets the bar of a retention scroll away however low it is', async () => {
  await open(Insights, 100, `?it=${InsightType.RETENTION}`)
  expect(bar()).not.toContain('sticky')
})

// It says that the page goes on beneath them.
it('draws the line under the filters on the Overview only where they stay', async () => {
  const line = 'data-stuck:border-border/50'
  await open(OverviewFilters, HALF)
  expect(bar()).toContain(line)
  layOut(HALF + 1, SCREEN)
  expect(bar()).not.toContain(line)
})
