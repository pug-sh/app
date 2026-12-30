import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { shareDashboardAtom } from './dashboard.atoms'

const { rpc, trackEvent } = vi.hoisted(() => ({ rpc: { get: vi.fn(), update: vi.fn() }, trackEvent: vi.fn() }))
vi.mock('@/api/rpc', async () => ({ dashboardsRPCAtom: (await import('jotai')).atom(rpc) }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent,
}))

beforeEach(() => vi.resetAllMocks())

const opened = () => {
  const store = createStore()
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'proj1' }))
  return store
}
const shared = (shareId: string) => ({
  dashboard: create(DashboardSchema, { id: 'd1', displayName: 'Orders', shareId }),
})

describe('sharing a dashboard', () => {
  // Whoever has the link's own id can open the dashboard, so the event names it by ours.
  it('sends a share when it gets a link', async () => {
    rpc.get.mockResolvedValue(shared(''))
    rpc.update.mockResolvedValue(shared('secret'))
    await opened().set(shareDashboardAtom, { id: 'd1', isPublic: true })
    expect(trackEvent.mock.calls).toEqual([['share', { contentType: 'dashboard', method: 'link', itemId: 'd1' }]])
  })

  it.each([
    ['somebody else has shared it already', { isPublic: true }, 'secret', 'secret'],
    ['its link gets a password', { sharePassword: 'open sesame' }, 'secret', 'secret'],
    ['its link is taken away', { isPublic: false }, 'secret', ''],
  ])('sends none when %s', async (_, change, before, after) => {
    rpc.get.mockResolvedValue(shared(before))
    rpc.update.mockResolvedValue(shared(after))
    await opened().set(shareDashboardAtom, { id: 'd1', ...change })
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('sends none when the server refuses', async () => {
    rpc.get.mockResolvedValue(shared(''))
    rpc.update.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await expect(opened().set(shareDashboardAtom, { id: 'd1', isPublic: true })).rejects.toThrow()
    expect(trackEvent).not.toHaveBeenCalled()
  })
})
