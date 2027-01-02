import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { AggregationType, Granularity, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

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

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const Insights = (await import('./index.page')).default

const jan = (day: number) => new Date(Date.UTC(2026, 0, day))
const series = (eventIndex: number, eventKind: string, values: number[]) => ({
  eventIndex,
  eventKind,
  points: values.map((value, day) => ({ time: timestampFromDate(jan(day + 1)), value })),
})
const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const row = (kind: string) => ({ kind, filters: [], aggregation: AggregationType.TOTAL, hidden: true })

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset().mockResolvedValue(
    create(QueryResponseSchema, {
      result: { case: 'trends', value: { series: [series(0, 'visit', [10, 30]), series(1, 'signup', [1, 9])] } },
    }),
  )
})

it('draws a formula over the answer, which a query never asks for, and redraws a hidden event without asking', async () => {
  const search = [
    param('ef', [row('visit'), row('signup')]),
    param('fm', [{ expression: 'B / A', name: 'Rate' }]),
    `gr=${Granularity.DAY}&tf=${jan(1).getTime()}&tt=${jan(3).getTime()}`,
  ].join('&')
  window.history.replaceState(null, '', `/insights?${search}`)
  render(<Insights />)

  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  const sent = query.mock.calls[0][0].spec
  expect(sent.formulas).toEqual([])
  expect(sent.events.map((entry: { hidden: boolean }) => entry.hidden)).toEqual([false, false])
  expect((screen.getByLabelText('Formula') as HTMLInputElement).value).toBe('B / A')
  // The formula's headline, signups over visits: either row alone would read 40 or 10. The axis can say 0.25 too.
  expect(await screen.findByText('0.25', { selector: 'p' })).toBeTruthy()
  expect(window.location.search).toContain('fm=')

  fireEvent.click(screen.getAllByRole('button', { name: 'Hide from the chart', pressed: true })[0])
  // The visits row's headline, at the precision it shares with the formula's.
  expect(await screen.findByText('40.00', { selector: 'p' })).toBeTruthy()
  await new Promise(resolve => setTimeout(resolve, 400))
  expect(query).toHaveBeenCalledTimes(1)
})

it('shows every event, and no eye, while the only formula does not parse', async () => {
  window.history.replaceState(
    null,
    '',
    `/insights?${param('ef', [row('visit'), row('signup')])}&${param('fm', [{ expression: 'B /' }])}`,
  )
  render(<Insights />)
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(await screen.findByText('Add a row or a number after "/".')).toBeTruthy()
  expect(screen.queryAllByRole('button', { name: 'Hide from the chart' })).toEqual([])
})

it('takes the eye with the formula, before Retention has an answer', async () => {
  const search = `${param('ef', [row('visit'), row('signup')])}&${param('fm', [{ expression: 'B / A' }])}`
  window.history.replaceState(null, '', `/insights?${search}`)
  render(<Insights />)
  const eyes = () => screen.queryAllByRole('button', { name: 'Hide from the chart' })
  await waitFor(() => expect(eyes()).toHaveLength(2))

  query.mockReturnValue(new Promise(() => {}))
  fireEvent.click(screen.getByText('insight'))
  fireEvent.click(screen.getByRole('button', { name: 'Retention' }))
  expect(await screen.findByText(/^Retention supports up to 2 events/)).toBeTruthy()
  expect(eyes()).toEqual([])
})
