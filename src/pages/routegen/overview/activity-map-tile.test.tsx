import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { eventsAsked } from '@/test/events-asked'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

vi.mock('@/components/activity-heatmap-map', async () => ({ default: (await import('@/test/heatmap')).Heatmap }))

const { ActivityMapTile } = await import('./activity-map-tile')

const NO_DATA = 'No location data in this period'

const LAST_WEEK = { from: new Date('2026-01-08T00:00:00Z'), to: new Date('2026-01-15T00:00:00Z') }
const map = <ActivityMapTile primary="page_view" range={LAST_WEEK} granularity={undefined} />

// The first commit alone: an effect sends the request, and render() would have run it.
it('never says there is no location data before its answer', () => {
  const html = renderToString(map)
  expect(html).not.toContain(NO_DATA)
  expect(html).toContain('Loading')
})

it('says there is none for the range on screen alone', async () => {
  query
    .mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'topK', value: { rows: [] } } }))
    .mockReturnValue(new Promise(() => {}))
  const { rerender } = render(map)
  await screen.findByText(NO_DATA)
  const range = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-08T00:00:00Z') }
  rerender(<ActivityMapTile primary="page_view" range={range} granularity={undefined} />)
  expect(screen.queryByText(NO_DATA)).toBeNull()
})

it('says there is none once the answer is empty', async () => {
  query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'topK', value: { rows: [] } } }))
  await act(async () => {
    render(map)
  })
  expect(await screen.findByText(NO_DATA)).toBeTruthy()
})

it('leads from a country to its events over the dates it was counted for, while others load too', async () => {
  const rows = [{ dimensionValue: 'IN', value: 3 }]
  query
    .mockResolvedValueOnce(create(QueryResponseSchema, { result: { case: 'topK', value: { rows } } }))
    .mockReturnValue(new Promise(() => {}))
  const { rerender } = render(map)
  await screen.findByRole('button', { name: 'IN' })
  const range = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-08T00:00:00Z') }
  rerender(<ActivityMapTile primary="page_view" range={range} granularity={undefined} />)
  fireEvent.click(screen.getByRole('button', { name: 'IN' }))
  expect(eventsAsked(screen.getByRole('menuitem', { name: 'See events' }))).toEqual({
    events: ['page_view'],
    filters: [['$country', 'IN']],
    range: LAST_WEEK,
  })
})
