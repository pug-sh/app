import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { Route, Router, Switch } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema, SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { clickFound } from '@/test/click-found'
import { refusedBecause } from '@/test/rpc-errors'
import { SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'

const { rpc, getFilterSchema, trackFeature } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), get: vi.fn(), create: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  getFilterSchema: vi.fn(),
  trackFeature: vi.fn(),
}))
vi.mock('@/analytics/pug', () => ({
  trackFeature,
  trackEvent: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))
vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    ...actual,
    savedEventsRPCAtom: atom(savedEventsRPC),
    dashboardsRPCAtom: atom(rpc),
    insightsRPCAtom: atom({ getFilterSchema }),
    insightSharesRPCAtom: atom({ list: async () => ({ insightShares: [] }) }),
  }
})
const { ProjectSync } = await import('@/pages/router')
const { activeOrgAtom, activeProjectAtom, commitProjectsAtom } = await import('@/data/workspace.atoms')
const Dashboards = (await import('./index.page')).default

const projects = [
  create(ProjectSchema, { id: 'p1', displayName: 'App' }),
  create(ProjectSchema, { id: 'p2', displayName: 'Shop' }),
  create(ProjectSchema, { id: 'p3', displayName: 'Blog' }),
]
const counting = (count: number) => ({
  case: 'insight' as const,
  value: {
    spec: {
      insightType: InsightType.TRENDS,
      events: Array.from({ length: count }, () => ({ event: { kind: 'sign_up' } })),
    },
  },
})
const growth = (events = 1) =>
  create(DashboardSchema, {
    id: 'd1',
    projectId: 'p1',
    displayName: 'Growth',
    tiles: [{ id: 't1', displayName: 'Signups', content: counting(events) }],
  })
const countingSaved = () => {
  const spec = { insightType: InsightType.TRENDS, events: [{ event: { kind: SIGNED_UP_KIND } }] }
  const tile = { id: 't1', displayName: 'Signups', content: { case: 'insight' as const, value: { spec } } }
  return create(DashboardSchema, { id: 'd1', projectId: 'p1', displayName: 'Growth', tiles: [tile] })
}
const sending = (...names: string[]) => create(GetFilterSchemaResponseSchema, { events: names.map(name => ({ name })) })
const projectOf = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers['x-project-id']

const toasts = { success: vi.fn(), error: vi.fn() }
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'success').mockImplementation(toasts.success.mockReset())
  vi.spyOn(toast, 'error').mockImplementation(toasts.error.mockReset())
  rpc.list.mockReset().mockImplementation(async (_, { headers }) => ({
    dashboards: headers['x-project-id'] === 'p1' ? [growth()] : [],
  }))
  rpc.create.mockReset().mockImplementation(async fields => ({
    dashboard: create(DashboardSchema, { ...fields, id: 'new' }),
  }))
  rpc.upsert.mockReset().mockResolvedValue({})
  rpc.delete.mockReset().mockResolvedValue({})
  clearSchemaCache()
  savedEventsRPC.list.mockReset()
  getFilterSchema.mockReset().mockResolvedValue(sending('sign_up'))
  trackFeature.mockReset()
})

const open = async ({ role = OrgRole.MEMBER, held = projects } = {}) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  store.set(commitProjectsAtom, { orgId: 'o1', projects: held })
  store.set(activeProjectAtom, held[0])
  const { hook, history, navigate } = memoryLocation({ path: '/p/p1/dashboards', record: true })
  await act(async () => {
    render(
      <Provider store={store}>
        <Router hook={hook}>
          <Switch>
            <Route path="/p/:projectId/dashboards">
              <ProjectSync>
                <Dashboards />
              </ProjectSync>
            </Route>
            <Route path="/p/:projectId/*?">
              <ProjectSync>elsewhere</ProjectSync>
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Dashboard menu' }))
  await screen.findByRole('menu')
  return { history, navigate }
}
const item = () => screen.queryByRole('menuitem', { name: 'Copy to project' })
const pick = async (name: string) => {
  fireEvent.click(item() as HTMLElement)
  await clickFound(screen.findByRole('option', { name }))
}

it('swaps the menu for the other projects', async () => {
  const { history } = await open()
  fireEvent.click(item() as HTMLElement)
  const popup = await screen.findByRole('dialog', { name: 'Copy to project' })
  expect(popup.hasAttribute('data-pug-no-capture')).toBe(true)
  const names = () =>
    within(popup)
      .queryAllByRole('option')
      .map(option => option.textContent)
  expect(names()).toEqual(['Shop', 'Blog'])
  fireEvent.change(within(popup).getByRole('combobox'), { target: { value: 'sh' } })
  expect(names()).toEqual(['Shop'])
  fireEvent.change(within(popup).getByRole('combobox'), { target: { value: 'x' } })
  expect(within(popup).getByText('No projects found')).toBeTruthy()
  // The row around the menu is a link.
  expect(history).toEqual(['/p/p1/dashboards'])
})

it('keeps the focus in the search when a row is pressed, as the second press of a double-click does', async () => {
  await open()
  fireEvent.click(item() as HTMLElement)
  expect(fireEvent.mouseDown(await screen.findByRole('option', { name: 'Shop' }))).toBe(false)
  expect(fireEvent.mouseDown(screen.getByRole('combobox'))).toBe(true)
})

it('creates the copy in a project that has every name in it, and stays here', async () => {
  const { history } = await open()
  const listed = rpc.list.mock.calls.length
  await pick('Shop')
  await waitFor(() => expect(toasts.success).toHaveBeenCalled())
  expect(rpc.create.mock.calls[0]?.[0]).toMatchObject({ displayName: 'Growth' })
  expect(rpc.upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'new', tiles: [{ id: '', displayName: 'Signups' }] })
  for (const { mock } of [getFilterSchema, rpc.create, rpc.upsert]) expect(mock.calls.map(projectOf)).toEqual(['p2'])
  expect(rpc.list.mock.calls.slice(listed).map(projectOf)).toEqual(['p2'])
  expect(trackFeature.mock.calls).toEqual([
    [
      { featureId: 'dashboard.copy_to_project', featureName: 'Copy dashboard to project' },
      { tiles: 1, matched: 0 },
    ],
  ])
  expect(history).toEqual(['/p/p1/dashboards'])

  const [said, { action }] = toasts.success.mock.calls[0]
  expect(said).toBe('Copied to Shop')
  await act(async () => action.onClick())
  expect(history.at(-1)).toBe('/p/p2/dashboards/new')
})

it('opens a project that lacks a name, asks there what to use, and creates the copy with it', async () => {
  getFilterSchema.mockResolvedValue(sending('signup'))
  const { history } = await open()
  await pick('Shop')
  const panel = within(await screen.findByRole('form', { name: 'Copy to project' }))
  expect(history.at(-1)).toBe('/p/p2/dashboards')
  expect(rpc.create).not.toHaveBeenCalled()
  expect(panel.getByRole<HTMLInputElement>('textbox', { name: 'Dashboard name' }).value).toBe('Growth')
  expect(panel.getByRole('button', { name: /^sign_up event signup$/ })).toBeTruthy()

  await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Create dashboard' })))
  expect(rpc.upsert.mock.calls.map(projectOf)).toEqual(['p2'])
  expect(rpc.upsert.mock.calls[0]?.[0].tiles[0].content.value.spec.events[0].event.kind).toBe('signup')
  expect(trackFeature.mock.calls).toEqual([
    [
      { featureId: 'dashboard.copy_to_project', featureName: 'Copy dashboard to project' },
      { tiles: 1, matched: 1 },
    ],
  ])
  expect(history.at(-1)).toBe('/p/p2/dashboards/new')
})

it('asks for a saved event by its name, with the one of that name there', async () => {
  const own = create(SavedEventSchema, {
    id: 'e5l0a1b2c3d4e5f6g7h8',
    displayName: 'signed up',
    events: [{ kind: 'sign_up' }],
  })
  const savedIn: Record<string, typeof own> = { p1: SIGNED_UP, p2: own }
  savedEventsRPC.list.mockImplementation(async (_, { headers }) =>
    create(ListResponseSchema, { savedEvents: [savedIn[headers['x-project-id']]] }),
  )
  rpc.list.mockImplementation(async (_, { headers }) => ({
    dashboards: headers['x-project-id'] === 'p1' ? [countingSaved()] : [],
  }))
  await open()
  await pick('Shop')
  const panel = within(await screen.findByRole('form', { name: 'Copy to project' }))
  expect(panel.getByRole('button', { name: /^Signed up event signed up$/ })).toBeTruthy()

  await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Create dashboard' })))
  expect(rpc.upsert.mock.calls[0]?.[0].tiles[0].content.value.spec.events[0].event.kind).toBe('@e5l0a1b2c3d4e5f6g7h8')
})

it('asks for a saved event in a project that has sent nothing too, and takes a name that is still to come', async () => {
  getFilterSchema.mockResolvedValue(sending())
  savedEventsRPC.list.mockImplementation(async (_, { headers }) =>
    create(ListResponseSchema, { savedEvents: headers['x-project-id'] === 'p1' ? [SIGNED_UP] : [] }),
  )
  rpc.list.mockImplementation(async (_, { headers }) => ({
    dashboards: headers['x-project-id'] === 'p1' ? [countingSaved()] : [],
  }))
  await open()
  await pick('Shop')
  const panel = within(await screen.findByRole('form', { name: 'Copy to project' }))
  await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Signed up event Pick an event' })))
  fireEvent.change(await screen.findByPlaceholderText('Search or type a name...'), { target: { value: 'joined' } })
  await act(async () => fireEvent.click(screen.getByRole('option', { name: /^joined/ })))
  expect(panel.getByRole('button', { name: 'Signed up event joined' })).toBeTruthy()

  await act(async () => fireEvent.click(panel.getByRole('button', { name: 'Create dashboard' })))
  expect(rpc.upsert.mock.calls[0]?.[0].tiles[0].content.value.spec.events[0].event.kind).toBe('joined')
})

// Somebody can paste it, or open the file, in a project where the ids mean nothing.
it.each([
  ['is copied', 'Copy'],
  ['becomes a template', 'Export as template'],
])('takes the names of its saved events along as it %s', async (_, action) => {
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [SIGNED_UP] }))
  rpc.list.mockResolvedValue({ dashboards: [countingSaved()] })
  const written: Blob[] = []
  const clipboard = { writeText: async (text: string) => void written.push(new Blob([text])) }
  vi.stubGlobal('navigator', { ...window.navigator, userAgent: window.navigator.userAgent, clipboard })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(file => {
    written.push(file as Blob)
    return 'blob:template'
  })
  await open()
  await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: action })))
  vi.unstubAllGlobals()
  const text = await written[0].text()
  expect(JSON.parse(text).savedEvents).toEqual({ [SIGNED_UP_KIND]: 'Signed up' })
})

it('asks no project for its saved events where the dashboard has none', async () => {
  await open()
  await pick('Shop')
  await waitFor(() => expect(toasts.success).toHaveBeenCalled())
  expect(savedEventsRPC.list).not.toHaveBeenCalled()
})

it('asks once: the page it was given up on opens without it', async () => {
  getFilterSchema.mockResolvedValue(sending('signup'))
  const { navigate } = await open()
  await pick('Shop')
  await screen.findByRole('form')
  await act(async () => navigate('/p/p2/events'))
  await act(async () => navigate('/p/p2/dashboards'))
  expect(screen.getByText('No dashboards yet')).toBeTruthy()
  expect(screen.queryByRole('form')).toBeNull()
})

it('names the copy after a dashboard that is there already', async () => {
  rpc.list.mockResolvedValue({ dashboards: [growth()] })
  await open()
  await pick('Shop')
  await waitFor(() => expect(rpc.upsert).toHaveBeenCalled())
  expect(rpc.upsert.mock.calls[0]?.[0].displayName).toBe('Copy of Growth')
})

it('leaves somebody who opened another project meanwhile where they are', async () => {
  let answer = (_: unknown) => {}
  getFilterSchema.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  const { history, navigate } = await open()
  await pick('Shop')
  await act(async () => navigate('/p/p3/events'))
  await act(async () => answer(sending('signup')))
  expect(toasts.error.mock.calls[0]?.[0]).toBe('Failed to copy to Shop')
  expect(history.at(-1)).toBe('/p/p3/events')
})

it('opens the project of the first of two copies, and says that the other one failed', async () => {
  const { history } = await open()
  // Both are ready at once, before the page has changed.
  let answer = (_: unknown) => {}
  getFilterSchema.mockReturnValue(new Promise(resolve => (answer = resolve)))
  await pick('Shop')
  fireEvent.click(await screen.findByRole('button', { name: 'Dashboard menu' }))
  await screen.findByRole('menu')
  await pick('Blog')
  await act(async () => answer(sending('signup')))
  expect(await screen.findByRole('form', { name: 'Copy to project' })).toBeTruthy()
  expect(history.at(-1)).toBe('/p/p2/dashboards')
  expect(toasts.error.mock.calls.map(([text]) => text)).toEqual(['Failed to copy to Blog'])
})

// The words for this reason advise a shorter time range, which a lookup doesn't have.
it('says only that the copy failed when the project could not be looked up, and creates nothing', async () => {
  getFilterSchema.mockRejectedValue(refusedBecause('QUERY_TOO_MUCH_MEMORY', Code.ResourceExhausted))
  await open()
  await pick('Shop')
  await waitFor(() => expect(toasts.error).toHaveBeenCalled())
  expect(toasts.error.mock.calls[0]?.[0]).toBe('Failed to copy to Shop')
  expect(rpc.create).not.toHaveBeenCalled()
})

it('says what a dashboard the server would refuse needs, and lists no projects', async () => {
  rpc.list.mockResolvedValue({ dashboards: [growth(51)] })
  await open()
  fireEvent.click(item() as HTMLElement)
  expect(toasts.error).toHaveBeenCalledWith('Fix the query in Signups. A chart can have at most 50 events.')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('is not there for a viewer', async () => {
  await open({ role: OrgRole.VIEWER })
  expect(item()).toBeNull()
})

it('is not there without another project', async () => {
  await open({ held: projects.slice(0, 1) })
  expect(item()).toBeNull()
})
