import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { type ReactNode, useLayoutEffect } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  AggregationType,
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import { eventsAsked } from '@/test/events-asked'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }) }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const NO_DATA = 'No data yet'
const NOTHING_RECORDED = 'No events recorded in this period'
const chart = (type: InsightType) =>
  `/insights?it=${type}&ef=${encodeURIComponent(JSON.stringify([{ kind: 'page_view', filters: [] }]))}`

let land = (_: unknown) => {}

beforeEach(() => {
  query.mockReset().mockImplementation(() => new Promise(resolve => (land = resolve)))
  const schema = create(GetFilterSchemaResponseSchema, {
    autoPropertyKeys: [{ name: '$os' }],
    events: [{ name: 'page_view' }, { name: 'signup' }],
  })
  getFilterSchema.mockReset().mockResolvedValue(schema)
})

it('never says a chart opened from a link has no data before its answer', async () => {
  window.history.replaceState(null, '', chart(InsightType.TRENDS))
  await act(async () => {
    render(<Insights />)
  })
  expect(screen.queryByText(NO_DATA)).toBeNull()
  await vi.waitFor(() => expect(query).toHaveBeenCalled())
  expect(screen.queryByText(NO_DATA)).toBeNull()

  await act(async () => land(create(QueryResponseSchema, { result: { case: 'trends', value: {} } })))
  expect(screen.getByText(NOTHING_RECORDED)).toBeTruthy()
})

it('draws the range total when switching to Treemap without running the query again', async ({ onTestFinished }) => {
  if (!document.fonts) {
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
    onTestFinished(() => void Reflect.deleteProperty(document, 'fonts'))
  }
  window.history.replaceState(null, '', chart(InsightType.TRENDS))
  render(<Insights />)
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce())
  const request: QueryRequest = query.mock.calls[0][0]
  await act(async () => {
    land(
      create(QueryResponseSchema, {
        result: {
          case: 'trends',
          value: {
            series: [{ eventKind: 'page_view', points: [{ time: request.timeRange?.from, value: 4 }], total: 12 }],
          },
        },
      }),
    )
  })

  fireEvent.click(screen.getByText('view'))
  fireEvent.click(screen.getByRole('button', { name: 'Treemap' }))
  // Its code loads on demand, which can take longer than the usual second.
  const table = await screen.findByRole('table', { name: /^Treemap chart/ }, { timeout: 4000 })
  expect(within(table).getByRole('cell', { name: '12' })).toBeTruthy()
  expect(query).toHaveBeenCalledOnce()
})

// A layout effect reads the first commit, before the effect that starts the query.
it('never says so in the first commit either', async () => {
  let first = ''
  const FirstCommit = ({ children }: { children: ReactNode }) => {
    useLayoutEffect(() => void (first = document.body.textContent ?? ''), [])
    return children
  }
  window.history.replaceState(null, '', chart(InsightType.TRENDS))
  await act(async () => void render(<Insights />, { wrapper: FirstCommit }))
  expect(first).toContain('Loading')
  expect(first).not.toContain(NO_DATA)
})

it("never says a chart of another type has no data while the last one's result is held", async () => {
  window.history.replaceState(null, '', chart(InsightType.TRENDS))
  await act(async () => {
    render(<Insights />)
  })
  await vi.waitFor(() => expect(query).toHaveBeenCalled())
  await act(async () => land(create(QueryResponseSchema, { result: { case: 'trends', value: {} } })))

  fireEvent.click(screen.getByText('insight'))
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Retention' })))
  expect(screen.queryByText(NO_DATA)).toBeNull()
})

it.each([
  ['trends', InsightType.TRENDS, { case: 'trends', value: {} }],
  ['top-k', InsightType.TOP_K, { case: 'topK', value: {} }],
  ['map', InsightType.MAP, { case: 'topK', value: {} }],
] as const)("never takes an empty %s answer for a changed question's", async (_, type, result) => {
  const NOTHING = /No events recorded|No location data/
  window.history.replaceState(null, '', chart(type))
  await act(async () => void render(<Insights />))
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce())
  await act(async () => land(create(QueryResponseSchema, { result })))
  expect(document.body.textContent).toMatch(NOTHING)

  await act(async () => void fireEvent.click(screen.getByText('Bots hidden')))
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(document.body.textContent).not.toMatch(NOTHING)
  await act(async () => land(create(QueryResponseSchema, { result })))
  expect(document.body.textContent).toMatch(NOTHING)
})

// The rows stay up until the next ranking lands, and by then the controls are about that one.
it.each<[string, (() => HTMLElement)?]>([
  ['property', () => screen.getByRole('option', { name: /^\$os/ })],
  ['rank', () => screen.getByRole('button', { name: 'Events' })],
  ['measure', () => screen.getByRole('button', { name: 'Unique users' })],
  ['Omit (others)'],
])('draws and links a ranking as it was asked for, after a change to "%s"', async (control, choice) => {
  const { PROPERTY } = TopKQuery_Dimension
  const ranking = { dimension: PROPERTY, property: '$browser', metric: AggregationType.TOTAL, limit: 10 }
  window.history.replaceState(null, '', `${chart(InsightType.TOP_K)}&tk=${encodeURIComponent(JSON.stringify(ranking))}`)
  await act(async () => void render(<Insights />))
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce())
  const rows = [
    { dimensionValue: 'Chrome', value: 3 },
    { dimensionValue: 'Safari', value: 1 },
  ]
  await act(async () => land(create(QueryResponseSchema, { result: { case: 'topK', value: { rows } } })))
  const chrome = screen.getByRole('button', { name: /Chrome/ })
  const drawn = chrome.textContent
  expect(drawn).toMatch(/^1Chrome375.*%$/)

  fireEvent.click(screen.getByText(control))
  if (choice) fireEvent.click(choice())
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(chrome.textContent).toBe(drawn)
  fireEvent.click(chrome)
  const link = screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'See events' })
  expect(eventsAsked(link)).toMatchObject({ events: ['page_view'], filters: [['$browser', 'Chrome']] })
})

it('opens on Any event and sends a valid Trends query without waiting for an event to be picked', async () => {
  window.history.replaceState(null, '', '/insights')
  await act(async () => void render(<Insights />))
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce())
  expect(screen.getByRole('button', { name: 'Any event' })).toBeTruthy()
  const request: QueryRequest = query.mock.calls[0][0]
  expect(request.spec).toMatchObject({
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: '', filters: [] }, aggregation: AggregationType.TOTAL, combineKinds: true }],
  })
  expect(validator.validate(QueryRequestSchema, request).kind).toBe('valid')
})

it('can switch a named event to Any event and reopen that selection', async () => {
  window.history.replaceState(null, '', chart(InsightType.TRENDS))
  const page = render(<Insights />)
  await vi.waitFor(() => expect(query.mock.lastCall?.[0].spec.events[0].event.kind).toBe('page_view'))

  fireEvent.click(screen.getByRole('button', { name: 'page_view' }))
  fireEvent.click(await screen.findByRole('option', { name: 'Any event' }))
  await vi.waitFor(() => expect(query.mock.lastCall?.[0].spec.events[0].event.kind).toBe(''))
  expect(query.mock.lastCall?.[0].spec.events[0].combineKinds).toBe(true)
  expect(JSON.parse(new URLSearchParams(window.location.search).get('ef') ?? '[]')).toMatchObject([
    { kind: '', filters: [] },
  ])

  page.unmount()
  query.mockClear()
  render(<Insights />)
  await vi.waitFor(() => expect(query.mock.lastCall?.[0].spec.events[0].event.kind).toBe(''))
  expect(screen.getByRole('button', { name: 'Any event' })).toBeTruthy()
})
