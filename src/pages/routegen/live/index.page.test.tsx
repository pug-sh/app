import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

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

it('marks its own text', () => {
  speakTestLanguage()
  vi.setSystemTime(new Date(2026, 4, 22, 14, 5))
  onTestFinished(() => void vi.useRealTimers())
  const visit = create(ActivityEventSchema, {
    kind: 'page_view',
    distinctId: 'ana@example.com',
    autoProperties: { $url: 'https://pug.sh/pricing', $country: 'IN' },
  })
  live.current = feed({ loading: false, lastUpdated: new Date(), events: [visit] })
  render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: wide('Expand panel') }))
  fireEvent.click(screen.getByText('ana@example.com'))
  fireEvent.click(screen.getByText(wide('All events')))

  // The shared parts' texts, which no pull request has marked yet.
  expect(unmarkedTexts()).toEqual([
    'just now',
    'May 22, 14:05',
    'Traffic tagged as automated at ingest is hidden',
    'Bots hidden',
    '1m',
    '5m',
    '15m',
    '30m',
    'India',
    'Desktop',
    'Event details',
    'Suggestions',
  ])
})

it('says who is picked, and how many the filters leave', () => {
  const visit = (distinctId: string, kind: string) => create(ActivityEventSchema, { distinctId, kind })
  const answered = { loading: false, lastUpdated: new Date() }
  live.current = feed({ ...answered, events: [visit('ana', 'signup'), visit('bo', 'login')] })
  const { rerender } = render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  fireEvent.click(screen.getByText('ana'))
  expect(screen.getByText(/^Focused/).textContent).toBe('Focused on signup')

  fireEvent.click(screen.getByText('All events'))
  fireEvent.click(screen.getByRole('option', { name: /signup/ }))
  expect(screen.getByText('1 event')).toBeTruthy()
  expect(screen.getByText('of 2')).toBeTruthy()
  fireEvent.click(screen.getByRole('option', { name: /login/ }))
  expect(screen.getByText('2 events')).toBeTruthy()

  live.current = feed(answered)
  rerender(<LiveVisitorsPage />)
  expect(screen.getByText(/^Left/).textContent).toBe('Left · last did signup')
})
