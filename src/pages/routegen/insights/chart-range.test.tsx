import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { ListResponseSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { AggregationType, Granularity, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { plotBox, plotOf } from '@/test/note-charts'

const { query, getFilterSchema, list } = vi.hoisted(() => ({
  query: vi.fn(),
  getFilterSchema: vi.fn(),
  list: vi.fn(),
}))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom({ query, getFilterSchema }), annotationsRPCAtom: atom({ list }) }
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

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Insights = (await import('./index.page')).default

const result = (kind: string, points: [Date, number][]) =>
  create(QueryResponseSchema, {
    result: {
      case: 'trends',
      value: {
        series: [
          { eventKind: kind, points: points.map(([time, value]) => ({ time: timestampFromDate(time), value })) },
        ],
      },
    },
  })

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))

const axisDays = () => screen.queryAllByText(/^[A-Z][a-z]{2} \d{1,2}$/).map(el => el.textContent ?? '')

const open = (entry: object) => {
  const ef = encodeURIComponent(JSON.stringify([{ filters: [], ...entry }]))
  window.history.replaceState(
    null,
    '',
    `/insights?ef=${ef}&gr=${Granularity.DAY}&tf=${jan(1).getTime()}&tt=${jan(8).getTime()}`,
  )
  return render(<Insights />)
}

beforeEach(() => {
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  list.mockResolvedValue(create(ListResponseSchema, {}))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// The page keeps a result up while the next query runs. Drawn on the next query's range or granularity, it would
// gain days or hours nothing has answered yet, every one of them reading zero.
it('draws each result on the range and granularity it answers', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 2, 15, 12)))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  open({ kind: 'page_view' })

  await waitFor(() => expect(axisDays()).toContain('Jan 1'))
  const shown = axisDays()

  let land: (response: unknown) => void = () => {}
  query.mockImplementation(
    () =>
      new Promise(resolve => {
        land = resolve
      }),
  )
  fireEvent.click(screen.getByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Hour' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  expect(axisDays()).toEqual(shown)

  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 30 days'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(axisDays()).toEqual(shown)

  await act(async () => land(result('page_view', [[new Date(Date.UTC(2026, 2, 10)), 5]])))
  await waitFor(() => expect(axisDays()).not.toContain('Jan 1'))
  expect(axisDays().length).toBeGreaterThan(1)
  expect(axisDays().every(day => /^(Feb|Mar) /.test(day))).toBe(true)
})

// An average of an empty day has no value, and a zero there drags the summary's avg and min down.
it('keeps an average to the days that hold data', async () => {
  query.mockResolvedValue(
    result('purchase', [
      [jan(4), 10],
      [jan(5), 20],
    ]),
  )
  open({ kind: 'purchase', aggregation: AggregationType.AVG, aggregationProperty: 'amount' })

  await waitFor(() => expect(axisDays()).toContain('Jan 4'))
  expect(axisDays()).toEqual(['Jan 4', 'Jan 5'])
})

it('reads the notes of the window it charts', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  window.history.replaceState(null, '', `/insights?gr=${Granularity.DAY}&tf=${jan(2).getTime()}&tt=${jan(9).getTime()}`)
  render(<Insights />)

  await waitFor(() => expect(list).toHaveBeenCalled())
  const { startTime, endTime } = list.mock.calls[0][0]
  expect([timestampDate(startTime), timestampDate(endTime)]).toEqual([jan(2), jan(9)])
})

it('zooms in to the days dragged across its chart', async () => {
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  const { container } = open({ kind: 'page_view' })
  // It takes a drag once its lines have been drawn in.
  await waitFor(() => expect(plotOf(container).style.cursor).toBe('crosshair'), { timeout: 5000 })
  query.mockClear()

  // Those stay in a group of their own, which clips them. The press isn't in it, and is to be held on to all the same.
  const capture = vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {})
  fireEvent.pointerDown(plotOf(container), { pointerType: 'mouse' })
  expect(capture.mock.contexts).toEqual([plotOf(container)])

  const { left, width } = plotBox(container)
  fireEvent.mouseDown(plotOf(container), { clientX: left })
  fireEvent.mouseMove(plotOf(container), { clientX: left + width / 2 })
  fireEvent.mouseUp(plotOf(container))
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))

  await waitFor(() => expect(query).toHaveBeenCalled())
  const { timeRange, granularity } = query.mock.calls[0][0]
  const to = new Date(jan(5).getTime() - 1)
  expect([timestampDate(timeRange.from), timestampDate(timeRange.to)]).toEqual([jan(1), to])
  expect(granularity).toBe(Granularity.DAY)
  const params = new URLSearchParams(window.location.search)
  expect([params.get('tf'), params.get('tt')]).toEqual([`${jan(1).getTime()}`, `${to.getTime()}`])
})

const listed = () => list.mock.calls.map(([req]) => [timestampDate(req.startTime), timestampDate(req.endTime)])

// The page keeps a result up while the next query runs, and its notes stay with it. Read over the next query's range,
// or floored to its granularity, they would sit on buckets the chart doesn't draw yet.
it('reads the notes of the result it draws while the next query runs', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(Date.UTC(2026, 2, 15, 12)))
  query.mockResolvedValue(result('page_view', [[jan(4), 5]]))
  // Hours from 06:00: floored to a day, the window would start six hours before the chart's first bucket.
  const from = new Date(Date.UTC(2026, 0, 1, 6))
  const ef = encodeURIComponent(JSON.stringify([{ filters: [], kind: 'page_view' }]))
  window.history.replaceState(
    null,
    '',
    `/insights?ef=${ef}&gr=${Granularity.HOUR}&tf=${from.getTime()}&tt=${jan(8).getTime()}`,
  )
  render(<Insights />)
  await waitFor(() => expect(screen.queryByText('Pick an event above to start')).toBeNull())
  expect(listed()).toEqual([[from, jan(8)]])

  let land: (response: unknown) => void = () => {}
  query.mockImplementation(
    () =>
      new Promise(resolve => {
        land = resolve
      }),
  )
  fireEvent.click(screen.getByText('granularity'))
  fireEvent.click(screen.getByRole('button', { name: 'Day' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByText('time'))
  fireEvent.click(screen.getByText('Last 30 days'))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  await act(async () => {})
  expect(listed()).toEqual([[from, jan(8)]])

  await act(async () => land(result('page_view', [[new Date(Date.UTC(2026, 2, 10)), 5]])))
  const { timeRange } = query.mock.calls[2][0]
  const landed = [timestampDate(timeRange.from), timestampDate(timeRange.to)]
  await waitFor(() => expect(listed().at(-1)).toEqual(landed))
})
