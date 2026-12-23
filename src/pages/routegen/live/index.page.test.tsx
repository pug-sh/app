import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

const { live } = vi.hoisted(() => ({ live: { current: {} } }))
vi.mock('./use-live-events', () => ({ useLiveEvents: () => live.current }))
vi.mock('@/components/live-map/visitor-map', () => ({ default: () => null }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }) }
})

const LiveVisitorsPage = (await import('./index.page')).default

const feed = (over: object) => ({
  events: [],
  loading: true,
  error: null,
  lastUpdated: null,
  windowMs: 5 * 60 * 1000,
  setWindowMs: vi.fn(),
  arrivals: 0,
  reload: vi.fn(),
  includeBots: false,
  setIncludeBots: vi.fn(),
  ...over,
})

it('never says nobody is here before the first answer', () => {
  live.current = feed({})
  const { rerender } = render(<LiveVisitorsPage />)
  expect(screen.getByRole('status', { name: 'Loading visitors' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  expect(screen.getByRole('status', { name: 'Loading visitors' })).toBeTruthy()
  expect(screen.queryByText(/No activity/)).toBeNull()

  live.current = feed({ loading: false, lastUpdated: new Date() })
  rerender(<LiveVisitorsPage />)
  expect(screen.queryByRole('status', { name: 'Loading visitors' })).toBeNull()
  expect(screen.getByText(/No activity/)).toBeTruthy()
})
