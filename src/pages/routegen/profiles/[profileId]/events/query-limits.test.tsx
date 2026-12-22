import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { GetActivityFeedResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { createFilter } from '@/components/event-filters/filter-model'

const { getActivityFeed, getFilterSchema } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  getFilterSchema: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { activityRPCAtom: atom({ getActivityFeed }), insightsRPCAtom: atom({ getFilterSchema }) }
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

vi.mock('@/lib/route-params', () => ({ useRouteParams: () => ({ profileId: 'user-1' }) }))

const UserActivity = (await import('./index.page')).default

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const filters = (n: number) =>
  Array.from({ length: n }, (_, i) => createFilter(`p${i}`, PropertySource.CUSTOM, FilterOperator.EQUALS, 'v'))
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: `event_${i}`, filters: [] }))
// A full list's add button: disabled, with its limit as the description a screen reader reads out.
const full = async (name: string, limit: string) => {
  const button = await screen.findByRole('button', { name, description: limit })
  return button.getAttribute('aria-disabled') === 'true'
}

beforeEach(() => {
  getActivityFeed.mockReset().mockResolvedValue(create(GetActivityFeedResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

it('stops adding filters at 20', async () => {
  window.history.replaceState(null, '', `/profiles/user-1/events?${param('pf', filters(20))}`)
  render(<UserActivity />)
  expect(await full('Filter', 'Up to 20 filters')).toBeTruthy()
})

it('stops adding events at 50', async () => {
  window.history.replaceState(null, '', `/profiles/user-1/events?${param('ef', rows(50))}`)
  render(<UserActivity />)
  expect(await full('Event', 'Up to 50 events')).toBeTruthy()
})
