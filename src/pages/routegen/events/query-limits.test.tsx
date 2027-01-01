import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { GetEventExplorerResponseSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { createFilter } from '@/components/event-filters/filter-model'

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

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const filters = (n: number) =>
  Array.from({ length: n }, (_, i) => createFilter(`p${i}`, PropertySource.CUSTOM, FilterOperator.EQUALS, 'v'))
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: `event_${i}`, filters: [] }))

beforeEach(() => {
  getEventExplorer.mockReset().mockResolvedValue(create(GetEventExplorerResponseSchema, {}))
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

// The explorer's request holds fewer filters than a chart's. A full list takes no filter, but + Filter also sorts
// and picks the user, and neither adds one.
it('stops adding filters at 20, and still sorts and picks a user', async () => {
  getFilterSchema.mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      autoPropertyKeys: [{ name: '$browser', valueType: PropertyValueType.STRING }],
    }),
  )
  window.history.replaceState(null, '', `/events?${param('pf', filters(20))}`)
  render(<EventExplorer />)

  fireEvent.click(await screen.findByRole('button', { name: 'Filter' }))
  expect(await screen.findByRole('option', { name: 'User ID' })).toBeTruthy()
  fireEvent.click(await screen.findByRole('option', { name: /^\$browser/ }))

  expect(screen.getByText('Up to 20 filters')).toBeTruthy()
  expect(screen.queryByText('equals')).toBeNull()
  expect(screen.getByRole('button', { name: 'Sort A to Z' })).toBeTruthy()
})

// The server finds where a visit began and ended by the events around a list's dates, so such a list needs some.
it.each([
  ['any events', [], true],
  ['the events of some visits', [PropertySource.SESSION_ENTRY], false],
])('offers all time for %s: %#', async (_, sources, offered) => {
  const pages = sources.map(source => createFilter('$pathname', source, FilterOperator.EQUALS, '/search'))
  window.history.replaceState(null, '', `/events?${param('pf', pages)}`)
  render(<EventExplorer />)

  fireEvent.click(await screen.findByRole('button', { name: /^time/ }))
  expect(screen.getByText('Last 7 days')).toBeTruthy()
  expect(screen.queryByText('All time') !== null).toBe(offered)
})

it('stops adding events at 50', async () => {
  window.history.replaceState(null, '', `/events?${param('ef', rows(50))}`)
  render(<EventExplorer />)
  const button = await screen.findByRole('button', { name: 'Event', description: 'Up to 50 events' })
  expect(button.getAttribute('aria-disabled')).toBe('true')
})
