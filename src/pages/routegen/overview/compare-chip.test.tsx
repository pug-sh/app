import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { speak } from '@/test/speak'

// Nothing here reads an RPC atom, but the modules below import them, and the real ones throw at
// module scope when VITE_API_BASE_URL is unset.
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

// One event is all the page needs to draw a view rather than the setup screen.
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

// Both views stand in for their tiles: the setting they're handed is the whole assertion.
vi.mock('./traffic-analytics-mode', () => ({
  default: ({ compareTo }: { compareTo: string }) => <div data-testid="traffic-body" data-compare={compareTo} />,
}))
vi.mock('./analytics-mode', () => ({
  default: ({ compareTo }: { compareTo: string }) => <div data-testid="product-body" data-compare={compareTo} />,
}))

const Overview = (await import('./index.page')).default

// A fresh store per test: the view mode lives in an atom, and the default store would carry one
// test's Product view into the next.
const renderPage = () =>
  render(
    <Provider store={createStore()}>
      <Overview />
    </Provider>,
  )
const setSearch = (search: string) => window.history.replaceState(null, '', `/${search}`)
const compareParam = () => new URLSearchParams(window.location.search).get('compare')
const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByText(chip))
  fireEvent.click(screen.getByText(option))
}

describe('the compare chip', () => {
  beforeEach(() => setSearch(''))

  it('starts on the previous period and keeps it out of the URL', () => {
    renderPage()
    expect(screen.getByText('Previous period')).toBeTruthy()
    expect(screen.getByTestId('traffic-body').dataset.compare).toBe('prior')
    expect(compareParam()).toBeNull()
  })

  it('hands one pick to both views and to the URL', () => {
    renderPage()
    pick('compare', '1 week ago')
    expect(screen.getByTestId('traffic-body').dataset.compare).toBe('1w')
    expect(compareParam()).toBe('1w')

    pick('view', 'Product analytics')
    expect(screen.getByTestId('product-body').dataset.compare).toBe('1w')
  })

  it('restores a pick from the URL', () => {
    setSearch('?compare=4w')
    renderPage()
    expect(screen.getByText('4 weeks ago')).toBeTruthy()
    expect(screen.getByTestId('traffic-body').dataset.compare).toBe('4w')
  })

  // Those with a number come from the browser, in the small letters of a sentence.
  it('starts every option with a capital in Spanish', () => {
    speak('es')
    renderPage()
    fireEvent.click(screen.getByText('comparar'))
    const options = screen.getAllByRole('button').map(button => button.textContent)
    expect(options).toEqual(expect.arrayContaining(['Período anterior', 'Hace 1 semana', 'Hace 1 año', 'No']))
  })

  // An old or hand-edited link.
  it('reads an unknown value as the previous period, and drops it', () => {
    setSearch('?compare=2w')
    renderPage()
    expect(screen.getByText('Previous period')).toBeTruthy()
    expect(compareParam()).toBeNull()
  })
})
