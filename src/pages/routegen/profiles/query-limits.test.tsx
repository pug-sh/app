import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { createFilter } from '@/components/event-filters/filter-model'

const { list, getFilterSchema } = vi.hoisted(() => ({ list: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { profilesRPCAtom: atom({ list }), insightsRPCAtom: atom({ getFilterSchema }) }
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

const Profiles = (await import('./index.page')).default

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const filters = (n: number) =>
  Array.from({ length: n }, (_, i) => createFilter(`p${i}`, PropertySource.PROFILE, FilterOperator.EQUALS, 'v'))

beforeEach(() => {
  list.mockReset().mockImplementation(() =>
    (async function* () {
      yield { profiles: [], nextPageToken: '' }
    })(),
  )
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
})

// A full list takes no filter, but + Filter also sorts, which adds none.
it('stops adding filters at 50, and still sorts', async () => {
  getFilterSchema.mockResolvedValue(
    create(GetFilterSchemaResponseSchema, {
      profilePropertyKeys: [{ name: 'plan', valueType: PropertyValueType.STRING }],
    }),
  )
  window.history.replaceState(null, '', `/profiles?${param('pf', filters(50))}`)
  render(<Profiles />)

  fireEvent.click(await screen.findByRole('button', { name: 'Filter' }))
  fireEvent.click(await screen.findByRole('option', { name: 'plan' }))

  expect(screen.getByText('Up to 50 filters')).toBeTruthy()
  expect(screen.queryByText('equals')).toBeNull()
  expect(screen.getByRole('button', { name: 'Sort A to Z' })).toBeTruthy()
})
