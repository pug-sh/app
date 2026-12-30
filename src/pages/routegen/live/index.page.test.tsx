import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import { holdsText } from '@/lib/lazy'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import { typeText } from '@/test/type-text'

const { live, map } = vi.hoisted(() => ({
  live: { current: {} },
  map: { hover: (_: string | null) => {} },
}))
vi.mock('./use-live-events', () => ({ useLiveEvents: () => live.current }))
vi.mock('@/components/live-map/visitor-map', () => ({
  default: ({ onHoverVisitor }: { onHoverVisitor: typeof map.hover }) => {
    map.hover = onHoverVisitor
    return null
  },
}))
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
    autoProperties: { $url: 'https://pug.sh/pricing', $country: 'IN', $city: 'Pune' },
  })
  live.current = feed({ loading: false, lastUpdated: new Date(), events: [visit] })
  render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: wide('Expand panel') }))
  fireEvent.click(screen.getByText('ana@example.com'))
  fireEvent.click(screen.getByText(wide('All events')))

  expect(unmarkedTexts()).toEqual([])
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

// The address has neither.
it('keeps the tab from reloading by itself while a filter or another stretch of time is picked', () => {
  const visit = create(ActivityEventSchema, { distinctId: 'ana', kind: 'signup' })
  const answered = { loading: false, lastUpdated: new Date(), events: [visit] }
  live.current = feed(answered)
  const { rerender } = render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  expect(holdsReloadBack()).toBe(false)

  live.current = feed({ ...answered, windowMs: 15 * 60 * 1000 })
  rerender(<LiveVisitorsPage />)
  expect(holdsReloadBack()).toBe(true)

  live.current = feed(answered)
  rerender(<LiveVisitorsPage />)
  expect(holdsReloadBack()).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  fireEvent.click(screen.getByText('All events'))
  fireEvent.click(screen.getByRole('option', { name: /signup/ }))
  expect(holdsReloadBack()).toBe(true)
})

it('lets the tab reload by itself again once the search is cleared', () => {
  const visit = create(ActivityEventSchema, { distinctId: 'ana', kind: 'signup' })
  live.current = feed({ loading: false, lastUpdated: new Date(), events: [visit] })
  render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  typeText(screen.getByRole('textbox'), 'ana')
  expect([holdsReloadBack(), holdsText()]).toEqual([true, true])

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect([holdsReloadBack(), holdsText()]).toEqual([false, false])
})

// happy-dom lays nothing out, so the list is told its size.
it('draws a long list as far as it is scrolled, and down to the visitor under the pointer on the map', async () => {
  const visit = (_: unknown, i: number) => create(ActivityEventSchema, { distinctId: `v${i}`, kind: 'page_view' })
  live.current = feed({ loading: false, lastUpdated: new Date(), events: Array.from({ length: 100 }, visit) })
  render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  const list = document.querySelector('aside ul') as HTMLUListElement
  expect(list.children.length).toBeLessThan(50)

  const scrollTo = (scrollTop: number) => {
    for (const [key, value] of Object.entries({ scrollHeight: 7_000, clientHeight: 400, scrollTop })) {
      Object.defineProperty(list, key, { configurable: true, value })
    }
    fireEvent.scroll(list)
  }
  scrollTo(3_500)
  const row = await screen.findByText('v55')
  expect(list.children.length).toBeLessThan(100)

  act(() => map.hover('v95'))
  expect(screen.getByText('v95')).toBeTruthy()
  act(() => map.hover(null))
  scrollTo(0)
  await act(() => new Promise(requestAnimationFrame))
  expect(row.isConnected).toBe(true)

  // By its label: a query by role works out the name of every button, and each row is one.
  fireEvent.click(screen.getByLabelText('Collapse panel'))
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  expect(document.querySelectorAll('aside li').length).toBeLessThan(50)
})

it('keeps the picked visitor drawn when a refresh puts others before them', () => {
  const visit = (distinctId: string) => create(ActivityEventSchema, { distinctId, kind: 'page_view' })
  const answered = { loading: false, lastUpdated: new Date() }
  live.current = feed({ ...answered, events: [visit('ana')] })
  const { rerender } = render(<LiveVisitorsPage />, { wrapper: TooltipProvider })
  fireEvent.click(screen.getByRole('button', { name: 'Expand panel' }))
  const row = screen.getByText('ana')
  fireEvent.click(row)

  live.current = feed({ ...answered, events: [...Array.from({ length: 100 }, (_, i) => visit(`v${i}`)), visit('ana')] })
  rerender(<LiveVisitorsPage />)
  expect(row.isConnected).toBe(true)
})
