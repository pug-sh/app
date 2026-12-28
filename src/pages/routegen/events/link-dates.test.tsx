import { create } from '@bufbuild/protobuf'
import { timestampMs } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { includeBotsAtom } from '@/data/bots.atoms'

const { getEventExplorer, getFilterSchema } = vi.hoisted(() => ({
  getEventExplorer: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getEventExplorer }), insightsRPCAtom: atom({ getFilterSchema }) }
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
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const EventExplorer = (await import('./index.page')).default

const refreshButton = () => screen.getByLabelText('Refresh events') as HTMLButtonElement
const settle = () => waitFor(() => expect(refreshButton().disabled).toBe(false))

beforeEach(() => {
  getEventExplorer.mockReset().mockResolvedValue(create(GetEventExplorerResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  window.history.replaceState(null, '', '/events')
  getDefaultStore().set(includeBotsAtom, false)
})

const [FROM, TO] = [Date.UTC(2026, 2, 4, 9), Date.UTC(2026, 2, 4, 21, 30)]
const asked = () => {
  const { from, to } = getEventExplorer.mock.calls.at(-1)?.[0].timeRange
  return [timestampMs(from), timestampMs(to)]
}
const open = async (search: string) => {
  window.history.replaceState(null, '', `/events${search}`)
  render(<EventExplorer />)
  await settle()
}

it('opens on the dates in its address, and keeps them there', async () => {
  await open(`?tf=${FROM}&tt=${TO}`)
  expect(asked()).toEqual([FROM, TO])
  expect(window.location.search).toContain(`tf=${FROM}&tt=${TO}`)
})

it('drops them from its address once a preset is picked', async () => {
  await open(`?tf=${FROM}&tt=${TO}`)
  fireEvent.click(screen.getByRole('button', { name: /^time/ }))
  fireEvent.click(await screen.findByText('Last 7 days'))
  await waitFor(() => expect(window.location.search).not.toContain('tf='))
})

it('opens on the last 30 days without any, and leaves them out of its address', async () => {
  await open('')
  const [from, to] = asked()
  expect(Math.round((to - from) / 86_400_000)).toBeGreaterThanOrEqual(29)
  expect(window.location.search).not.toContain('tf=')
})
