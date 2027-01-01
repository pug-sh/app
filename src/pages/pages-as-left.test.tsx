import { create } from '@bufbuild/protobuf'
import { type Timestamp, timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  ActivityEventSchema,
  GetActivityFeedResponseSchema,
  GetEventExplorerResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { Granularity, InsightType, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfileListSort, ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { jwtAtom, refreshTokenAtom } from '@/auth/jwt.atoms'
import AppSidebar from '@/components/layout/sidebar'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { activeOrgAtom, commitProjectsAtom, resetWorkspaceAtom } from '@/data/workspace.atoms'
import { readTimeGranularityQueryParams } from '@/hooks/use-filter-query-params'
import { fmtChipRange, fmtDate } from '@/lib/date-presets'
import { chartEntry } from '@/lib/page-entry'
import { browserTimezone } from '@/lib/timezone'
import { jwtFor } from '@/test/jwt'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { timed } from '@/test/step-timing'
import Router from './router'

const { query, getFilterSchema, getEventExplorer, getActivityFeed, list } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  getEventExplorer: vi.fn(),
  getActivityFeed: vi.fn(),
  list: vi.fn(),
}))

vi.mock('@/api/rpc', async importOriginal => {
  const { atom } = await import('jotai')
  const open = () => new Promise(() => {})
  return {
    ...(await importOriginal<typeof import('@/api/rpc')>()),
    insightsRPCAtom: atom({ query, getFilterSchema }),
    activityRPCAtom: atom({ getEventExplorer, getActivityFeed }),
    profilesRPCAtom: atom({ list }),
    // What the sidebar, the notes and an opened event ask for, which nothing here waits for.
    orgsRPCAtom: atom({ list: open }),
    billingRPCAtom: atom({ getBillingStatus: open }),
    usageRPCAtom: atom({ getUsage: open }),
    customersRPCAtom: atom({ getMe: open }),
    annotationsRPCAtom: atom({ list: open }),
    goalsRPCAtom: atom({ list: open }),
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

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const IN_INDIA = [
  { property: '$country', source: PropertySource.AUTO, operator: FilterOperator.EQUALS, kind: 'single', value: 'IN' },
]
const FROM_INDIA = param('pf', IN_INDIA)
const OF_PAGE_VIEWS = param('ef', [{ kind: 'page_view', filters: [] }])
const PAGE_VIEWS = `it=${InsightType.TRENDS}&${OF_PAGE_VIEWS}`
const IN_VIEWS = param('vo', { suffix: ' views' })
const STEPS = [
  { eventKind: 'page_view', total: 5 },
  { eventKind: 'sign_up', total: 3, timing: timed([8, 9, 10]) },
]
const FUNNEL = `it=${InsightType.FUNNEL}&${param(
  'ef',
  STEPS.map(({ eventKind: kind }) => ({ kind, filters: [] })),
)}`

// A page that isn't kept, with a link like a tile's.
vi.mock('./routegen/members/index.page', async () => {
  const { ListLink } = await import('@/components/list-link')
  return {
    default: () => (
      <>
        <p>members page</p>
        <ListLink to={{ href: `/events?${FROM_INDIA}`, includeBots: undefined }}>See events</ListLink>
      </>
    ),
  }
})
vi.mock('./routegen/profiles/[profileId]/_shell', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('./routegen/profiles/[profileId]/index.page', () => ({ default: () => <p>a person's page</p> }))

// Their code comes first, or the first test would wait for it.
await Promise.all([
  import('./routegen/insights/index.page'),
  import('./routegen/events/index.page'),
  import('./routegen/profiles/[profileId]/events/index.page'),
  import('./routegen/profiles/index.page'),
])

const org = create(OrgSchema, { id: 'org-a', displayName: 'Org A' })
const projects = [
  create(ProjectSchema, { id: 'p1', displayName: 'First', reportingTimezone: browserTimezone() }),
  // Where an hour starts at half past UTC's.
  create(ProjectSchema, { id: 'p2', displayName: 'Second', reportingTimezone: 'Asia/Kolkata' }),
]

const signIn = (store: ReturnType<typeof createStore>, customerId: string) => {
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor(customerId))
  store.set(activeOrgAtom, org)
  store.set(commitProjectsAtom, { orgId: org.id, projects })
}

const load = async () => {
  const store = createStore()
  signIn(store, 'ana')
  await act(async () =>
    render(
      <Provider store={store}>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset data-testid="panel">
            <SidebarTrigger />
            <Router />
          </SidebarInset>
        </SidebarProvider>
      </Provider>,
    ),
  )
  return store
}
const open = (address: string) => {
  window.history.pushState(null, '', address)
  return load()
}
// The address stays, with what its entry in the history keeps, and nothing else.
const reload = () => {
  cleanup()
  return load()
}

const click = (element: HTMLElement) => act(async () => void fireEvent.click(element))
const go = (name: string) => click(screen.getByRole('link', { name }))
const goBack = () => act(async () => window.history.back())
// What the server is asked from here on belongs to the way back.
const goAway = async () => {
  await go('Members')
  await screen.findByText('members page')
  for (const rpc of [query, getEventExplorer, list]) rpc.mockClear()
}
const asked = async (rpc: typeof query) => {
  await waitFor(() => expect(rpc).toHaveBeenCalled())
  return rpc.mock.lastCall?.[0]
}

const datesOf = ({ from, to }: { from: Timestamp; to: Timestamp }) => ({
  from: timestampDate(from),
  to: timestampDate(to),
})

// The page alone, without the sidebar's own words.
const page = () => within(screen.getByTestId('panel'))
const chip = (label: string) => page().getByRole('button', { name: new RegExp(`^${label}`) })
const says = (label: string) => chip(label).textContent?.slice(label.length)
const address = () => new URLSearchParams(window.location.search)
const pick = async (label: string, option: string) => {
  await click(chip(label))
  await click(await screen.findByText(option))
}
// How long the steps of a funnel take, as box plots.
const pickBoxPlot = async () => {
  const value = { series: [{ steps: STEPS }] }
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'funnel', value } }))
  await pick('view', 'Time to convert')
  await waitFor(() => chip('plot'))
  await pick('plot', 'Box plot')
}
const column = (name: string) => page().getByRole('columnheader', { name })
const sortBy = (name: string) => click(within(column(name)).getByRole('button'))
const userChip = (user: string) => page().queryByText(user)
const pickUser = async (user: string) => {
  await click(page().getByText('Filter'))
  await click(await screen.findByText('User ID'))
  const input = screen.getByPlaceholderText('Type a value...')
  fireEvent.change(input, { target: { value: user } })
  await act(async () => void fireEvent.keyDown(input, { key: 'Enter' }))
  expect(userChip(user)).toBeTruthy()
}

const today = (...date: [year: number, month: number, day: number]) => {
  // Only Date: waitFor still needs real timers to poll on.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(...date, 10, 30))
}

beforeEach(() => {
  query.mockReset().mockResolvedValue(create(QueryResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  const events = [create(ActivityEventSchema, { eventId: 'e1', kind: 'page_view' })]
  getEventExplorer.mockReset().mockResolvedValue(create(GetEventExplorerResponseSchema, { events }))
  getActivityFeed.mockReset().mockResolvedValue(create(GetActivityFeedResponseSchema, { events }))
  list.mockReset().mockImplementation(async function* () {
    yield { profiles: [create(ProfileSchema, { id: 'someone', eventSummary: { count: 1n } })], nextPageToken: '' }
  })
  vi.mocked(trackFeature).mockClear()
})

afterEach(() => vi.useRealTimers())

describe('an entry of the sidebar opens a page as it was left', () => {
  it('Events, with its filters, its dates, its user and its sort', async () => {
    await open(`/p/p1/events?${FROM_INDIA}`)
    await pick('time', 'Last 7 days')
    await pickUser('u-1')
    await sortBy('Event')
    await goAway()
    await go('Events')

    expect(says('time')).toBe('Last 7 days')
    expect(userChip('u-1')).toBeTruthy()
    expect(column('Event').getAttribute('aria-sort')).toBe('ascending')
    expect(await asked(getEventExplorer)).toMatchObject({
      distinctId: 'u-1',
      propertyFilters: [{ property: '$country' }],
    })
  })

  it('Events over all time', async () => {
    await open('/p/p1/events')
    await pick('time', 'All time')
    await goAway()
    await go('Events')
    expect(says('time')).toBe('All time')
  })

  it('Insights, with its events, its filters, its dates, its view and its analysis', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}&${FROM_INDIA}`)
    await pick('time', 'Last 14 days')
    await pick('view', 'Bar (stacked)')
    await pick('analysis', 'Running total')
    await goAway()
    await go('Insights')

    expect(says('time')).toBe('Last 14 days')
    expect(says('view')).toBe('Bar (stacked)')
    expect(says('analysis')).toBe('Running total')
    expect((await asked(query)).spec).toMatchObject({
      events: [{ event: { kind: 'page_view' } }],
      filterGroups: [{ filters: [{ property: '$country' }] }],
    })
  })

  it('Insights, with its timeline of notes', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await pick('notes', 'Timeline')
    expect(await page().findByRole('region', { name: 'Notes timeline' })).toBeTruthy()
    await goAway()
    await go('Insights')
    expect(page().getByRole('region', { name: 'Notes timeline' })).toBeTruthy()

    // Pressed on the page itself, the entry starts it afresh.
    await go('Insights')
    expect(page().queryByRole('region', { name: 'Notes timeline' })).toBeNull()
  })

  it('Insights, with how long the steps of a funnel take', async () => {
    await open(`/p/p1/insights?${FUNNEL}`)
    await pickBoxPlot()
    await goAway()
    await go('Insights')
    expect(says('view')).toBe('Time to convert')
    await waitFor(() => expect(says('plot')).toBe('Box plot'))
    expect((await asked(query)).spec.includeStepTiming).toBe(true)
  })

  // Insights has no control for it: a link brought it, and it waits for the number that it is for.
  it('Insights, with a number format that the chart has put aside', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}&${IN_VIEWS}`)
    await pick('measure', 'Unique users')
    expect(address().has('vo')).toBe(false)
    await goAway()
    await go('Insights')
    expect(says('measure')).toBe('Unique users')
    expect(address().has('vo')).toBe(false)
    await pick('measure', 'Total events')
    expect(address().get('vo')).toBe('{"suffix":" views"}')
  })

  // Events, Live and Profiles share one choice to show bots. Insights has its own, in its address.
  it("Insights, with its own choice about bots, not Events'", async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await click(page().getByText('Bots hidden'))
    await go('Events')
    expect(page().getByText('Bots hidden')).toBeTruthy()
    await goAway()
    await go('Insights')
    expect((await asked(query)).spec.includeBots).toBe(true)

    await click(page().getByText('Bots shown'))
    await go('Events')
    await click(page().getByText('Bots hidden'))
    await goAway()
    await go('Insights')
    expect((await asked(query)).spec.includeBots).toBe(false)
  })

  it('Profiles, with their filters and their sort, from the page of a person too', async () => {
    await open(`/p/p1/profiles?${FROM_INDIA}`)
    await sortBy('Views')
    const left = { sort: ProfileListSort.PAGEVIEWS, filterGroups: [{ filters: [{ property: '$country' }] }] }
    await goAway()
    await go('Profiles')
    expect(column('Views').getAttribute('aria-sort')).toBe('descending')
    expect(await asked(list)).toMatchObject(left)

    await act(async () => window.history.pushState(null, '', '/p/p1/profiles/someone'))
    expect(page().getByText("a person's page")).toBeTruthy()
    list.mockClear()
    await go('Profiles')
    expect(await asked(list)).toMatchObject(left)
  })

  // The address has the times of such dates, and not their name.
  it('Profiles by an event, with the name of its dates', async () => {
    await open(`/p/p1/profiles?${OF_PAGE_VIEWS}`)
    await pick('time', 'Last 7 days')
    await goAway()
    await go('Profiles')

    expect(says('time')).toBe('Last 7 days')
    expect(await asked(list)).toMatchObject({ eventCondition: { event: { kind: 'page_view' } } })
  })
})

// A tab reloads by itself for a newer version, which would lose what its address leaves out.
describe('what a page has picked keeps the tab from reloading', () => {
  const insights = `/p/p1/insights?${PAGE_VIEWS}`
  const funnel = `/p/p1/insights?${FUNNEL}`
  const TARGET = param('vo', { goalLines: [{ value: 500 }] })
  const pickUniqueUsers = () => pick('measure', 'Unique users')
  const split = `${insights}&${param('bd', ['$country', '$city'])}`
  const person = '/p/p1/profiles/someone/events'
  const pickBoxPlotAndGoBack = async () => {
    await pickBoxPlot()
    await pick('view', 'Conversion')
  }
  const pickFunnel = () => pick('insight', 'Funnel')

  it.each([
    ['a sunburst that a funnel is shown in place of', `${split}&nb=1`, pickFunnel],
    ['the bars that a funnel is shown in place of', `${insights}&vw=bar-stacked`, pickFunnel],
    ['the target of a trend that a funnel is shown in place of', `${insights}&${TARGET}`, pickFunnel],
    ['the open timeline of a trend that a funnel is shown in place of', `${insights}&tl=1`, pickFunnel],
    ['the times of a funnel that a trend is shown in place of', `${funnel}&fv=timing`, () => pick('insight', 'Trends')],
    ['the format of a number that another is shown in place of', `${insights}&${IN_VIEWS}`, pickUniqueUsers],
    ['the user of Events', '/p/p1/events', () => pickUser('u-1')],
    ['the dates of Events', '/p/p1/events', () => pick('time', 'Last 7 days')],
    ['all time on Events', '/p/p1/events', () => pick('time', 'All time')],
    ["the dates of a person's events", person, () => pick('time', 'Last 7 days')],
  ])('where the address leaves it out: %s', async (_, address, change) => {
    await open(address)
    expect(holdsReloadBack()).toBe(false)
    await change()
    expect(holdsReloadBack()).toBe(true)
  })

  it.each([
    ['the dates of a chart', insights, () => pick('time', 'Last 14 days')],
    ['a chart by weekday and hour', insights, () => pick('view', 'Weekday and hour')],
    ['a sunburst', split, () => pick('view', 'Sunburst')],
    ['the view of a chart', insights, () => pick('view', 'Bar (stacked)')],
    ['the analysis of a chart', insights, () => pick('analysis', 'Running total')],
    ['the timeline of notes', insights, () => pick('notes', 'Timeline')],
    ['how long the steps of a funnel take', funnel, () => pick('view', 'Time to convert')],
    ["the box plot of a funnel's times, also once the conversion shows again", funnel, pickBoxPlotAndGoBack],
    [
      'the dates of a link',
      `/p/p1/events?tf=${Date.UTC(2026, 10, 3)}&tt=${Date.UTC(2026, 10, 5)}`,
      () => sortBy('Event'),
    ],
    ['the dates of Profiles', `/p/p1/profiles?${OF_PAGE_VIEWS}`, () => pick('time', 'Last 7 days')],
  ])('and not where it is there: %s', async (_, address, change) => {
    await open(address)
    await change()
    expect(holdsReloadBack()).toBe(false)
  })
})

describe('a chart that is loaded again', () => {
  const timeline = () => page().queryByRole('region', { name: 'Notes timeline' })

  it('is in its view, with its analysis and its open timeline', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await pick('view', 'Bar (stacked)')
    await pick('analysis', 'Running total')
    await pick('notes', 'Timeline')
    await reload()
    expect([says('view'), says('analysis')]).toEqual(['Bar (stacked)', 'Running total'])
    expect(timeline()).toBeTruthy()

    await pick('notes', 'Timeline')
    await reload()
    expect(timeline()).toBeNull()
  })

  it('still says how long the steps of its funnel take, as a box plot', async () => {
    await open(`/p/p1/insights?${FUNNEL}`)
    await pickBoxPlot()
    await reload()
    expect(says('view')).toBe('Time to convert')
    await waitFor(() => expect(says('plot')).toBe('Box plot'))
  })
})

describe('the dates of a page that is loaded again', () => {
  it.each([
    ['Insights', `/p/p1/insights?${PAGE_VIEWS}`],
    ['Profiles', `/p/p1/profiles?${OF_PAGE_VIEWS}`],
  ])('move on with the clock when they have a name, and so does the address: %s', async (_, address) => {
    today(2026, 11, 3)
    await open(address)
    await pick('time', 'Last 14 days')

    today(2026, 11, 6)
    await reload()
    expect(says('time')).toBe('Last 14 days')
    // As whoever is sent the address reads it.
    const { timeRange } = readTimeGranularityQueryParams(window.location.search)
    expect(timeRange).toEqual({ from: new Date(2026, 10, 22), to: new Date() })
  })
})

describe('the dates of a page that was left', () => {
  it('move on with the clock when they have a name', async () => {
    today(2026, 11, 3)
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await pick('time', 'Last 14 days')
    await goAway()

    today(2026, 11, 6)
    await go('Insights')
    expect(says('time')).toBe('Last 14 days')
    expect(timestampDate((await asked(query)).timeRange.to)).toEqual(new Date())
  })

  it('move on when nobody has picked any', async () => {
    today(2026, 11, 3)
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    expect(says('time')).toBe('Last 7 days')
    await goAway()

    today(2026, 11, 6)
    await go('Insights')
    expect(says('time')).toBe('Last 7 days')
    expect(timestampDate((await asked(query)).timeRange.to)).toEqual(new Date())
  })

  // The list asks for the right days by itself. The open picker shows the ones the page holds.
  it.each([
    ['Events', '/p/p1/events'],
    ['Profiles', `/p/p1/profiles?${OF_PAGE_VIEWS}`],
  ])('move on in the date picker of %s too', async (name, address) => {
    today(2026, 11, 3)
    await open(address)
    await pick('time', 'Last 7 days')
    await goAway()

    today(2026, 11, 6)
    await go(name)
    await click(chip('time'))
    expect(await screen.findByRole('button', { name: fmtDate(new Date()) })).toBeTruthy()
  })

  it('stay as they are without one', async () => {
    const [from, to] = [new Date(2026, 10, 3), new Date(2026, 10, 5)]
    today(2026, 11, 3)
    await open(`/p/p1/insights?${PAGE_VIEWS}&tf=${from.getTime()}&tt=${to.getTime()}`)
    await goAway()

    today(2026, 11, 6)
    await go('Insights')
    expect(timestampDate((await asked(query)).timeRange.to)).toEqual(to)
  })

  // The server refuses hours over more than two weeks.
  it('are counted by day once they are too many for hours', async () => {
    today(2026, 11, 3)
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await pick('time', 'This month')
    await pick('granularity', 'Hour')
    await goAway()

    today(2026, 11, 20)
    await go('Insights')
    expect(says('time')).toBe('This month')
    expect((await asked(query)).granularity).toBe(Granularity.DAY)
  })
})

describe('a link', () => {
  it('wins over how the page was left, with the same address too', async () => {
    await open('/p/p1/members')
    await go('See events')
    await pickUser('u-1')
    await goAway()
    await go('See events')
    expect(userChip('u-1')).toBeNull()
  })

  it('is how the page was left from then on', async () => {
    await open('/p/p1/events')
    await pickUser('u-1')
    await goAway()
    await go('See events')
    await goAway()
    await go('Events')
    expect(userChip('u-1')).toBeNull()
    expect(await asked(getEventExplorer)).toMatchObject({ propertyFilters: [{ property: '$country' }] })
  })

  const purchaseAt = (time: Date) => {
    const purchase = create(ActivityEventSchema, {
      eventId: 'e1',
      kind: 'purchase',
      occurTime: timestampFromDate(time),
      // A row opens for what it doesn't show.
      autoProperties: { $browser: 'Firefox' },
    })
    getEventExplorer.mockResolvedValue(create(GetEventExplorerResponseSchema, { events: [purchase] }))
  }
  const follow = async (name: string) => {
    await click(await page().findByText('Firefox'))
    await go(name)
  }
  const seeWhoDidIt = () => follow('Who did this')

  // Insights moves the start to that of a whole hour, day, week or month.
  it('from an opened event lists the people of the very time that its chart counts', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T10:45:00Z') })
    purchaseAt(new Date('2026-12-03T09:00:00Z'))
    await open('/p/p2/events')
    await pick('time', 'Last 24 hours')
    await follow('Chart it')
    const charted = datesOf((await asked(query)).timeRange)
    expect(charted.from).toEqual(new Date('2026-12-02T10:30:00Z'))

    await goBack()
    await seeWhoDidIt()
    expect(datesOf((await asked(list)).eventCondition.timeRange)).toEqual(charted)
  })

  it('from a list about an event opens a chart that names the time it counts', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T10:45:00Z') })
    await open(`/p/p2/profiles?${OF_PAGE_VIEWS}`)
    await pick('time', 'Last 24 hours')
    await go('Open in Insights')
    const charted = datesOf((await asked(query)).timeRange)
    expect(charted.from).toEqual(new Date('2026-12-02T10:30:00Z'))
    expect(says('time')).toBe(fmtChipRange(charted))
  })

  // Yesterday has the same address as that day, and is another day tomorrow.
  it('from an opened event lists who did it on its own dates, not on those left on Profiles', async () => {
    const day = { from: new Date(2026, 11, 2), to: new Date(2026, 11, 2, 23, 59, 59, 999) }
    purchaseAt(new Date(2026, 11, 2, 9))

    today(2026, 11, 3)
    await open(`/p/p1/events?tf=${day.from.getTime()}&tt=${day.to.getTime()}`)
    await seeWhoDidIt()
    await pick('time', 'Yesterday')
    await goAway()

    today(2026, 11, 4)
    await go('Events')
    await seeWhoDidIt()
    const { event, timeRange } = (await asked(list)).eventCondition
    expect(event).toMatchObject({ kind: 'purchase' })
    expect(datesOf(timeRange)).toEqual(day)
  })

  it('opens another chart on the page itself, and Back gives back the first as it was', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}`)
    await pick('view', 'Table')
    await act(async () => window.history.pushState(chartEntry(), '', `/p/p1/insights?${PAGE_VIEWS}&${FROM_INDIA}`))
    expect(says('view')).toBe('Line')
    await goBack()
    expect(says('view')).toBe('Table')
    expect(says('time')).toBe('Last 7 days')
  })
})

describe('the entry of the page that is open', () => {
  it('starts it afresh, at its top, every time', async () => {
    await open(`/p/p1/events?${FROM_INDIA}`)
    const panel = screen.getByTestId('panel')
    for (const user of ['u-1', 'u-2']) {
      await pickUser(user)
      await pick('time', 'Last 7 days')
      panel.scrollTop = 500

      await go('Events')
      expect(userChip(user)).toBeNull()
      expect(says('time')).toBe('Last 30 days')
      expect(window.location.search).toBe('')
      expect(panel.scrollTop).toBe(0)
    }
  })

  it('leaves the way back to what was there', async () => {
    await open(`/p/p1/insights?${PAGE_VIEWS}&${FROM_INDIA}`)
    await pick('time', 'Last 14 days')
    await pick('view', 'Table')
    await go('Insights')
    expect(says('view')).toBe('Line')
    expect(window.location.search).not.toContain('pf=')

    await goBack()
    expect(says('time')).toBe('Last 14 days')
    expect(says('view')).toBe('Table')
    expect(window.location.search).toContain('pf=')
  })

  // The menu lies over the page there, so a tap on it is the way back to it.
  it('only closes the menu on a phone', async () => {
    const { innerWidth } = window
    window.innerWidth = 500
    onTestFinished(() => {
      window.innerWidth = innerWidth
    })
    await open(`/p/p1/events?${FROM_INDIA}`)
    await pickUser('u-1')
    const before = [window.location.href, window.history.length]

    await click(screen.getByRole('button', { name: /toggle sidebar/i }))
    await go('Events')
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Events' })).toBeNull())
    expect(userChip('u-1')).toBeTruthy()
    expect([window.location.href, window.history.length]).toEqual(before)
  })
})

describe('what a page keeps', () => {
  const switchTo = async (project: string) => {
    await click(screen.getByRole('button', { name: /^Org A/ }))
    await click(await screen.findByRole('button', { name: project }))
  }

  it("is its project's own, which the project switcher opens too", async () => {
    await open('/p/p1/events')
    await pickUser('u-1')
    await switchTo('Second')
    expect(window.location.pathname).toBe('/p/p2/events')
    expect(userChip('u-1')).toBeNull()

    await switchTo('First')
    expect(window.location.pathname).toBe('/p/p1/events')
    expect(userChip('u-1')).toBeTruthy()
  })

  it('stays when the open project is chosen in the switcher', async () => {
    await open(`/p/p1/events?${FROM_INDIA}`)
    await pickUser('u-1')
    const before = [window.location.href, window.history.length]
    await switchTo('First')
    expect(userChip('u-1')).toBeTruthy()
    expect([window.location.href, window.history.length]).toEqual(before)
  })

  it("is its account's own", async () => {
    const store = await open('/p/p1/events')
    await pickUser('u-1')
    // Signed in as someone else in another tab: this one hears of the session first, and closes the workspace after.
    await act(async () => store.set(jwtAtom, jwtFor('ben')))
    await click(page().getByRole('button', { name: 'Refresh events' }))
    await act(async () => {
      store.set(resetWorkspaceAtom)
      signIn(store, 'ben')
    })
    await goAway()
    await go('Events')
    expect(userChip('u-1')).toBeNull()
  })

  // Outside <main>, a link's address goes out with our own analytics, and into a new tab.
  it("stays out of the sidebar's links", async () => {
    await open(`/p/p1/events?${FROM_INDIA}`)
    await goAway()
    const sidebar = screen.getAllByRole('link').filter(link => !screen.getByTestId('panel').contains(link))
    expect(sidebar.map(link => link.getAttribute('href')).filter(href => href?.includes('?'))).toEqual([])

    fireEvent.click(screen.getByRole('link', { name: 'Events' }), { metaKey: true })
    expect(page().getByText('members page')).toBeTruthy()
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('leaves out what an address holds for others', async () => {
    await open(`/p/p1/events?utm_source=mail&${FROM_INDIA}&note=n1`)
    await goAway()
    await go('Events')
    expect([...new URLSearchParams(window.location.search).keys()]).toEqual(['pf'])
  })

  it('is counted by the name of the page and by what opened it, and nothing else', async () => {
    await open(`/p/p1/events?${FROM_INDIA}`)
    await goAway()
    await go('Events')
    await go('Events')
    await switchTo('Second')
    await switchTo('First')
    const asLeft = { featureId: 'sidebar.page_as_left', featureName: 'Open a page as it was left' }
    const afresh = { featureId: 'sidebar.page_afresh', featureName: 'Start a page afresh' }
    expect(vi.mocked(trackFeature).mock.calls).toEqual([
      [asLeft, { page: 'events', openedFrom: 'menu' }],
      [afresh, { page: 'events', openedFrom: 'menu' }],
      [asLeft, { page: 'events', openedFrom: 'project_switcher' }],
    ])
  })
})
