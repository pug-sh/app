import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, expect, it, vi } from 'vitest'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { routes } from '@/pages/routes'

const { rpc, reportError } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), get: vi.fn(), create: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  reportError: vi.fn(),
}))
vi.mock('@/analytics/sentry', () => ({ reportError }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.ADMIN }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
const Dashboards = (await import('./index.page')).default

const growth = create(DashboardSchema, { id: 'd1', displayName: 'Growth', shareId: 's1' })
const saved = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Growth',
  shareId: 's1',
  tiles: [
    { id: 't1', displayName: 'Added elsewhere', content: { case: 'markdown', value: { body: 'Launch on Monday' } } },
  ],
})

const open = () =>
  act(async () => {
    render(
      <Provider store={createStore()}>
        <Dashboards />
      </Provider>,
    )
  })
const choose = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc.list.mockReset().mockResolvedValue({ dashboards: [growth] })
  rpc.get.mockReset().mockResolvedValue({ dashboard: saved })
  rpc.create.mockReset().mockImplementation(async fields => ({
    dashboard: create(DashboardSchema, { ...fields, id: 'new' }),
  }))
  rpc.upsert.mockReset().mockResolvedValue({ dashboard: growth })
  rpc.delete.mockReset().mockResolvedValue({})
  reportError.mockReset()
})

it('loads the code of the page its rows open', async () => {
  const prefetch = vi.spyOn(routes['/p/:projectId/dashboards/:dashboardId'].component, 'prefetch')
  await open()
  expect(prefetch).toHaveBeenCalled()
})

it('duplicates a dashboard as it is saved now, not as the list read it', async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(success).toHaveBeenCalled())
  expect(success.mock.calls[0]).toMatchObject(['Created Copy of Growth', { description: "The copy isn't public." }])
  expect(rpc.upsert.mock.calls[0]?.[0]).toMatchObject({
    id: 'new',
    tiles: [{ id: '', displayName: 'Added elsewhere' }],
  })
})

it('says when a dashboard could not be duplicated', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  rpc.upsert.mockRejectedValue(new Error('down'))
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(reportError).toHaveBeenCalled()
})

it('creates no copy of a dashboard the server would not save, and says what to fix in it', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  const events = Array.from({ length: 51 }, () => ({ event: { kind: 'page_view' } }))
  const crowded = { case: 'insight' as const, value: { spec: { insightType: InsightType.TRENDS, events } } }
  const tiles = [...saved.tiles, { id: 't2', displayName: 'Visitors', content: crowded }]
  rpc.get.mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd1', displayName: 'Growth', tiles }) })
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(failure.mock.calls[0]?.[0]).toBe('Fix the query in Visitors. A chart can have at most 50 events.')
  expect(rpc.create).not.toHaveBeenCalled()
  expect(reportError).not.toHaveBeenCalled()
})

it("creates no copy of a dashboard with a chart the server can't read, and says which", async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  const orders = { id: 't2', displayName: 'Orders', content: { case: 'unreadable' as const, value: {} } }
  const tiles = [...saved.tiles, orders]
  rpc.get.mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd1', displayName: 'Growth', tiles }) })
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(failure.mock.calls[0]?.[0]).toBe(
    "This dashboard can't be duplicated right now, because Orders can't be shown.",
  )
  expect(rpc.create).not.toHaveBeenCalled()
  expect(reportError).not.toHaveBeenCalled()
})

it('makes one copy however often it is asked while making it', async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  let answer = (_: unknown) => {}
  rpc.get.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  await open()
  await choose('Duplicate')
  await choose('Duplicate')
  expect(rpc.get).toHaveBeenCalledTimes(1)
  await act(async () => answer({ dashboard: saved }))
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
  await choose('Duplicate')
  await waitFor(() => expect(success).toHaveBeenCalledTimes(2))
})

it('keeps its rows when a refresh fails, and says so until one works', async () => {
  vi.spyOn(toast, 'success').mockReturnValue(1)
  await open()
  rpc.list.mockRejectedValueOnce(new Error('down'))
  await choose('Duplicate')
  expect(await screen.findByText('Failed to load dashboards')).toBeTruthy()
  expect(screen.getByText('Growth')).toBeTruthy()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
  expect(screen.queryByText('Failed to load dashboards')).toBeNull()
})

it('drops a deleted row even when the refresh after it fails', async () => {
  await open()
  rpc.list.mockRejectedValueOnce(new Error('down'))
  await choose('Delete')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })))
  expect(rpc.delete).toHaveBeenCalled()
  expect(screen.queryByText('Growth')).toBeNull()
})
