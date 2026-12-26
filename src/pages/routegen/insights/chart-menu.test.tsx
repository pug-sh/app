import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { QUERY_LIMITS } from '@/lib/query-limits'
import { manyFilters } from '@/test/events-asked'
import { ChartMenu } from './chart-menu'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))

const MAY = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-31T23:59:59.999Z') }
const MOST = QUERY_LIMITS.explorerFilters ?? 0

const openMenu = (filters: number) => {
  const events = [{ event: { kind: 'signup' } }]
  const spec = create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events, ...manyFilters(filters) })
  render(<ChartMenu spec={spec} range={MAY} />)
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
}

beforeEach(() => {
  vi.mocked(trackFeature).mockClear()
})

it.each([
  ['the events and the people', MOST, ['See events', 'See people']],
  ['the people alone for a filter too many for Events', MOST + 1, ['See people']],
])('leads to %s', async (_name, filters, items) => {
  openMenu(filters)
  const shown = await screen.findAllByRole('menuitem')
  expect(shown.map(({ textContent }) => textContent)).toEqual(items)
})

it.each([
  ['See events', 'chart.see_events'],
  ['See people', 'chart.see_people'],
])('counts a use of %s, and tells nothing of the chart', async (featureName, featureId) => {
  openMenu(1)
  fireEvent.click(await screen.findByRole('menuitem', { name: featureName }))
  expect(vi.mocked(trackFeature).mock.calls).toEqual([[{ featureId, featureName }, { openedFrom: 'chart' }]])
})
