import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Nothing here reads an RPC atom, but the modules below import them, and the real ones pull in
// network/transport, which throws at module scope when VITE_API_BASE_URL is unset. CI has no .env,
// so a local run passes while the pipeline fails on the import alone.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

// The page gates on an active project before it renders anything, and nothing bootstraps one here.
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeProjectAtom: atom({ id: 'p1', name: 'Test' }) }
})

// One event is all `hasEvents` needs to render the analytics body rather than SetupMode, and the
// no-op fetch keeps the RPC atom unread.
vi.mock('./overview.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('./overview.atoms')>()
  const { atom } = await import('jotai')
  const { create } = await import('@bufbuild/protobuf')
  const { GetFilterSchemaResponseSchema } = await import('@/api/genproto/common/v1/filter_schema_pb')
  return {
    ...actual,
    overviewSchemaAtom: atom(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view', count: BigInt(1) }] }),
    ),
    fetchOverviewSchemaAtom: atom(null, () => {}),
  }
})

// Both modes stand in for their tile grids: the window they receive is the whole assertion.
vi.mock('./traffic-analytics-mode', () => ({ default: () => <div data-testid="traffic-body" /> }))
vi.mock('./analytics-mode', () => ({
  default: ({ globalTimeRange }: { globalTimeRange?: { from: Date; to: Date } }) => (
    <div data-testid="product-body">{globalTimeRange ? String(globalTimeRange.from.getTime()) : 'no-window'}</div>
  ),
}))

const Overview = (await import('./index.page')).default

const setSearch = (search: string) => window.history.replaceState(null, '', `/${search}`)

const switchTo = (label: string) => {
  fireEvent.click(screen.getByText('view'))
  fireEvent.click(screen.getByText(label))
}

describe('overview mode switch', () => {
  beforeEach(() => {
    // These windows count back from now, so on the real clock a test failed if the minute or the day turned during it.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-15T12:34:00Z'))
    setSearch('')
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // Both modes default to the last 24 hours now, so the toggle carries that window straight into
  // product rather than dropping it to the tiles' own longer ranges.
  it('carries the 24h default into product', () => {
    render(<Overview />)
    expect(screen.getByTestId('traffic-body')).toBeTruthy()

    switchTo('Product analytics')
    expect(screen.getByTestId('product-body').textContent).toBe(String(Date.now() - 24 * 60 * 60 * 1000))
  })

  it('keeps an explicitly picked window across the switch', () => {
    const from = new Date('2026-07-01T00:00:00Z')
    setSearch(`?tf=${from.getTime()}&tt=${new Date('2026-07-08T00:00:00Z').getTime()}`)
    render(<Overview />)

    switchTo('Product analytics')
    expect(screen.getByTestId('product-body').textContent).toBe(String(from.getTime()))
  })

  // The in-app version of the above: change the range from the picker while in traffic mode, then toggle.
  // The picked window has to ride across rather than snap back to either default.
  it('retains a range picked in traffic mode when switching to product', () => {
    render(<Overview />)

    fireEvent.click(screen.getByText('time'))
    fireEvent.click(screen.getByText('Last 7 days'))

    switchTo('Product analytics')

    const weekAgo = new Date()
    weekAgo.setDate(weekAgo.getDate() - 7)
    const expected = new Date(weekAgo.getFullYear(), weekAgo.getMonth(), weekAgo.getDate()).getTime()
    expect(screen.getByTestId('product-body').textContent).toBe(String(expected))
  })

  it('takes a range picked by its name up to today once the page is loaded again, and the address with it', () => {
    const { unmount } = render(<Overview />)
    fireEvent.click(screen.getByText('time'))
    fireEvent.click(screen.getByText('Last 7 days'))
    unmount()

    vi.setSystemTime(new Date(2026, 6, 17, 12, 34))
    render(<Overview />)
    expect(screen.getByText('Last 7 days')).toBeTruthy()
    switchTo('Product analytics')
    const from = String(new Date(2026, 6, 10).getTime())
    expect(screen.getByTestId('product-body').textContent).toBe(from)
    expect(new URLSearchParams(window.location.search).get('tf')).toBe(from)
  })

  // The 24h default rides through both toggles, so traffic still reads "Last 24 hours" after them,
  // never "Default range" over live data.
  it('keeps the 24h default when switching to product and back', () => {
    render(<Overview />)
    switchTo('Product analytics')
    switchTo('Traffic analytics')
    expect(screen.getByTestId('traffic-body')).toBeTruthy()
    expect(screen.getByText('Last 24 hours')).toBeTruthy()
  })
})
