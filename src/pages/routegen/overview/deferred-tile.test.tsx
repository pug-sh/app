import { create, toJsonString } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { QueryRequestSchema, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { DeferredTile } from './deferred-tile'

const { getFilterSchema, list, query } = vi.hoisted(() => ({
  getFilterSchema: vi.fn(),
  list: vi.fn(),
  query: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({ getFilterSchema, query }),
    annotationsRPCAtom: atom({ list }),
  }
})

const Overview = (await import('./index.page')).default
const { overviewModeAtom } = await import('./overview.atoms')

// Reports what a test tells it, for whatever is being watched.
class ScreenObserver {
  static watching = new Set<ScreenObserver>()
  callback: IntersectionObserverCallback
  options?: IntersectionObserverInit

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
  }

  observe() {
    ScreenObserver.watching.add(this)
  }

  disconnect() {
    ScreenObserver.watching.delete(this)
  }
}
const report = (isIntersecting: boolean) =>
  act(() => {
    for (const observer of [...ScreenObserver.watching]) {
      observer.callback([{ isIntersecting } as IntersectionObserverEntry], observer as unknown as IntersectionObserver)
    }
  })

beforeEach(() => {
  ScreenObserver.watching.clear()
  vi.stubGlobal('IntersectionObserver', ScreenObserver)
})
afterEach(() => vi.unstubAllGlobals())

describe('a tile held back', () => {
  const tile = (children: ReactNode) => (
    <DeferredTile title="Locations" className="h-10">
      {children}
    </DeferredTile>
  )

  it('is built once the page has scrolled near it, and kept from then on', () => {
    const { rerender } = render(tile('France'))
    expect(screen.getByRole('heading', { name: 'Locations' })).toBeTruthy()
    report(false)
    expect(screen.queryByText('France')).toBeNull()

    report(true)
    expect(screen.getByText('France')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Locations' })).toBeNull()
    expect(ScreenObserver.watching.size).toBe(0)
    rerender(tile('Spain'))
    expect(screen.getByText('Spain')).toBeTruthy()
  })

  // The margin only reaches past the box the observer is given, and that isn't the document on a wide screen.
  it('counts 300px away as near, whichever box scrolls', () => {
    const options = () => [...ScreenObserver.watching].map(observer => observer.options)
    const { container, unmount } = render(<div style={{ overflowY: 'auto' }}>{tile('France')}</div>)
    expect(options()).toEqual([{ root: container.firstChild, rootMargin: '300px 0px' }])
    unmount()
    render(tile('France'))
    expect(options()).toEqual([{ root: null, rootMargin: '300px 0px' }])
  })

  // Left on the panel, which no longer scrolls on a phone, the observer would count every tile as near.
  it('watches whichever box scrolls once the window crosses to a phone and back', () => {
    const resize = (to: number) => act(() => (window as unknown as HappyDOMWindow).happyDOM.setViewport({ width: to }))
    const roots = () => [...ScreenObserver.watching].map(observer => observer.options?.root)
    const width = window.innerWidth
    onTestFinished(() => resize(width))
    const { container } = render(<div style={{ overflowY: 'auto' }}>{tile('France')}</div>)
    resize(500)
    expect(roots()).toEqual([null])
    resize(width)
    expect(roots()).toEqual([container.firstChild])
  })

  it('is built by the first press of Tab, which would pass over it', () => {
    render(tile('France'))
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    expect(screen.queryByText('France')).toBeNull()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    expect(screen.getByText('France')).toBeTruthy()
  })

  it('says on paper that it holds nothing yet', () => {
    render(tile('France'))
    const line = screen.getByText('Not loaded yet. Scroll to it, then print again.')
    expect([...line.classList]).toEqual(expect.arrayContaining(['hidden', 'print:block']))
  })
})

describe("the Overview's lower tiles", () => {
  const asked = () => query.mock.calls.map(([request]) => toJsonString(QueryRequestSchema, request)).join()

  beforeEach(() => {
    const events = [
      { name: 'page_view', count: BigInt(10) },
      { name: 'crawler_request', count: BigInt(10) },
    ]
    getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { events }))
    list.mockResolvedValue(create(ListResponseSchema))
    query.mockReset().mockResolvedValue(create(QueryResponseSchema))
  })

  it.each([
    {
      mode: 'traffic',
      top: '$referrerDomain',
      // One for each: the map, locations, devices, events, the crawlers' tiles and the visits AI sent.
      lower: ['INSIGHT_TYPE_MAP', '$country', '$browser', 'DIMENSION_EVENT_KIND', 'crawler_request', '$channel'],
      titles: ['Map', 'Locations', 'Devices', 'Events', 'AI training', 'Who reads your site'],
    },
    {
      mode: 'product',
      top: 'AGGREGATION_TYPE_UNIQUE_USERS',
      lower: ['$os', '$utmSource', 'INSIGHT_TYPE_TOP_K'],
      titles: ['Platform breakdown', 'Traffic source', 'Most frequent events'],
    },
  ] as const)('ask for nothing in the $mode view until the page is near them', async ({ mode, top, lower, titles }) => {
    const store = createStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'Test' }))
    store.set(overviewModeAtom, mode)
    render(
      <Provider store={store}>
        <Overview />
      </Provider>,
    )
    await waitFor(() => expect(asked()).toContain(top))
    for (const title of titles) expect(screen.getAllByRole('heading', { name: title })).not.toHaveLength(0)
    // Past the queries' debounce, or a tile built beside the top ones would still pass.
    await act(() => new Promise(resolve => setTimeout(resolve, 400)))
    for (const part of lower) expect(asked()).not.toContain(part)

    report(true)
    await waitFor(() => {
      for (const part of lower) expect(asked()).toContain(part)
    })
  })
})
