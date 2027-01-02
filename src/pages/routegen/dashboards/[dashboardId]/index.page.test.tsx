import { inspect } from 'node:util'
import { clone, create, isFieldSet, type MessageInitShape } from '@bufbuild/protobuf'
import { durationMs, timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Route } from 'wouter'
import { navigate } from 'wouter/use-browser-location'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import { AnnotationSchema, ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import {
  ComparePeriod,
  type Dashboard,
  DashboardSchema,
  DashboardsServiceUpdateRequestSchema,
  DashboardTileViewMode,
  InsightTileContentSchema,
  UnreadableTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema as SavedEventsSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { createFilter } from '@/components/event-filters/filter-model'
import { drawnNotesAtom } from '@/data/annotations.atoms'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { readFilterQueryParams, writeTimeGranularityQueryParams } from '@/hooks/use-filter-query-params'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { clickFound } from '@/test/click-found'
import { jwtFor } from '@/test/jwt'
import { ScreenObserver, showEverything, watchScreen } from '@/test/on-screen'
import { refusedBecause } from '@/test/rpc-errors'
import { READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { copyOfDashboard, writeCopied } from '../copied'
import { dashboardListAtom, deleteDashboardAtom, fetchDashboardAtom, fetchDashboardsAtom } from '../dashboard.atoms'
import { draftAtomFamily } from '../draft-storage'

const { query, getDashboard, dashboardWrites, list, getFilterSchema, tileDraws, trackFeature } = vi.hoisted(() => ({
  dashboardWrites: { list: vi.fn(), create: vi.fn(), upsert: vi.fn(), update: vi.fn(), delete: vi.fn() },
  query: vi.fn(),
  getDashboard: vi.fn(),
  list: vi.fn(),
  getFilterSchema: vi.fn(),
  tileDraws: { count: 0 },
  trackFeature: vi.fn(),
}))

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature,
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom({ get: getDashboard, ...dashboardWrites }),
    annotationsRPCAtom: atom({ list }),
    savedEventsRPCAtom: atom(savedEventsRPC),
    insightsRPCAtom: atom({
      query,
      getFilterSchema,
      getPropertyValues: async () => ({ values: [] }),
    }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))
vi.mock('@/components/share-chart-button', () => ({ ShareChartButton: () => null }))
const DRAGGED = { from: new Date('2026-05-02T00:00:00Z'), to: new Date('2026-05-04T23:59:59.999Z') }
// A tile's chart stands in as what it is handed, its notes, a way to zoom in, why it can't run and whether it waits:
// what it does with them is the charts', tested there.
vi.mock('../insight-tile-view', async () => {
  const { use } = await import('react')
  const { ChartAnnotationsContext } = await import('@/pages/routegen/insights/charts/annotations-context')
  return {
    InsightTileView: ({ limitReason, pending }: { limitReason?: string; pending: boolean }) => {
      tileDraws.count++
      const { notes = [], zoom } = use(ChartAnnotationsContext) ?? {}
      return (
        <>
          {notes.map(note => (
            <p key={note.id}>{note.text}</p>
          ))}
          {zoom ? (
            <button type="button" onClick={() => zoom(DRAGGED)}>
              Zoom in
            </button>
          ) : null}
          {limitReason ? <p>{limitReason}</p> : null}
          {pending ? <p>Waits for its chart</p> : null}
        </>
      )
    },
  }
})

const DashboardDetail = (await import('./index.page')).default

// With its name and description, as the server sends it: an edit copies a tile without the fields it never set.
const insightTile = (id: string, kind: string) => ({
  id,
  displayName: '',
  description: '',
  content: {
    case: 'insight' as const,
    value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind } }] } },
  },
})
const dashboards: Record<string, Dashboard> = {
  d1: create(DashboardSchema, { id: 'd1', displayName: 'One', tiles: [insightTile('t1', 'signup')] }),
  d2: create(DashboardSchema, { id: 'd2', displayName: 'Two', tiles: [insightTile('t2', 'purchase')] }),
  d3: create(DashboardSchema, {
    id: 'd3',
    displayName: 'Three',
    defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
    tiles: [insightTile('t3', 'visit')],
  }),
  d4: create(DashboardSchema, {
    id: 'd4',
    displayName: 'Four',
    defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
    tiles: [insightTile('t4', 'signup'), insightTile('t5', 'purchase')],
  }),
}

const tenant = createFilter('tenant', PropertySource.PROFILE, FilterOperator.IN, ['acme'])
const pf = (filters: unknown[]) => `pf=${encodeURIComponent(JSON.stringify(filters))}`
const filteredOn = (request: QueryRequest) =>
  request.spec?.filterGroups.flatMap(group => group.filters).map(filter => filter.property)
const queriesFor = (kind: string) =>
  query.mock.calls
    .map(([request]) => request as QueryRequest)
    .filter(request => request.spec?.events[0]?.event?.kind === kind)

const spanDays = ({ timeRange }: QueryRequest) =>
  timeRange?.from && timeRange.to
    ? (timestampDate(timeRange.to).getTime() - timestampDate(timeRange.from).getTime()) / 86_400_000
    : 0

const load = (role = OrgRole.VIEWER, store = createStore()) => {
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  render(
    <Provider store={store}>
      <Route path="/dashboards/:dashboardId">
        <DashboardDetail />
      </Route>
    </Provider>,
  )
  return store
}
const open = (url: string, role?: OrgRole, store?: ReturnType<typeof createStore>) => {
  window.history.replaceState(null, '', url)
  return load(role, store)
}

// Opens a dashboard as a click in the list does, on the list's copy of it.
const openListed = async (copy: Dashboard, role?: OrgRole, search = '') => {
  const store = createStore()
  dashboardWrites.list.mockResolvedValue({ dashboards: [dashboards.d1, copy] })
  await store.set(fetchDashboardsAtom)
  return open(`/dashboards/${copy.id}${search}`, role, store)
}

const holdRead = () => {
  let answer = (_: unknown) => {}
  getDashboard.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  return (dashboard: Dashboard) => act(async () => answer({ dashboard }))
}

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 50)))

const nameField = () => document.querySelector('[contenteditable="true"]') as HTMLElement
const rename = (text: string) =>
  act(() => {
    nameField().textContent = text
    fireEvent.input(nameField())
  })
const save = () => act(async () => fireEvent.keyDown(window, { key: 's', ctrlKey: true }))
const urlParam = (name: string) => new URLSearchParams(window.location.search).get(name)

beforeEach(() => {
  showEverything()
  clearSchemaCache()
  query.mockReset().mockResolvedValue(create(QueryResponseSchema))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema))
  list.mockReset().mockResolvedValue(create(ListResponseSchema))
  getDashboard.mockReset().mockImplementation(async ({ id }: { id: string }) => ({ dashboard: dashboards[id] }))
})

describe('dashboard page filters', () => {
  const takeOff = (value: string) =>
    fireEvent.click(screen.getByText(value).closest('button')?.nextElementSibling as HTMLElement)

  it('applies filters restored from the URL to every tile query', async () => {
    open(`/dashboards/d1?${pf([tenant])}`)
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    for (const request of queriesFor('signup')) expect(filteredOn(request)).toEqual(['tenant'])
  })

  it('drops a restored filter that cannot run and names it', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open(`/dashboards/d1?${pf([tenant, { ...tenant, property: 'plan', values: [] }])}`)
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    for (const request of queriesFor('signup')) expect(filteredOn(request)).toEqual(['tenant'])
    expect(warning).toHaveBeenCalledWith('Could not restore some dashboard filters from URL', {
      id: 'dashboard-filter-parse-warning',
      description: expect.stringMatching(/^plan: .*not be empty/),
    })
    expect(window.location.search).not.toContain('plan')
  })

  it('names one by visits as its chip does', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open(
      `/dashboards/d1?${pf([{ ...tenant, property: '$pathname', source: PropertySource.SESSION_EXIT, values: [] }])}`,
    )
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    expect(warning).toHaveBeenCalledWith(
      'Could not restore some dashboard filters from URL',
      expect.objectContaining({ description: expect.stringMatching(/^Exit page: .*not be empty/) }),
    )
  })

  describe('with a restored filter over a limit', () => {
    const long = createFilter('plan', PropertySource.CUSTOM, FilterOperator.EQUALS, 'x'.repeat(1025))
    const REASON = "This board's filters take this tile over a query limit. A value can be at most 1,024 characters."

    // Left out, the tiles would draw more than the link asked for.
    it('keeps it, and has every tile say which limit', async () => {
      const warning = vi.spyOn(toast, 'warning').mockClear()
      open(`/dashboards/d4?${pf([tenant, long])}`)
      expect(await screen.findAllByText(REASON)).toHaveLength(2)
      expect(query).not.toHaveBeenCalled()
      expect(warning).not.toHaveBeenCalled()
      expect(window.location.search).toContain('plan')
    })

    it('takes another one off, and runs again once it is off itself', async () => {
      open(`/dashboards/d1?${pf([tenant, long])}`)
      await screen.findByText(REASON)
      takeOff('acme')
      await waitFor(() => expect(screen.queryByText('tenant')).toBeNull())
      expect(query).not.toHaveBeenCalled()
      takeOff(long.kind === 'single' ? long.value : '')
      await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
      for (const request of queriesFor('signup')) expect(filteredOn(request)).toEqual([])
    })
  })

  it('warns about a restored filter it cannot read', async () => {
    const warning = vi.spyOn(toast, 'warning')
    open(`/dashboards/d1?${pf([tenant, { property: 1 }])}`)
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    expect(warning).toHaveBeenCalledWith('Could not restore some dashboard filters from URL', {
      id: 'dashboard-filter-parse-warning',
    })
  })

  it('removes an in filter emptied in its chip instead of failing every tile', async () => {
    open(`/dashboards/d1?${pf([tenant])}`)
    fireEvent.click(await screen.findByText('acme'))
    const removeValue = (await screen.findAllByText('acme'))
      .map(node => node.parentElement?.querySelector('button'))
      .find(Boolean)
    fireEvent.click(removeValue as HTMLButtonElement)
    await waitFor(() => expect(screen.queryByText('tenant')).toBeNull())
    expect(window.location.search).not.toContain('pf=')
    await waitFor(() => expect(filteredOn(queriesFor('signup').at(-1) as QueryRequest)).toEqual([]))
  })

  // The chip editor stops a value that cannot run before it reaches the page, so the page's own refusal
  // (handleGlobalFiltersChange) is only a backstop here.
  it('blocks a chip edit that cannot run and keeps the filter it replaced', async () => {
    const error = vi.spyOn(toast, 'error')
    const amount = createFilter('amount', PropertySource.CUSTOM, FilterOperator.GT, '5')
    open(`/dashboards/d1?${pf([amount])}`)
    fireEvent.click(await screen.findByText('5'))
    const input = await screen.findByPlaceholderText('Type a value...')
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(screen.getByText('Enter a valid number')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.click(screen.getByText('Apply'))
    expect(error).not.toHaveBeenCalled()
    expect(screen.getByText('5')).toBeTruthy()
    expect(window.location.search).toContain('amount')
    for (const request of queriesFor('signup')) expect(filteredOn(request)).toEqual(['amount'])
  })

  // Its chart stays on the last answer until the next one lands, and its menu opens what the chart shows.
  it("a tile's links have the filters of the answer on screen while the next one loads", async () => {
    open(`/dashboards/d1?${pf([tenant])}`)
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    await settle()
    let land: (response: unknown) => void = () => {}
    query.mockImplementation(() => new Promise(resolve => (land = resolve)))
    takeOff('acme')
    await waitFor(() => expect(filteredOn(queriesFor('signup').at(-1) as QueryRequest)).toEqual([]))

    fireEvent.click(screen.getByRole('button', { name: 'Tile menu' }))
    const events = (await screen.findByRole('menuitem', { name: 'See events' })) as HTMLAnchorElement
    const filters = () => readFilterQueryParams(new URL(events.href).search).propFilters.map(filter => filter.property)
    expect(filters()).toEqual(['tenant'])

    await act(async () => land(create(QueryResponseSchema)))
    await waitFor(() => expect(filters()).toEqual([]))
  })

  it('opens the next dashboard without the previous dashboard filters', async () => {
    open(`/dashboards/d1?${pf([tenant])}`)
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    act(() => navigate('/dashboards/d2'))
    await waitFor(() => expect(queriesFor('purchase').length).toBeGreaterThan(0))
    for (const request of queriesFor('purchase')) expect(filteredOn(request)).toEqual([])
  })
})

describe('dashboard default range', () => {
  it('queries each tile once, over the saved default range', async () => {
    open('/dashboards/d3')
    await waitFor(() => expect(queriesFor('visit').length).toBeGreaterThan(0))
    await settle()
    const requests = queriesFor('visit')
    expect(requests).toHaveLength(1)
    expect(spanDays(requests[0])).toBeGreaterThan(20)
  })
})

const ranged = `?gr=${Granularity.DAY}&tf=${DRAGGED.from.getTime()}&tt=${DRAGGED.to.getTime()}`

describe('the range and granularity it opens on', () => {
  const weekly = Object.assign(clone(DashboardSchema, dashboards.d3), { defaultGranularity: Granularity.WEEK })
  // As a click in the list opens it, and as a reload or a link does.
  const openings = [
    ['the list', (search = '') => openListed(weekly, undefined, search)],
    ['a link', async (search = '') => open(`/dashboards/d3${search}`)],
  ] as const
  const asked = async () => {
    await waitFor(() => expect(queriesFor('visit')).toHaveLength(1))
    await settle()
    expect(queriesFor('visit')).toHaveLength(1)
    return queriesFor('visit')[0]
  }
  beforeEach(() => {
    getDashboard.mockResolvedValue({ dashboard: weekly })
  })
  afterEach(() => vi.useRealTimers())

  it.each(openings)('are the saved defaults, from %s', async (_, openIt) => {
    await openIt()
    const request = await asked()
    expect(spanDays(request)).toBeGreaterThan(20)
    expect(request.granularity).toBe(Granularity.WEEK)
  })

  it.each(openings)("are the URL's, from %s", async (_, openIt) => {
    await openIt(ranged)
    const request = await asked()
    expect(spanDays(request)).toBeLessThan(4)
    expect(request.granularity).toBe(Granularity.DAY)
    expect(urlParam('tf')).toBe(`${DRAGGED.from.getTime()}`)
  })

  it('are the period picked by its name, up to today, once it is loaded again', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 3, 10, 30) })
    window.history.replaceState(null, '', '/dashboards/d3')
    const lastWeek = TIME_RANGE_PRESETS.find(({ label }) => label === 'Last 7 days')
    writeTimeGranularityQueryParams({ timeRange: lastWeek && { ...lastWeek.resolve(), label: lastWeek.label } })
    vi.setSystemTime(new Date(2026, 11, 6, 10, 30))
    load()
    const { timeRange } = await asked()
    expect(screen.getByText('Last 7 days')).toBeTruthy()
    expect(timeRange?.from && timestampDate(timeRange.from)).toEqual(new Date(2026, 10, 29))
    expect(urlParam('tf')).toBe(`${new Date(2026, 10, 29).getTime()}`)
  })

  // The URL of a dashboard on its own range holds a picked granularity alone, so this is what a reload opens. Hours
  // don't fit 30 days.
  it.each([
    [Granularity.MONTH, Granularity.MONTH],
    [Granularity.HOUR, Granularity.DAY],
  ])('are its own range at the granularity in the URL, as far as that fits (%i)', async (picked, sent) => {
    open(`/dashboards/d3?gr=${picked}`)
    const request = await asked()
    expect(spanDays(request)).toBeGreaterThan(20)
    expect(request.granularity).toBe(sent)
    expect(urlParam('tf')).toBeNull()
  })
})

// Whether the first Update says anything about a field: what it leaves out stays as it is.
const sent = (field: 'isPublic' | 'sharePassword') =>
  isFieldSet(dashboardWrites.update.mock.calls[0]?.[0], DashboardsServiceUpdateRequestSchema.field[field])

const version = (minute: number, fields: Partial<Dashboard>) =>
  Object.assign(clone(DashboardSchema, dashboards.d4), {
    projectId: 'p1',
    updateTime: timestampFromDate(new Date(Date.UTC(2026, 11, 21, 9, minute))),
    ...fields,
  })
const older = version(0, { displayName: 'Older', defaultTimeRange: TimeRangePreset.LAST_7_DAYS })
const newer = version(1, { displayName: 'Newer', description: 'Theirs', defaultGranularity: Granularity.WEEK })
const newest = version(2, { displayName: 'Newest' })
// As a server reads it that can't read the first tile.
const partlyRead = (dashboard: Dashboard) => {
  const read = clone(DashboardSchema, dashboard)
  read.tiles[0].content = { case: 'unreadable', value: create(UnreadableTileContentSchema) }
  return read
}
const unreadable = () => screen.queryAllByText("This chart can't be shown right now. It's still saved.").length
const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const FAILED = 'Failed to load the latest version of this dashboard'

describe('a dashboard opened from the list', () => {
  afterEach(() => vi.useRealTimers())

  it('draws and queries its tiles at once, and not again when the read finds it unchanged', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const answer = holdRead()
    await openListed(newer)
    await waitFor(() => expect(queriesFor('purchase')).toHaveLength(1))
    await settle()
    expect(heading()).toBe('Newer')
    expect(spanDays(queriesFor('signup')[0])).toBeGreaterThan(20)

    const drawn = tileDraws.count
    // Tiles saved together share a create time, so List and Get can order them differently.
    const reordered = clone(DashboardSchema, newer)
    reordered.tiles.reverse()
    // Past the minute a window is floored to, or asking again would look the same.
    vi.setSystemTime(Date.now() + 61_000)
    await answer(reordered)
    await settle()
    expect(query).toHaveBeenCalledTimes(2)
    expect(tileDraws.count).toBe(drawn)
  })

  it('takes a newer version once it is read, with the range that one opens on', async () => {
    const answer = holdRead()
    const store = await openListed(older)
    await waitFor(() => expect(queriesFor('signup')).toHaveLength(1))
    expect(spanDays(queriesFor('signup')[0])).toBeLessThan(10)

    await answer(newer)
    expect(heading()).toBe('Newer')
    await waitFor(() => expect(queriesFor('signup')).toHaveLength(2))
    expect(spanDays(queriesFor('signup')[1])).toBeGreaterThan(20)
    expect(store.get(dashboardListAtom)).toEqual([dashboards.d1, newer])
  })

  // A release of the server can change which tiles it reads, but no dashboard's version.
  it('takes the same version once the server can read another tile', async () => {
    const answer = holdRead()
    const store = await openListed(partlyRead(older))
    expect(unreadable()).toBe(1)
    expect(queriesFor('signup')).toHaveLength(0)

    await answer(clone(DashboardSchema, older))
    expect(unreadable()).toBe(0)
    await waitFor(() => expect(queriesFor('signup')).toHaveLength(1))
    expect(store.get(dashboardListAtom)?.[1]).toEqual(older)
  })

  it('takes the same version once the server can no longer read a tile', async () => {
    const answer = holdRead()
    await openListed(older)
    await answer(partlyRead(older))
    expect(unreadable()).toBe(1)
  })

  it('keeps a range picked before the newer version is read', async () => {
    const answer = holdRead()
    await openListed(older)
    const [zoomIn] = await screen.findAllByRole('button', { name: 'Zoom in' })
    fireEvent.click(zoomIn)

    await answer(newer)
    expect(heading()).toBe('Newer')
    expect(urlParam('tf')).toBe(`${DRAGGED.from.getTime()}`)
  })

  it('keeps a save made before the first read lands', async () => {
    const answer = holdRead()
    dashboardWrites.upsert.mockResolvedValue({ dashboard: newest })
    const store = await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Newest')
    await save()
    expect(heading()).toBe('Newest')

    await answer(newer)
    expect(heading()).toBe('Newest')
    expect(store.get(dashboardListAtom)?.[1]).toEqual(newest)
  })

  // Both answers land before React draws either.
  it('keeps a save answered just before the first read', async () => {
    const answer = holdRead()
    let answerSave = (_: unknown) => {}
    dashboardWrites.upsert.mockReturnValue(new Promise(resolve => (answerSave = resolve)))
    await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Newest')
    await save()
    await act(async () => {
      answerSave({ dashboard: newest })
      await answer(newer)
    })
    expect(heading()).toBe('Newest')
  })

  it('shares it without undoing a change it has not read yet', async () => {
    const answer = holdRead()
    getDashboard.mockResolvedValue({ dashboard: newer })
    dashboardWrites.update.mockResolvedValue({ dashboard: version(2, { displayName: 'Newer', shareId: 's1' }) })
    const store = await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    fireEvent.click(await screen.findByRole('switch'))

    expect(await screen.findByRole('button', { name: 'Public' })).toBeTruthy()
    expect(dashboardWrites.update.mock.calls[0]?.[0]).toMatchObject({
      displayName: 'Newer',
      description: 'Theirs',
      defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
      defaultGranularity: Granularity.WEEK,
      isPublic: true,
    })
    expect(sent('sharePassword')).toBe(false)
    await answer(newer)
    expect(screen.getByRole('button', { name: 'Public' })).toBeTruthy()
    expect(store.get(dashboardListAtom)?.[1].shareId).toBe('s1')
  })

  // The answer to a save has no share_id, and the read behind the next open is no newer than it.
  it.each([
    ['Public', { shareId: 's1' }],
    ['Password', { shareId: 's1', hasSharePassword: true }],
  ])('stays shared as it was after a save, opened again too: %s', async (mark, share) => {
    getDashboard.mockResolvedValue({ dashboard: version(0, share) })
    dashboardWrites.upsert.mockResolvedValue({ dashboard: clone(DashboardSchema, newer) })
    const store = await openListed(version(0, share), OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Newer')
    await save()
    expect(screen.getByRole('button', { name: mark })).toBeTruthy()

    cleanup()
    getDashboard.mockResolvedValue({ dashboard: version(1, { displayName: 'Newer', ...share }) })
    open('/dashboards/d4', OrgRole.MEMBER, store)
    await settle()
    expect(screen.getByRole('button', { name: mark })).toBeTruthy()
  })

  const shareBox = async (share: { shareId: string; hasSharePassword?: boolean }) => {
    getDashboard.mockResolvedValue({ dashboard: version(0, share) })
    const store = await openListed(version(0, share), OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: share.hasSharePassword ? 'Password' : 'Public' }))
    await screen.findByText('Share dashboard')
    return store
  }
  const setPassword = async (password: string) => {
    fireEvent.change(screen.getByLabelText('Password (optional)'), { target: { value: password } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
  }

  // Sent along, the switch would open a link again that somebody has closed meanwhile.
  it('sets a password without touching the switch, and counts no more than that', async () => {
    dashboardWrites.update.mockResolvedValue({ dashboard: version(1, { shareId: 's1', hasSharePassword: true }) })
    const store = await shareBox({ shareId: 's1' })
    trackFeature.mockClear()
    await setPassword('open sesame')

    expect(await screen.findByRole('button', { name: 'Password' })).toBeTruthy()
    expect(dashboardWrites.update.mock.calls[0]?.[0]).toMatchObject({ id: 'd4', sharePassword: 'open sesame' })
    expect(sent('isPublic')).toBe(false)
    expect(store.get(dashboardListAtom)?.[1].hasSharePassword).toBe(true)
    expect(trackFeature.mock.calls).toEqual([
      [{ featureId: 'dashboard.share_password', featureName: 'Password of a shared dashboard' }, { change: 'set' }],
    ])
  })

  it('takes a password away with an empty one', async () => {
    dashboardWrites.update.mockResolvedValue({ dashboard: version(1, { shareId: 's1' }) })
    await shareBox({ shareId: 's1', hasSharePassword: true })
    trackFeature.mockClear()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove?' })))

    expect(await screen.findByRole('button', { name: 'Public' })).toBeTruthy()
    expect(sent('sharePassword')).toBe(true)
    expect(dashboardWrites.update.mock.calls[0]?.[0].sharePassword).toBe('')
    expect(trackFeature.mock.lastCall?.[1]).toEqual({ change: 'remove' })
  })

  // It drops a field it doesn't know, and answers as if all went well.
  it('says so when the server is too old to keep a password, since the link stays open to all', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(1)
    onTestFinished(() => error.mockRestore())
    dashboardWrites.update.mockResolvedValue({ dashboard: version(1, { shareId: 's1' }) })
    const store = await shareBox({ shareId: 's1' })
    trackFeature.mockClear()
    await setPassword('open sesame')

    expect(error).toHaveBeenCalledExactlyOnceWith("This server can't put a password on a link yet")
    expect(trackFeature).not.toHaveBeenCalled()
    expect(screen.getByText('Anyone with the link can view this dashboard.')).toBeTruthy()
    // It was saved all the same, and an edit has to begin from that.
    expect(store.get(dashboardListAtom)?.[1].updateTime).toEqual(version(1, {}).updateTime)
  })

  it('leaves the link as it is when the password could not be saved', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(1)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => [error, log].forEach(spy => spy.mockRestore()))
    dashboardWrites.update.mockRejectedValue(new ConnectError('internal error', Code.Internal))
    await shareBox({ shareId: 's1' })
    trackFeature.mockClear()
    await setPassword('open sesame')

    expect(error).toHaveBeenCalledExactlyOnceWith('Failed to update sharing')
    expect(screen.getByLabelText<HTMLInputElement>('Password (optional)').value).toBe('open sesame')
    expect(inspect(log.mock.calls, { depth: 9 })).not.toContain('open sesame')
    expect(trackFeature).not.toHaveBeenCalled()
  })

  it('keeps a granularity picked before the newer version is read', async () => {
    const answer = holdRead()
    await openListed(older)
    fireEvent.click(screen.getByRole('button', { name: /granularity/i }))
    fireEvent.click(await screen.findByText('Month'))
    expect(urlParam('gr')).toBe(`${Granularity.MONTH}`)

    await answer(newer)
    expect(heading()).toBe('Newer')
    expect(urlParam('gr')).toBe(`${Granularity.MONTH}`)
    await waitFor(() => expect(spanDays(queriesFor('signup').at(-1) as QueryRequest)).toBeGreaterThan(20))
  })

  it('leaves a range from the URL cleared once the newer version is read', async () => {
    const answer = holdRead()
    await openListed(older, undefined, ranged)
    fireEvent.click(screen.getByRole('button', { name: /May 2/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Default range' }))
    expect(urlParam('tf')).toBeNull()

    await answer(newer)
    expect(heading()).toBe('Newer')
    expect(urlParam('tf')).toBeNull()
  })

  it('starts an edit over on a newer version while nothing is edited', async () => {
    const answer = holdRead()
    await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    act(() => nameField().focus())
    await answer(newer)
    expect(nameField().textContent).toBe('Newer')

    dashboardWrites.upsert.mockClear().mockResolvedValue({ dashboard: newest })
    rename('Newest')
    await save()
    expect(dashboardWrites.upsert.mock.calls[0]?.[0].expectedUpdateTime).toEqual(newer.updateTime)
    expect(heading()).toBe('Newest')
  })

  it('says at once that a newer version was read under an edit, and keeps the edit', async () => {
    const error = vi.spyOn(toast, 'error')
    const answer = holdRead()
    await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Mine')
    await answer(newer)

    expect(error).toHaveBeenCalledExactlyOnceWith(
      'This dashboard changed since you started editing. Your edits are kept.',
    )
    expect(heading()).toBe('Newer')
    fireEvent.click(screen.getByRole('button', { name: 'Resume anyway' }))
    expect(nameField().textContent).toBe('Mine')
  })

  it('stays under an edit when the read finds it deleted, and goes once the edit ends', async () => {
    let fail = (_: unknown) => {}
    getDashboard.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    await openListed(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Mine')
    await act(async () => fail(new ConnectError('dashboard not found', Code.NotFound)))

    expect(screen.getByText("This dashboard was deleted, so your edits can't be saved")).toBeTruthy()
    expect(nameField().textContent).toBe('Mine')
    fireEvent.click(screen.getAllByRole('button', { name: 'Discard' })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }))
    expect(await screen.findByText('Dashboard not found')).toBeTruthy()
  })

  it('never says not found while it is deleted from here', async () => {
    let fail = (_: unknown) => {}
    getDashboard.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    dashboardWrites.delete.mockReturnValue(new Promise(() => {}))
    await openListed(older, OrgRole.ADMIN)
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete dashboard' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await act(async () => fail(new ConnectError('dashboard not found', Code.NotFound)))
    expect(screen.queryByText('Dashboard not found')).toBeNull()
  })

  it('goes once the read finds it deleted', async () => {
    getDashboard.mockRejectedValue(new ConnectError('dashboard not found', Code.NotFound))
    await openListed(older)
    expect(await screen.findByText('Dashboard not found')).toBeTruthy()
    expect(screen.queryByText('Older')).toBeNull()
  })

  it('stays when the read fails, and says so until a retry works', async () => {
    getDashboard.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await openListed(older)
    const failure = await screen.findByText(FAILED)
    expect(heading()).toBe('Older')

    const answer = holdRead()
    const retry = screen.getByRole('button', { name: 'Retry' })
    fireEvent.click(retry)
    expect(retry.textContent).toBe('Retrying…')
    // A browser takes the focus off a button that has the attribute.
    expect(retry.hasAttribute('disabled')).toBe(false)
    await answer(newer)
    expect(failure.isConnected).toBe(false)
    expect(heading()).toBe('Newer')
  })

  it.each(['before', 'after'])('says nothing of a read that failed %s a save', async when => {
    let fail = (_: unknown) => {}
    getDashboard.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const failRead = () => act(async () => fail(new ConnectError('down', Code.Unavailable)))
    dashboardWrites.upsert.mockResolvedValue({ dashboard: newest })
    await openListed(older, OrgRole.MEMBER)
    if (when === 'before') await failRead()
    expect(screen.queryAllByText(FAILED)).toHaveLength(when === 'before' ? 1 : 0)

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Newest')
    await save()
    if (when === 'after') await failRead()
    expect(heading()).toBe('Newest')
    expect(screen.queryByText(FAILED)).toBeNull()
  })

  // The list a first save starts can hold the dashboard from before its tiles.
  it('waits for the read when its copy has no tiles', async () => {
    const answer = holdRead()
    await openListed(version(0, { tiles: [] }))
    expect(screen.getByRole('status', { name: 'Loading dashboard' })).toBeTruthy()
    await answer(newer)
    expect(heading()).toBe('Newer')
  })
})

describe('a dashboard opened again by its address', () => {
  const signedIn = () => {
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    return store
  }
  const visit = async (answered: Dashboard, role?: OrgRole) => {
    getDashboard.mockResolvedValueOnce({ dashboard: answered })
    open('/dashboards/d4', role, signedIn())
    await screen.findByRole('heading', { name: answered.displayName })
  }
  // A reload, whose read is still out.
  const visitAgain = (role?: OrgRole, store = signedIn()) => {
    cleanup()
    query.mockClear()
    const answer = holdRead()
    open('/dashboards/d4', role, store)
    return answer
  }
  const waitsForRead = () => !!screen.queryByRole('status', { name: 'Loading dashboard' })

  it('draws and queries its tiles at once, and not again when the read finds it unchanged', async () => {
    await visit(older)
    const answer = visitAgain()
    expect(heading()).toBe('Older')
    await waitFor(() => expect(queriesFor('purchase')).toHaveLength(1))

    await answer(clone(DashboardSchema, older))
    await settle()
    expect(query).toHaveBeenCalledTimes(2)
  })

  it('takes a newer version once it is read, and opens on that one next', async () => {
    await visit(older)
    await visitAgain()(newer)
    expect(heading()).toBe('Newer')
    visitAgain()
    expect(heading()).toBe('Newer')
  })

  it('shows a tile once the server can read it, and opens with it next', async () => {
    await visit(partlyRead(older))
    const answer = visitAgain()
    expect(unreadable()).toBe(1)
    await answer(older)
    expect(unreadable()).toBe(0)
    visitAgain()
    expect(unreadable()).toBe(0)
  })

  it('opens on the last save, never on a draft', async () => {
    await visit(older, OrgRole.MEMBER)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    rename('Newest')
    const answer = visitAgain(OrgRole.MEMBER)
    expect(heading()).toBe('Older')

    await answer(older)
    dashboardWrites.upsert.mockResolvedValue({ dashboard: newest })
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await save()
    visitAgain(OrgRole.MEMBER)
    expect(heading()).toBe('Newest')
  })

  it('opens on it again after a read that failed', async () => {
    await visit(older)
    cleanup()
    getDashboard.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    open('/dashboards/d4', undefined, signedIn())
    expect(await screen.findByText(FAILED)).toBeTruthy()
    visitAgain()
    expect(heading()).toBe('Older')
  })

  it('waits for the read once one found it deleted', async () => {
    await visit(older)
    cleanup()
    getDashboard.mockRejectedValueOnce(new ConnectError('dashboard not found', Code.NotFound))
    open('/dashboards/d4', undefined, signedIn())
    expect(await screen.findByText('Dashboard not found')).toBeTruthy()
    visitAgain()
    expect(waitsForRead()).toBe(true)
  })

  it('waits for the read once it is deleted from here', async () => {
    await visit(older)
    dashboardWrites.delete.mockResolvedValue({})
    dashboardWrites.list.mockResolvedValue({ dashboards: [] })
    await signedIn().set(deleteDashboardAtom, 'd4')
    visitAgain()
    expect(waitsForRead()).toBe(true)
  })

  it('waits for the read where the list no longer has it', async () => {
    await visit(older)
    const store = signedIn()
    dashboardWrites.list.mockResolvedValue({ dashboards: [dashboards.d1] })
    await store.set(fetchDashboardsAtom)
    visitAgain(undefined, store)
    expect(waitsForRead()).toBe(true)
  })
})

it("isn't empty with nothing but tiles the server can't read", async () => {
  const read = partlyRead(older)
  read.tiles.length = 1
  getDashboard.mockResolvedValue({ dashboard: read })
  open('/dashboards/d4', OrgRole.MEMBER)
  await waitFor(() => expect(unreadable()).toBe(1))
  expect(screen.queryByText('No tiles yet')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  expect(unreadable()).toBe(1)
})

it.each([
  ['leads to Edit', OrgRole.MEMBER, false, true],
  ['names no Edit to a viewer, who has none,', OrgRole.VIEWER, false, false],
  ['names no Edit while unsaved edits wait', OrgRole.MEMBER, true, false],
])('%s on an empty dashboard', async (_, role, waits, leads) => {
  const empty = version(0, { tiles: [] })
  const store = createStore()
  if (waits) store.set(draftAtomFamily('d4'), { draft: older, viewSnapshot: empty, startedAt: Date.now() })
  getDashboard.mockResolvedValue({ dashboard: empty })
  open('/dashboards/d4', role, store)
  expect(await screen.findByText('No tiles yet')).toBeTruthy()
  expect([
    screen.queryByRole('button', { name: 'Edit' }) !== null,
    screen.queryByText('Click Edit to start adding tiles.') !== null,
  ]).toEqual([leads, leads])
})

it.each([
  ['Unsaved edits', 'started just now.', partlyRead(older)],
  [
    'Dashboard changed since you started',
    'started just now. Saving your edits replaces that change.',
    partlyRead(newer),
  ],
])("says under '%s' that resuming drops an edit to a chart that can't be shown", async (title, started, read) => {
  const draft = clone(DashboardSchema, older)
  draft.tiles[0].viewMode = DashboardTileViewMode.TABLE
  const store = createStore()
  store.set(draftAtomFamily('d4'), { draft, viewSnapshot: older, startedAt: Date.now() })
  getDashboard.mockResolvedValue({ dashboard: read })
  open('/dashboards/d4', OrgRole.MEMBER, store)
  const banner = (await screen.findByText(title)).parentElement
  expect(banner?.textContent).toBe(
    `${title}${started} Resuming drops your edits to charts that can't be shown right now.`,
  )

  fireEvent.click(screen.getByRole('button', { name: 'Resume anyway' }))
  expect(nameField().textContent).toBe('Older')
  expect(unreadable()).toBe(1)
})

it('shows a skeleton on a direct link, and never says not found first', async () => {
  const shown: (string | null)[] = []
  const observer = new MutationObserver(records => {
    for (const { addedNodes } of records) for (const node of addedNodes) shown.push(node.textContent)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  const answer = holdRead()
  open('/dashboards/d1')
  expect(screen.getByRole('status', { name: 'Loading dashboard' })).toBeTruthy()
  await answer(dashboards.d1)
  observer.disconnect()
  expect(shown.join()).toContain('One')
  expect(shown.join()).not.toContain('Dashboard not found')
})

it('says a direct link failed to load, not that its dashboard is gone, when the read fails', async () => {
  getDashboard.mockRejectedValue(new ConnectError('down', Code.Unavailable))
  open('/dashboards/d1')
  expect(await screen.findByText('Failed to load dashboard')).toBeTruthy()
  expect(screen.queryByText('Dashboard not found')).toBeNull()
})

it('keeps a copy newer than a late list answer, and drops one that answer lacks', async () => {
  const store = createStore()
  const at = (id: string, minute: number) =>
    create(DashboardSchema, { id, projectId: 'p1', updateTime: timestampFromDate(new Date(minute * 60_000)) })
  dashboardWrites.list.mockResolvedValue({ dashboards: [at('d1', 1), at('d2', 1), at('d3', 1)] })
  await store.set(fetchDashboardsAtom)
  let answer = (_: unknown) => {}
  dashboardWrites.list.mockReturnValue(new Promise(resolve => (answer = resolve)))
  const listing = store.set(fetchDashboardsAtom)
  getDashboard.mockResolvedValue({ dashboard: at('d1', 3) })
  await store.set(fetchDashboardAtom, 'd1')
  answer({ dashboards: [at('d1', 1), at('d2', 2)] })
  await listing
  expect(store.get(dashboardListAtom)).toEqual([at('d1', 3), at('d2', 2)])
})

// A late answer would otherwise bring back a deleted one.
it('never adds a dashboard the list does not have', async () => {
  const store = createStore()
  const d1 = Object.assign(clone(DashboardSchema, dashboards.d1), { projectId: 'p1' })
  dashboardWrites.list.mockResolvedValue({ dashboards: [d1] })
  await store.set(fetchDashboardsAtom)
  getDashboard.mockResolvedValue({
    dashboard: create(DashboardSchema, { id: 'd4', projectId: 'p1', updateTime: timestampFromDate(new Date()) }),
  })
  await store.set(fetchDashboardAtom, 'd4')
  expect(store.get(dashboardListAtom)).toEqual([d1])
})

it('reads its notes over the saved default range', async () => {
  open('/dashboards/d3')

  await waitFor(() => expect(list).toHaveBeenCalled())
  const { startTime, endTime } = list.mock.calls[0][0]
  const days = (timestampDate(endTime).getTime() - timestampDate(startTime).getTime()) / 86_400_000
  expect(days).toBeGreaterThan(28)
})

// Each tile reads its own notes, over the window it draws.
it('draws the notes read over the window its tile queried', async () => {
  list.mockResolvedValue(
    create(ListResponseSchema, { annotations: [create(AnnotationSchema, { id: 'n1', text: 'Deploy' })] }),
  )
  open('/dashboards/d3')

  expect(await screen.findByText('Deploy')).toBeTruthy()
  // The notes may land before the tile's query is sent, so wait for the query itself.
  await waitFor(() => expect(queriesFor('visit')).toHaveLength(1))
  const queried = queriesFor('visit')[0].timeRange
  const { startTime, endTime } = list.mock.calls[0][0]
  expect(startTime).toEqual(queried?.from)
  expect(endTime).toEqual(queried?.to)
})

it('reads its notes once for tiles over one window', async () => {
  open('/dashboards/d4')

  await waitFor(() => expect(queriesFor('purchase').length).toBeGreaterThan(0))
  await waitFor(() => expect(list).toHaveBeenCalled())
  await settle()
  expect(list).toHaveBeenCalledTimes(1)
})

it('prints the notes of its charts under them', async () => {
  const store = open('/dashboards/d3')
  await waitFor(() => expect(list).toHaveBeenCalled())
  act(() => store.set(drawnNotesAtom, [[create(AnnotationSchema, { id: 'n1', text: 'Deploy' })]]))
  expect((await screen.findByRole('heading', { name: 'Notes' })).parentElement?.textContent).toContain('Deploy')
})

describe('a zoom in to one of its charts', () => {
  const zoom = () => screen.queryByRole('button', { name: 'Zoom in' })
  const queried = (kind: string) => {
    const { timeRange } = queriesFor(kind).at(-1) ?? {}
    return timeRange?.from && timeRange.to && { from: timestampDate(timeRange.from), to: timestampDate(timeRange.to) }
  }

  it('is the range of every tile from then on', async () => {
    open('/dashboards/d4')
    const [button] = await screen.findAllByRole('button', { name: 'Zoom in' })
    fireEvent.click(button)

    await waitFor(() => expect([queried('signup'), queried('purchase')]).toEqual([DRAGGED, DRAGGED]))
    expect(urlParam('tf')).toBe(`${DRAGGED.from.getTime()}`)
  })

  // Each of its tiles then has a range of its own, and no one of them is the page's to change.
  it('is not on offer while the dashboard has no range', async () => {
    open('/dashboards/d1')
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    expect(zoom()).toBeNull()
  })

  // There the header has the default range in place of the picker, so nothing would lead back out.
  it('is not on offer while the dashboard is edited', async () => {
    open('/dashboards/d3', OrgRole.MEMBER)
    expect(await screen.findByRole('button', { name: 'Zoom in' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(zoom()).toBeNull())
  })
})

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

const maxAgesFor = (kind: string) =>
  queriesFor(kind).map(request => (request.maxAge ? durationMs(request.maxAge) : undefined))
const ranMinutesAgo = (minutes: number) =>
  create(QueryResponseSchema, { computedAt: timestampFromDate(new Date(Date.now() - minutes * 60_000)) })
// The tile's own line, not the board's: in view, not waiting for a hover.
const tileAgeShown = () =>
  screen
    .queryAllByText(/^(Updating…|Updated .+)$/)
    .filter(node => node.closest('.group') && !node.closest('.hidden'))
    .map(node => node.textContent)

// Noon in the project's zone, so how old an answer is depends on its granularity alone, not on the change of day.
const atNoon = () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-18T12:00:00Z'))
}

describe('dashboard stored answers', () => {
  afterEach(() => vi.useRealTimers())

  it('shows an old answer, saying it is updating, while it asks again for one at most an hour old', async () => {
    atNoon()
    let answerAgain = (_: unknown) => {}
    query.mockImplementation((request: QueryRequest) =>
      request.maxAge && durationMs(request.maxAge) === DAY_MS
        ? Promise.resolve(ranMinutesAgo(180))
        : new Promise(resolve => {
            answerAgain = resolve
          }),
    )
    open('/dashboards/d3')
    await waitFor(() => expect(tileAgeShown()).toEqual(['Updating…']))
    expect(maxAgesFor('visit')).toEqual([DAY_MS, HOUR_MS])
    await act(async () => answerAgain(ranMinutesAgo(0)))
    expect(tileAgeShown()).toEqual([])
  })

  it('keeps an old answer up, with its age in view, when asking again fails', async () => {
    atNoon()
    query.mockImplementation(async (request: QueryRequest) => {
      if (request.maxAge && durationMs(request.maxAge) === DAY_MS) return ranMinutesAgo(180)
      throw new ConnectError('down', Code.Unavailable)
    })
    open('/dashboards/d3')
    await waitFor(() => expect(maxAgesFor('visit')).toEqual([DAY_MS, HOUR_MS]))
    await settle()
    expect(tileAgeShown()).toEqual(['Updated 3h ago'])
  })

  // The first Refresh comes in the minute the board opened, on the same window, so only the count of Refreshes runs it.
  it.each([
    ['its own range', 'd3', 'visit'],
    ['no default range', 'd1', 'signup'],
  ])('runs every tile again from Refresh on a board with %s, over a window moved to now', async (_, id, kind) => {
    atNoon()
    query.mockImplementation(async () => ranMinutesAgo(0))
    open(`/dashboards/${id}`)
    await waitFor(() => expect(maxAgesFor(kind)).toEqual([DAY_MS]))
    fireEvent.click(screen.getByLabelText('Refresh dashboard'))
    await waitFor(() => expect(maxAgesFor(kind)).toEqual([DAY_MS, 0]))
    vi.setSystemTime(new Date('2026-12-18T12:10:00Z'))
    fireEvent.click(screen.getByLabelText('Refresh dashboard'))
    await waitFor(() => expect(maxAgesFor(kind)).toEqual([DAY_MS, 0, 0]))
    const { timeRange } = queriesFor(kind)[2]
    expect(timeRange?.to && timestampDate(timeRange.to)).toEqual(new Date('2026-12-18T12:10:00Z'))
  })

  it("shows the oldest tile's time beside Refresh", async () => {
    atNoon()
    query.mockImplementation(async (request: QueryRequest) =>
      ranMinutesAgo(request.spec?.events[0]?.event?.kind === 'signup' ? 40 : 5),
    )
    open('/dashboards/d4')
    const refresh = await screen.findByLabelText('Refresh dashboard')
    await waitFor(() => expect(refresh.parentElement?.textContent).toContain('Updated 40m ago'))
  })

  it("leaves the dashboard's own range out of the URL", async () => {
    open('/dashboards/d3')
    await waitFor(() => expect(queriesFor('visit').length).toBeGreaterThan(0))
    expect(window.location.search).not.toContain('tf=')
  })
})

describe('a short range on a dashboard by week or month', () => {
  // A number of people is an average of its bars, so it keeps them while the others go by day.
  const TILES = ['signup', 'purchase', 'visit']
  const numberTile = (id: string, kind: string, aggregation: AggregationType) => ({
    ...insightTile(id, kind),
    viewMode: DashboardTileViewMode.KPI,
    content: {
      case: 'insight' as const,
      value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind }, aggregation }] } },
    },
  })
  const boardBy = (defaultGranularity: Granularity, fields: MessageInitShape<typeof DashboardSchema> = {}) => {
    const board = create(DashboardSchema, {
      id: 'd5',
      displayName: 'Five',
      defaultTimeRange: TimeRangePreset.LAST_90_DAYS,
      defaultGranularity,
      tiles: [
        insightTile('t6', 'signup'),
        numberTile('t7', 'purchase', AggregationType.TOTAL),
        numberTile('t8', 'visit', AggregationType.UNIQUE_USERS),
      ],
      ...fields,
    })
    getDashboard.mockResolvedValue({ dashboard: board })
    return board
  }

  const named = (label: string) => ({ name: new RegExp(`^${label}`) })
  const chip = (label: string) => screen.getByRole('button', named(label))
  const pick = async (label: string, option: string) => {
    fireEvent.click(await screen.findByRole('button', named(label)))
    const popup = await screen.findByRole('dialog')
    await act(async () => fireEvent.click(within(popup).getByText(option)))
  }
  const from = ({ timeRange }: QueryRequest) =>
    timeRange?.from && timestampDate(timeRange.from).toISOString().slice(0, 10)
  const by = (request: QueryRequest) => `${Granularity[request.granularity]} from ${from(request)}`
  // How each tile asked last.
  const drawn = () =>
    TILES.map(kind => {
      const last = queriesFor(kind).at(-1)
      return last && by(last)
    })
  const expectDrawn = (...expected: string[]) => waitFor(() => expect(drawn()).toEqual(expected))
  const expectAll = (expected: string) => expectDrawn(expected, expected, expected)
  const between = (first: number, last: number) => `tf=${first}&tt=${last}`
  const updatedAt = (minute: number) => timestampFromDate(new Date(Date.UTC(2026, 11, 18, 9, minute)))

  // A Friday.
  beforeEach(atNoon)
  afterEach(() => vi.useRealTimers())

  it.each([
    [Granularity.WEEK, 'WEEK from 2026-09-14', 'WEEK from 2026-12-14'],
    [Granularity.MONTH, 'MONTH from 2026-09-01', 'MONTH from 2026-12-01'],
  ])('goes by day, but for a tile whose number is an average of its bars (%i)', async (granularity, before, kept) => {
    boardBy(granularity)
    open('/dashboards/d5')
    await expectAll(before)
    await pick('time', 'Yesterday')
    await expectDrawn('DAY from 2026-12-17', 'DAY from 2026-12-17', kept)
  })

  it('says so in its header, and keeps it out of the address', async () => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    expect(chip('granularity').textContent).toBe('granularityWeek')
    await pick('time', 'Last week')
    expect(chip('granularity').textContent).toBe('granularityDay')
    expect(urlParam('tf')).toBe(`${Date.UTC(2026, 11, 7)}`)
    expect(urlParam('gr')).toBeNull()
  })

  it.each([
    ['at once', async () => {}],
    [
      'after a reload',
      async () => {
        cleanup()
        load()
      },
    ],
    [
      'from a copied link',
      async () => {
        const link = window.location.pathname + window.location.search
        cleanup()
        open(link)
      },
    ],
  ])('goes back to its own weeks with a longer range, %s', async (_, meanwhile) => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'Last week')
    await expectDrawn('DAY from 2026-12-07', 'DAY from 2026-12-07', 'WEEK from 2026-12-07')
    query.mockClear()
    await meanwhile()
    await pick('time', 'Last 6 months')
    await expectAll('WEEK from 2026-06-15')
    expect(chip('granularity').textContent).toBe('granularityWeek')
    expect(urlParam('gr')).toBeNull()
  })

  it.each([
    [
      'a link',
      async (search: string) => {
        boardBy(Granularity.WEEK)
        open(`/dashboards/d5${search}`)
      },
    ],
    ['the list', (search: string) => openListed(boardBy(Granularity.WEEK), undefined, search)],
  ])('opens by day from %s with a short range in its address, and asks once for each tile', async (_, openIt) => {
    await openIt(`?${between(Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14) - 1)}`)
    await expectDrawn('DAY from 2026-12-07', 'DAY from 2026-12-07', 'WEEK from 2026-12-07')
    await settle()
    expect(query).toHaveBeenCalledTimes(3)
  })

  it('opens by its own months from an address with a longer range', async () => {
    boardBy(Granularity.MONTH)
    open(`/dashboards/d5?${between(Date.UTC(2026, 8, 1), Date.UTC(2026, 11, 1) - 1)}`)
    await expectAll('MONTH from 2026-09-01')
  })

  it('stays by week on a short range that it was saved with', async () => {
    boardBy(Granularity.WEEK, { defaultTimeRange: TimeRangePreset.LAST_7_DAYS })
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-12-07')
    expect(chip('granularity').textContent).toBe('granularityWeek')
  })

  it('has every tile by the granularity that somebody picks, also once it is loaded again', async () => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'Yesterday')
    await pick('granularity', 'Week')
    await expectAll('WEEK from 2026-12-14')
    expect(urlParam('gr')).toBe(`${Granularity.WEEK}`)

    query.mockClear()
    cleanup()
    load()
    await expectAll('WEEK from 2026-12-14')
    await pick('granularity', 'Day')
    await expectAll('DAY from 2026-12-17')
    await pick('time', 'Last 3 months')
    await expectAll('DAY from 2026-09-19')
  })

  it('has every tile by day once somebody picks the Day that it already says', async () => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'Yesterday')
    await pick('granularity', 'Day')
    await expectAll('DAY from 2026-12-17')
    expect(urlParam('gr')).toBe(`${Granularity.DAY}`)
  })

  // By week anyway, the 30 days say nothing of what was picked.
  it('has every tile by the Week that somebody picked also after a longer range', async () => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'Yesterday')
    await pick('granularity', 'Week')
    await expectAll('WEEK from 2026-12-14')
    await pick('time', 'Last 30 days')
    await expectAll('WEEK from 2026-11-16')
    await pick('time', 'Yesterday')
    await expectAll('WEEK from 2026-12-14')
    expect(chip('granularity').textContent).toBe('granularityWeek')
  })

  it('has it in the address too, and after a newer version of the dashboard is read', async () => {
    const answer = holdRead()
    await openListed(boardBy(Granularity.WEEK, { updateTime: updatedAt(0) }))
    await pick('granularity', 'Week')
    expect(urlParam('gr')).toBe(`${Granularity.WEEK}`)
    await answer(boardBy(Granularity.WEEK, { updateTime: updatedAt(1) }))
    await pick('time', 'Yesterday')
    await expectAll('WEEK from 2026-12-14')
  })

  // With February 29 among them, 12 months are too long to go by day. Nobody picked their weeks.
  it('goes by day again after a range that was too long for the Day that somebody picked', async () => {
    vi.setSystemTime(new Date('2028-12-18T12:00:00Z'))
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2028-09-18')
    await pick('time', 'Yesterday')
    await pick('granularity', 'Day')
    await expectAll('DAY from 2028-12-17')
    await pick('time', 'Last 12 months')
    await expectAll('WEEK from 2027-12-13')
    await pick('time', 'Yesterday')
    await expectDrawn('DAY from 2028-12-17', 'DAY from 2028-12-17', 'WEEK from 2028-12-11')
  })

  it('says Week where each of its tiles keeps its weeks', async () => {
    boardBy(Granularity.WEEK, { tiles: [numberTile('t8', 'visit', AggregationType.UNIQUE_USERS)] })
    open('/dashboards/d5')
    await waitFor(() => expect(queriesFor('visit').map(by)).toEqual(['WEEK from 2026-09-14']))
    await pick('time', 'Last week')
    await waitFor(() => expect(queriesFor('visit').map(by).at(-1)).toBe('WEEK from 2026-12-07'))
    expect(chip('granularity').textContent).toBe('granularityWeek')
  })

  // An address had the granularity of its dashboard too once, whether anybody had picked one or not.
  it('goes by day for the next short range where its address has its own granularity', async () => {
    boardBy(Granularity.WEEK)
    open(`/dashboards/d5?gr=${Granularity.WEEK}`)
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'Yesterday')
    await expectDrawn('DAY from 2026-12-17', 'DAY from 2026-12-17', 'WEEK from 2026-12-14')
  })

  // Its dashboard may never be read, and then it is loaded again.
  it('keeps the granularity of a link in its address until its dashboard is read, and after that', async () => {
    const answer = holdRead()
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14) - 1)}&gr=${Granularity.DAY}`)
    await settle()
    expect(urlParam('gr')).toBe(`${Granularity.DAY}`)
    await answer(boardBy(Granularity.MONTH))
    await expectAll('DAY from 2026-12-07')
    expect(urlParam('gr')).toBe(`${Granularity.DAY}`)
  })

  // The dashboard went from weeks to days since this browser's copy of it, and somebody picked weeks there after that.
  it('has the granularity of a link, though its copy from before had the same for its own', async () => {
    const answer = holdRead()
    await openListed(boardBy(Granularity.WEEK, { updateTime: updatedAt(0) }), undefined, `?gr=${Granularity.WEEK}`)
    await expectAll('WEEK from 2026-09-14')
    await answer(boardBy(Granularity.DAY, { updateTime: updatedAt(1) }))
    await settle()
    await expectAll('WEEK from 2026-09-14')
    expect(urlParam('gr')).toBe(`${Granularity.WEEK}`)
  })

  it('takes its own granularity again after a range that it was too fine for', async () => {
    boardBy(Granularity.DAY)
    open(`/dashboards/d5?${between(Date.UTC(2024, 11, 2), Date.UTC(2026, 11, 14) - 1)}`)
    await expectAll('WEEK from 2024-12-02')
    await pick('time', 'Last 30 days')
    await expectAll('DAY from 2026-11-18')
  })

  it('goes by day for the part of a chart that somebody zooms in to', async () => {
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Zoom in' }))[0])
    await expectDrawn('DAY from 2026-05-02', 'DAY from 2026-05-02', 'WEEK from 2026-04-27')
  })

  const refresh = () => fireEvent.click(screen.getByLabelText('Refresh dashboard'))

  it('asks for the same again on Refresh, and by week from the day that this month has three of them', async () => {
    vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
    boardBy(Granularity.WEEK)
    open('/dashboards/d5')
    await expectAll('WEEK from 2026-09-14')
    await pick('time', 'This month')
    await expectDrawn('DAY from 2026-12-01', 'DAY from 2026-12-01', 'WEEK from 2026-11-30')

    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
    query.mockClear()
    refresh()
    await expectDrawn('DAY from 2026-12-01', 'DAY from 2026-12-01', 'WEEK from 2026-11-30')
    expect(TILES.map(maxAgesFor)).toEqual([[0], [0], [0]])

    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'))
    refresh()
    await expectAll('WEEK from 2026-11-30')
  })

  it("keeps a tile's own bars on a Refresh of that tile", async () => {
    boardBy(Granularity.WEEK)
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 17), Date.UTC(2026, 11, 18) - 1)}`)
    await expectDrawn('DAY from 2026-12-17', 'DAY from 2026-12-17', 'WEEK from 2026-12-14')
    for (const [tile, kind] of [
      [0, 'signup'],
      [2, 'visit'],
    ] as const) {
      const [before] = queriesFor(kind)
      fireEvent.click(screen.getAllByRole('button', { name: 'Tile menu' })[tile])
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Refresh this tile' }))
      await waitFor(() => expect(maxAgesFor(kind)).toEqual([DAY_MS, 0]))
      expect(queriesFor(kind).map(by)).toEqual([by(before), by(before)])
    }
  })

  // By day an answer is old after an hour, by week after six.
  it('shows the oldest answer of both in its header, and asks again by what each tile is drawn by', async () => {
    query.mockImplementation(async ({ granularity, maxAge }: QueryRequest) => {
      if (granularity === Granularity.WEEK) return ranMinutesAgo(300)
      return ranMinutesAgo(maxAge && durationMs(maxAge) === DAY_MS ? 120 : 40)
    })
    boardBy(Granularity.WEEK)
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 14), Date.UTC(2026, 11, 18, 12))}`)
    await waitFor(() => expect(TILES.map(maxAgesFor)).toEqual([[DAY_MS, HOUR_MS], [DAY_MS, HOUR_MS], [DAY_MS]]))
    const header = screen.getByLabelText('Refresh dashboard').parentElement
    await waitFor(() => expect(header?.textContent).toContain('Updated 5h ago'))
  })

  it('compares each tile with as long a time before its own', async () => {
    const board = boardBy(Granularity.WEEK)
    for (const tile of board.tiles) tile.compare = ComparePeriod.PRIOR
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 17), Date.UTC(2026, 11, 18) - 1)}`)
    await waitFor(() =>
      expect(TILES.map(kind => queriesFor(kind).map(by).sort())).toEqual([
        ['DAY from 2026-12-16', 'DAY from 2026-12-17'],
        ['DAY from 2026-12-16', 'DAY from 2026-12-17'],
        ['WEEK from 2026-12-07', 'WEEK from 2026-12-14'],
      ]),
    )
  })

  // One that is picked keeps the tile by week, so the days on screen must not be what it is offered in.
  it("offers averages of its own weeks in a tile's settings", async () => {
    boardBy(Granularity.WEEK)
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14) - 1)}`, OrgRole.MEMBER)
    await expectDrawn('DAY from 2026-12-07', 'DAY from 2026-12-07', 'WEEK from 2026-12-07')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.mouseDown(document.querySelector('[data-tile-stack-item] > div') as HTMLElement)
    const settings = within(await screen.findByLabelText('Tile settings'))
    fireEvent.click(settings.getByRole('button', { name: '4-week average' }))
    await expectDrawn('WEEK from 2026-12-07', 'DAY from 2026-12-07', 'WEEK from 2026-12-07')
  })

  // Until it can be read again, the number stays that of the version before it, over the same bars.
  it.each([
    ['weeks', ['B', 'A'], 'WEEK', 'B /', 'A * 2', 'DAY'],
    ['days', ['A'], 'DAY', 'A /', 'A / B', 'WEEK'],
  ])("keeps a number's %s while somebody types its formula", async (_, expressions, before, half, whole, after) => {
    const events = [
      { event: { kind: 'purchase' }, aggregation: AggregationType.TOTAL, hidden: true },
      { event: { kind: 'visit' }, aggregation: AggregationType.UNIQUE_USERS, hidden: true },
    ]
    const formulas = expressions.map(expression => ({ expression }))
    const number = {
      ...insightTile('t9', ''),
      viewMode: DashboardTileViewMode.KPI,
      content: { case: 'insight' as const, value: { spec: { insightType: InsightType.TRENDS, events, formulas } } },
    }
    boardBy(Granularity.WEEK, { tiles: [number] })
    const asked = () => queriesFor('purchase').map(by)
    open(`/dashboards/d5?${between(Date.UTC(2026, 11, 7), Date.UTC(2026, 11, 14) - 1)}`, OrgRole.MEMBER)
    await waitFor(() => expect(asked()).toEqual([`${before} from 2026-12-07`]))

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.mouseDown(document.querySelector('[data-tile-stack-item] > div') as HTMLElement)
    const settings = within(await screen.findByLabelText('Tile settings'))
    const type = (value: string) =>
      fireEvent.change(settings.getAllByRole('textbox', { name: 'Formula' })[0], { target: { value } })
    // The first change writes the whole query as the settings have it, which asks once more.
    type(`${expressions[0]} * 1`)
    await settle()
    expect(asked().at(-1)).toBe(`${before} from 2026-12-07`)
    query.mockClear()
    type(half)
    await settle()
    expect(asked()).toEqual([])
    type(whole)
    await waitFor(() => expect(asked()).toEqual([`${after} from 2026-12-07`]))
  })
})

describe('a tile further down than the page has scrolled', () => {
  beforeEach(watchScreen)
  // The board's tiles, from the top.
  const openTiles = async () => {
    open('/dashboards/d4')
    await waitFor(() => expect(ScreenObserver.watching.size).toBe(2))
    return [...ScreenObserver.watching]
  }

  it('asks for nothing until the page is near it', async () => {
    const [first, second] = await openTiles()
    await settle()
    expect(query).not.toHaveBeenCalled()

    first.report(true)
    await waitFor(() => expect(queriesFor('signup')).toHaveLength(1))
    second.report(false)
    await settle()
    expect(queriesFor('purchase')).toHaveLength(0)

    second.report(true)
    await waitFor(() => expect(queriesFor('purchase')).toHaveLength(1))
    expect(queriesFor('signup')).toHaveLength(1)
  })

  it('takes no stored answer once it is near, after a Refresh that came before', async () => {
    const [first, second] = await openTiles()
    first.report(true)
    await waitFor(() => expect(maxAgesFor('signup')).toEqual([DAY_MS]))
    fireEvent.click(screen.getByLabelText('Refresh dashboard'))
    await waitFor(() => expect(maxAgesFor('signup')).toEqual([DAY_MS, 0]))

    second.report(true)
    await waitFor(() => expect(maxAgesFor('purchase')).toEqual([0]))
  })

  // The note opens on the first chart to read it, wherever that is, and its numbers need that chart's answer.
  it('asks at once where the page opens with a note', async () => {
    open(`/dashboards/d4?note=${'n'.repeat(20)}`)
    await waitFor(() => expect(queriesFor('purchase')).toHaveLength(1))
    expect(queriesFor('signup')).toHaveLength(1)
  })
})

describe('filter schemas', () => {
  it('asks for none while the board is viewed', async () => {
    open('/dashboards/d1')
    await waitFor(() => expect(queriesFor('signup').length).toBeGreaterThan(0))
    await act(async () => {})
    expect(getFilterSchema).not.toHaveBeenCalled()
  })

  it("asks for each once however often a tile's settings open", async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    for (let i = 0; i < 2; i++) {
      fireEvent.mouseDown(document.querySelector('[data-tile-stack-item] > div') as HTMLElement)
      await screen.findByLabelText('Tile settings')
      await act(async () => {})
      fireEvent.click(screen.getByLabelText('Close tile settings'))
      await waitFor(() => expect(screen.queryByLabelText('Tile settings')).toBeNull())
    }
    expect(getFilterSchema.mock.calls.map(([request]) => request.eventKind).sort()).toEqual(['', 'signup'])
  })
})

// As a reload leaves one, by its last step while its events were still read.
it('waits for the step of a split in a resumed draft, and then asks by it', async () => {
  const SENT: Record<string, string[]> = { added_to_cart: [], payment_started: ['method'], order_paid: ['method'] }
  let read = () => {}
  const late = new Promise<void>(resolve => (read = resolve))
  getFilterSchema.mockImplementation(async ({ eventKind }) => {
    await late
    return create(GetFilterSchemaResponseSchema, {
      events: Object.keys(SENT).map(name => ({ name, count: 5n })),
      customPropertyKeys: SENT[eventKind]?.map(name => ({ name, count: 5n })),
    })
  })
  const draft = clone(DashboardSchema, dashboards.d1)
  draft.tiles[0].content = {
    case: 'insight',
    value: create(InsightTileContentSchema, {
      spec: {
        insightType: InsightType.FUNNEL,
        events: Object.keys(SENT).map(kind => ({ event: { kind } })),
        breakdowns: [{ property: 'method' }],
        breakdownStep: 3,
      },
    }),
  }
  const store = createStore()
  store.set(draftAtomFamily('d1'), { draft, viewSnapshot: dashboards.d1, startedAt: Date.now() })
  open('/dashboards/d1', OrgRole.MEMBER, store)
  fireEvent.click(await screen.findByRole('button', { name: 'Resume' }))
  await settle()
  expect(screen.queryByText('Nothing comes after the last step to compare.')).toBeNull()
  expect(screen.getByText('Waits for its chart')).toBeTruthy()
  expect(queriesFor('added_to_cart')).toEqual([])

  await act(async () => read())
  await waitFor(() => expect(queriesFor('added_to_cart')).toHaveLength(1))
  expect(queriesFor('added_to_cart')[0].spec?.breakdownStep).toBe(2)
})

describe('an edit to the board', () => {
  it('draws no tile again', async () => {
    open('/dashboards/d4', OrgRole.MEMBER)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(getFilterSchema).toHaveBeenCalled())
    await act(async () => {})
    expect(nameField().textContent).toBe('Four')
    const drawn = tileDraws.count
    rename('Fourth')
    expect(localStorage.getItem('pug:dashboard-draft:d4')).toContain('Fourth')
    expect(tileDraws.count).toBe(drawn)
  })
})

// It can only stick once the page has scrolled past where it stands: after the header, it would cover the first tile.
it("shows its edit bar from above the header once the header's own is out of view", async () => {
  watchScreen()
  open('/dashboards/d1', OrgRole.MEMBER)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  for (const observer of ScreenObserver.watching) observer.report(false)
  const [floating, inHeader] = screen.getAllByRole('button', { name: 'Save' })
  expect(floating.compareDocumentPosition(nameField())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  expect(inHeader.compareDocumentPosition(nameField())).toBe(Node.DOCUMENT_POSITION_PRECEDING)
})

// Edit starts over from the dashboard, so beside a kept draft it would throw the draft away.
it('offers only Resume and Discard while a draft is kept', async () => {
  open('/dashboards/d1', OrgRole.MEMBER)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  await act(async () => {})
  rename('Kept')
  cleanup()

  open('/dashboards/d1', OrgRole.MEMBER)
  expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
})

it('fills an empty dashboard from a template', async () => {
  getDashboard.mockResolvedValue({
    dashboard: create(DashboardSchema, { id: 'd5', displayName: 'Untitled dashboard' }),
  })
  getFilterSchema.mockResolvedValue(
    create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: 10n }] }),
  )
  open('/dashboards/d5', OrgRole.MEMBER)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  fireEvent.click(await screen.findByRole('button', { name: /^Product overview/ }))
  await waitFor(() => expect(document.querySelectorAll('[data-tile-stack-item]')).toHaveLength(3))
  expect(nameField().textContent).toBe('Product overview')
})

describe('copying and pasting', () => {
  let clipboard = ''
  const success = vi.fn()
  const failure = vi.fn()
  beforeEach(() => {
    clipboard = ''
    vi.stubGlobal('navigator', {
      ...window.navigator,
      userAgent: window.navigator.userAgent,
      clipboard: { writeText: async (text: string) => void (clipboard = text) },
    })
    vi.spyOn(toast, 'success').mockImplementation(success.mockReset())
    vi.spyOn(toast, 'error').mockImplementation(failure.mockReset())
  })

  // Whether the browser is left to paste it too.
  const paste = async (text: string, target: Element = document.body) => {
    const [left] = await act(async () => {
      const isLeft = fireEvent.paste(target, { clipboardData: { getData: () => text } })
      await new Promise(resolve => setTimeout(resolve, 20))
      return [isLeft]
    })
    return left
  }
  const elsewhere = (text: string) => text.replace('"projectId": "p1"', '"projectId": "p2"')
  const menuItem = async (menu: string, name: string) => {
    fireEvent.click(await screen.findByRole('button', { name: menu }))
    await clickFound(screen.findByRole('menuitem', { name }))
  }
  const drawn = () => document.querySelectorAll('[data-tile-stack-item]').length
  const events = (...names: string[]) =>
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name, count: 1n })) }),
    )
  // The board being edited, with its one tile copied.
  const edit = async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    await act(async () => {})
  }
  const select = async () => {
    fireEvent.mouseDown(document.querySelector('[data-tile-stack-item] > div') as HTMLElement)
    await screen.findByLabelText('Tile settings')
  }
  const holdSave = () => {
    let answer = (_: unknown) => {}
    dashboardWrites.upsert.mockReset().mockReturnValue(new Promise(resolve => (answer = resolve)))
    return () => act(async () => answer({ dashboard: dashboards.d1 }))
  }
  const sentKinds = () => {
    const { tiles } = dashboardWrites.upsert.mock.calls[0][0] as Dashboard
    return tiles.map(({ content }) => content.case === 'insight' && content.value.spec?.events[0]?.event?.kind)
  }

  it('pastes a tile of this project right in, and asks for no names', async () => {
    events('order_paid')
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    expect(success).toHaveBeenCalledWith('Copied Untitled tile', {
      description: 'Press Ctrl+V on any dashboard to paste it.',
    })
    expect(drawn()).toBe(1)
    await paste(clipboard)
    expect(drawn()).toBe(2)
    expect(screen.getAllByRole('button', { name: 'Save' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('form')).toBeNull()
  })

  // It is in the storage, and this tab hears of it a moment later.
  it('pastes nothing over what another tab has just changed, and says why', async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    const draft = { ...dashboards.d1, displayName: 'Unsaved' }
    createStore().set(draftAtomFamily('d1'), { draft, viewSnapshot: dashboards.d1, startedAt: 1 })
    await paste(clipboard)
    expect(failure).toHaveBeenCalledExactlyOnceWith('Resume or discard your unsaved edits first.')
    expect(drawn()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(nameField().textContent).toBe('Unsaved')
  })

  it('copies the dashboard as it is on screen, unsaved edits included', async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    await paste(clipboard)
    await menuItem('More actions', 'Copy dashboard')
    expect(JSON.parse(clipboard).dashboard.tiles).toHaveLength(2)
  })

  it("asks what to use for the names this project doesn't have, and pastes with those", async () => {
    events('page_view', 'sign-up', 'order_paid')
    open('/dashboards/d4', OrgRole.MEMBER)
    await menuItem('More actions', 'Copy dashboard')
    await paste(elsewhere(clipboard))

    const form = within(screen.getByRole('form', { name: 'Paste 2 tiles' }))
    expect(form.getByText(/^2 names used here aren't in this project\./)).toBeTruthy()
    expect(form.getAllByRole('rowheader').map(head => head.textContent)).toEqual(['signup', 'purchase'])
    expect(drawn()).toBe(2)
    // The one written almost the same is picked already.
    expect(form.getByRole('button', { name: /^signup event sign-up$/ })).toBeTruthy()
    fireEvent.click(form.getByRole('button', { name: /^purchase event Keep the name$/ }))
    fireEvent.click(await screen.findByRole('option', { name: /order_paid/ }))
    expect(drawn()).toBe(2)

    await act(async () => fireEvent.click(form.getByRole('button', { name: 'Paste' })))
    expect(drawn()).toBe(4)
    expect(screen.queryByRole('form')).toBeNull()
    dashboardWrites.upsert.mockReset().mockResolvedValue({ dashboard: dashboards.d4 })
    await save()
    expect(sentKinds()).toEqual(['signup', 'purchase', 'sign-up', 'order_paid'])
  })

  it('goes back to a name of the charts, and pastes with it', async () => {
    events('sign-up')
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    await paste(elsewhere(clipboard))
    fireEvent.click(screen.getByRole('button', { name: 'Keep signup' }))
    expect(screen.getByRole('button', { name: /^signup event Keep the name$/ })).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })))
    dashboardWrites.upsert.mockReset().mockResolvedValue({ dashboard: dashboards.d1 })
    await save()
    expect(sentKinds()).toEqual(['signup', 'signup'])
  })

  it('pastes with the bots that a saved event needs, where one is picked', async () => {
    events('signup')
    savedEventsRPC.list.mockResolvedValueOnce(create(SavedEventsSchema, { savedEvents: [READ_BY_AI] }))
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    await paste(elsewhere(clipboard).replaceAll('"signup"', `"${SIGNED_UP_KIND}"`))
    fireEvent.click(screen.getByRole('button', { name: /Pick an event$/ }))
    fireEvent.click(await screen.findByRole('option', { name: /^Read by an assistant/ }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })))
    dashboardWrites.upsert.mockReset().mockResolvedValue({ dashboard: dashboards.d1 })
    await save()
    expect(sentKinds()).toEqual(['signup', READ_BY_AI_KIND])
    const { tiles } = dashboardWrites.upsert.mock.calls[0][0] as Dashboard
    expect(tiles[1]?.content.value).toMatchObject({ spec: { includeBots: true } })
  })

  it('closes on Escape, but from an open picker only the picker', async () => {
    events('order_paid')
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('Tile menu', 'Copy tile')
    await paste(elsewhere(clipboard))
    fireEvent.click(screen.getByRole('button', { name: /^signup event/ }))
    const search = await screen.findByRole('combobox')
    await act(async () => void fireEvent.keyDown(search, { key: 'Escape' }))
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    fireEvent.keyDown(screen.getByRole('form'), { key: 'Escape' })
    expect(screen.queryByRole('form')).toBeNull()
    expect(drawn()).toBe(1)
  })

  it('leaves the selected tile alone, whatever key is pressed while it asks', async () => {
    events('order_paid')
    await edit()
    await select()
    await paste(elsewhere(clipboard))
    const form = screen.getByRole('form')
    expect(document.activeElement).toBe(form)
    fireEvent.keyDown(form, { key: 'Delete' })
    fireEvent.keyDown(form, { key: 'd', ctrlKey: true })
    expect(drawn()).toBe(1)
    fireEvent.keyDown(form, { key: 'Escape' })
    expect(screen.queryByRole('form')).toBeNull()
    expect(screen.getByLabelText('Tile settings')).toBeTruthy()
  })

  // Any other press in the app lets go of the tile, which the pasted one is to go beside.
  it('keeps the tile selected through a press with the mouse', async () => {
    events('sign-up')
    await edit()
    await select()
    await paste(elsewhere(clipboard))
    ;(document.body.firstElementChild as HTMLElement).id = 'root'
    const keep = screen.getByRole('button', { name: 'Keep signup' })
    fireEvent.pointerDown(keep)
    fireEvent.pointerUp(keep)
    fireEvent.click(keep)
    expect(screen.getByLabelText('Tile settings')).toBeTruthy()
  })

  // The board takes no edit then, so the tiles would be gone.
  it('keeps what waits for its names while the board is being saved', async () => {
    const answerSave = holdSave()
    events('order_paid')
    await edit()
    rename('Renamed')
    await paste(elsewhere(clipboard))
    const add = () => screen.getByRole('button', { name: 'Paste' })
    expect(add().getAttribute('aria-disabled')).not.toBe('true')
    await save()
    expect(add().getAttribute('aria-disabled')).toBe('true')
    await answerSave()
    await act(async () => fireEvent.click(add()))
    expect(drawn()).toBe(2)
  })

  it('keeps a tile pasted while the board is being saved, to add once it is', async () => {
    const answerSave = holdSave()
    await edit()
    rename('Renamed')
    await save()
    await paste(clipboard)
    const add = screen.getByRole('button', { name: 'Paste' })
    expect(add.getAttribute('aria-disabled')).toBe('true')
    await answerSave()
    await act(async () => fireEvent.click(add))
    expect(drawn()).toBe(2)
  })

  // Pasting starts an edit, which would throw the kept one away.
  it('pastes nothing over unsaved edits, and says to resume or discard those first', async () => {
    await edit()
    rename('Kept')
    cleanup()
    open('/dashboards/d1', OrgRole.MEMBER)
    await screen.findByRole('button', { name: 'Resume' })
    await paste(clipboard)
    expect(failure).toHaveBeenCalledWith('Resume or discard your unsaved edits first.')
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(nameField().textContent).toBe('Kept')
    expect(drawn()).toBe(1)
  })

  it('adds what waits only once the edits that a refused save left are resumed', async () => {
    events('order_paid')
    await edit()
    rename('Kept')
    await paste(elsewhere(clipboard))
    dashboardWrites.upsert.mockReset().mockRejectedValue(refusedBecause('DASHBOARD_CHANGED'))
    getDashboard.mockResolvedValue({
      dashboard: create(DashboardSchema, { ...dashboards.d1, updateTime: timestampFromDate(new Date()) }),
    })
    await save()
    const add = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Paste' })))
    await add()
    expect(failure).toHaveBeenLastCalledWith('Resume or discard your unsaved edits first.')
    fireEvent.click(screen.getByRole('button', { name: 'Resume anyway' }))
    await add()
    expect(nameField().textContent).toBe('Kept')
    expect(drawn()).toBe(2)
  })

  // By then the tile is on the board, and only the draft can't be stored.
  it("doesn't take a full browser storage for a lookup that failed", async () => {
    const unhandled = vi.fn()
    await edit()
    process.on('unhandledRejection', unhandled)
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError')
      },
    })
    await paste(clipboard)
    vi.unstubAllGlobals()
    process.off('unhandledRejection', unhandled)
    expect(drawn()).toBe(2)
    expect(failure).not.toHaveBeenCalled()
    expect(unhandled).toHaveBeenCalledOnce()
  })

  it('leaves other text to the browser', async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    expect(await paste('Signups last week')).toBe(true)
    expect(drawn()).toBe(1)
    expect(failure).not.toHaveBeenCalled()
  })

  // A new dashboard opens with its name selected, and the name takes what is pasted by itself.
  it('takes a tile while the name has focus, and writes nothing in the name', async () => {
    const insertText = vi.fn()
    document.execCommand = insertText
    await edit()
    expect(await paste(clipboard, nameField())).toBe(false)
    expect(drawn()).toBe(2)
    expect(insertText).not.toHaveBeenCalled()
  })

  it("says so when it can't read a copied dashboard", async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    await menuItem('More actions', 'Copy dashboard')
    await paste(clipboard.replace('"version": 1', '"version": 2'))
    expect(failure).toHaveBeenCalledWith("This can't be pasted.", {
      description: 'It may come from another version of Pug.',
    })
    expect(drawn()).toBe(1)
  })

  it('says so when the copied dashboard has no tiles', async () => {
    open('/dashboards/d1', OrgRole.MEMBER)
    await screen.findByRole('button', { name: 'Edit' })
    await paste(writeCopied({ dashboard: copyOfDashboard(create(DashboardSchema, { displayName: 'Empty' })) }))
    expect(failure).toHaveBeenCalledWith('The copied dashboard has no tiles.')
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy()
  })

  it('lets a viewer copy, and pastes nothing for them', async () => {
    open('/dashboards/d1', OrgRole.VIEWER)
    await menuItem('More actions', 'Copy dashboard')
    expect(JSON.parse(clipboard)).toMatchObject({ projectId: 'p1', dashboard: { displayName: 'One' } })
    events('order_paid')
    await paste(elsewhere(clipboard))
    expect(screen.queryByRole('form')).toBeNull()
    expect(drawn()).toBe(1)
  })

  // Safari takes it only as the key or the item is pressed, so it has to be there before anything can be awaited.
  it('has written the text by the time the key or the menu item was pressed', async () => {
    await edit()
    await select()
    clipboard = ''
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true })
    expect(JSON.parse(clipboard)).toMatchObject({ projectId: 'p1', dashboard: { displayName: 'Untitled dashboard' } })
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    const copy = await screen.findByRole('menuitem', { name: 'Copy dashboard' })
    fireEvent.click(copy)
    expect(JSON.parse(clipboard)).toMatchObject({ projectId: 'p1', dashboard: { displayName: 'One' } })
    await act(async () => {})
  })

  it("says why a chart that can't be shown isn't copied", async () => {
    const orders = { id: 't1', displayName: 'Orders', content: { case: 'unreadable' as const, value: {} } }
    getDashboard.mockResolvedValue({
      dashboard: create(DashboardSchema, { id: 'd1', displayName: 'One', tiles: [orders] }),
    })
    open('/dashboards/d1', OrgRole.MEMBER)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    await act(async () => {})
    await select()
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true })
    expect(failure).toHaveBeenCalledWith("Orders can't be copied right now, because it can't be shown.")
    expect(clipboard).toBe('')
  })

  it('says how to go on where the browser has no clipboard', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('navigator', { ...window.navigator, userAgent: window.navigator.userAgent, clipboard: undefined })
    open('/dashboards/d1', OrgRole.VIEWER)
    await menuItem('More actions', 'Copy dashboard')
    expect(failure).toHaveBeenCalledWith('Copy failed. Export the dashboard as a template instead.')
    expect(success).not.toHaveBeenCalled()
  })
})

it('duplicates the dashboard from its menu', async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  dashboardWrites.list.mockResolvedValue({ dashboards: [] })
  dashboardWrites.create.mockResolvedValue({
    dashboard: create(DashboardSchema, { id: 'new', displayName: 'Copy of One' }),
  })
  dashboardWrites.upsert.mockResolvedValue({ dashboard: dashboards.d1 })
  open('/dashboards/d1', OrgRole.MEMBER)
  fireEvent.click(await screen.findByRole('button', { name: 'More actions' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate dashboard' }))
  await waitFor(() => expect(success).toHaveBeenCalledWith('Created Copy of One', expect.anything()))
  expect(dashboardWrites.upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'new', tiles: [{ id: '' }] })
})
