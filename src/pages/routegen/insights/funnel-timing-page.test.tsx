import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type FunnelSeriesSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { timed, timedBefore } from '@/test/step-timing'

const { query, getFilterSchema } = vi.hoisted(() => ({ query: vi.fn(), getFilterSchema: vi.fn() }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 160 }),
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

const param = (key: string, value: unknown) => `${key}=${encodeURIComponent(JSON.stringify(value))}`
const open = (breakdown = false, ...more: string[]) => {
  const events = ['cart', 'checkout', 'cart'].map(kind => ({ kind, filters: [] }))
  const search = [
    `it=${InsightType.FUNNEL}`,
    param('ef', events),
    ...(breakdown ? [param('bd', ['$browser'])] : []),
    ...more,
  ]
  window.history.replaceState(null, '', `/insights?${search.join('&')}`)
  return render(<Insights />)
}

const times = (value: number) => Array.from({ length: 128 }, (_, i) => value - 2 + i / 32)
const steps = (withTiming: boolean, value: number) => [
  { eventKind: 'cart', total: 300 },
  { eventKind: 'checkout', total: 200, timing: withTiming ? timed(times(value), 200) : undefined },
  {
    eventKind: 'cart',
    total: 3,
    timing: withTiming ? timed([value * 2 - 2, value * 2, value * 2 + 3]) : undefined,
  },
]
// The name of each row, how many there were and the median.
const rows = () =>
  within(screen.getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map(row => [0, 1, 2].map(at => row.children[at].textContent))

const pickTiming = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'view Conversion' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Time to convert' }))
}
const showTiming = async () => {
  await pickTiming()
  return screen.findByRole('group', { name: 'Conversion time distribution' })
}

beforeEach(() => {
  getFilterSchema.mockReset().mockResolvedValue(create(GetFilterSchemaResponseSchema, {}))
  query.mockReset().mockImplementation(({ spec }: QueryRequest) => {
    const withTiming = spec?.includeStepTiming ?? false
    return Promise.resolve(
      create(QueryResponseSchema, {
        result: {
          case: 'funnel',
          value: {
            series: spec?.breakdowns.length
              ? [
                  { breakdown: { $browser: 'Chrome' }, steps: steps(withTiming, 10) },
                  { breakdown: { $browser: 'Firefox' }, steps: steps(withTiming, 30) },
                ]
              : [{ steps: steps(withTiming, 10) }],
          },
        },
      }),
    )
  })
})

it('draws a violin first, and a box plot from the same answer', async () => {
  open()
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  expect(query.mock.calls[0][0].spec.includeStepTiming).toBe(false)

  const plot = await showTiming()
  expect(query).toHaveBeenCalledTimes(2)
  expect(query.mock.calls[1][0]).toEqual(
    expect.objectContaining({
      ...query.mock.calls[0][0],
      spec: { ...query.mock.calls[0][0].spec, includeStepTiming: true },
    }),
  )
  const violin = within(plot).getByRole('figure', { name: 'Conversion time violin plot' })
  const [many, few] = violin.querySelector('[data-violin]')?.children ?? []
  expect(many.querySelector('path')).toBeTruthy()
  expect(few.querySelectorAll('circle')).toHaveLength(3)
  expect(rows()).toEqual([
    ['cart → checkout', '200', expect.stringMatching(/^9s 98\dms$/)],
    ['checkout → cart (2)', '3', '20s'],
  ])

  fireEvent.click(within(plot).getByRole('button', { name: 'plot Violin plot' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Box plot' }))
  const box = within(plot).getByRole('figure', { name: 'Conversion time box plot' })
  expect(box.querySelector('[data-bar-whisker]')).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: 'view Time to convert' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Conversion' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(query.mock.calls[2][0].spec.includeStepTiming).toBe(false)
})

const pickStep = async (from: string, to: string) => {
  fireEvent.click(screen.getByRole('button', { name: `transition ${from}` }))
  fireEvent.click(await screen.findByRole('button', { name: to }))
}

it('compares breakdown values for the selected transition using the same answer', async () => {
  open(true)
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  await showTiming()
  expect(rows()).toEqual([
    ['Chrome', '200', expect.stringMatching(/^9s 98\dms$/)],
    ['Firefox', '200', expect.stringMatching(/^29s 98\dms$/)],
  ])
  await pickStep('cart → checkout', 'checkout → cart (2)')
  expect(rows()).toEqual([
    ['Chrome', '3', '20s'],
    ['Firefox', '3', '1m'],
  ])
  expect(query).toHaveBeenCalledTimes(2)
})

const funnelOf = (...series: MessageInitShape<typeof FunnelSeriesSchema>[]) =>
  create(QueryResponseSchema, { result: { case: 'funnel', value: { series } } })

it('asks for a newer server where this one sends no times to draw', async () => {
  const older = [
    { eventKind: 'cart', total: 300 },
    { eventKind: 'checkout', total: 3, timing: timedBefore([8, 9, 10]) },
    { eventKind: 'cart', total: 0 },
  ]
  query.mockResolvedValue(funnelOf({ steps: older }))
  open()
  await pickTiming()
  expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Conversion time distribution' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
})

it('has nothing to share where nobody got past the first step', async () => {
  const nobody = [
    { eventKind: 'cart', total: 300 },
    { eventKind: 'checkout', total: 0 },
    { eventKind: 'cart', total: 0 },
  ]
  query.mockResolvedValue(funnelOf({ steps: nobody }))
  open()
  await screen.findByRole('button', { name: 'Share' })
  const plot = await showTiming()
  expect(within(plot).getByRole('status').textContent).toBe('No conversions in this selection.')
  expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
})

it('says that a split may have more values than it draws', async () => {
  query.mockResolvedValue(
    funnelOf(...Array.from({ length: 25 }, (_, i) => ({ breakdown: { $browser: `b${i}` }, steps: steps(true, 10) }))),
  )
  open(true)
  await showTiming()
  expect(screen.getByText('Showing top 25. Additional breakdown values may be hidden.')).toBeTruthy()
})

it('stays up, at the step that was picked, while a changed question is asked', async () => {
  open(true)
  await showTiming()
  await pickStep('cart → checkout', 'checkout → cart (2)')
  let land = (_: unknown) => {}
  query.mockImplementation(() => new Promise(resolve => (land = resolve)))
  query.mockClear()
  fireEvent.click(screen.getByText('Bots hidden'))
  await waitFor(() => expect(query).toHaveBeenCalled())
  expect(rows()).toEqual([
    ['Chrome', '3', '20s'],
    ['Firefox', '3', '1m'],
  ])

  await act(async () => land(funnelOf({ breakdown: { $browser: 'Chrome' }, steps: steps(true, 40) })))
  expect(rows()).toEqual([['Chrome', '3', '1m 20s']])
})

it('names the steps of an answer as they were asked for, while others are', async () => {
  open()
  await showTiming()
  query.mockClear().mockImplementation(() => new Promise(() => {}))
  // Leaves cart and cart.
  fireEvent.click(document.querySelectorAll('button:has(.lucide-x)')[1])
  await waitFor(() => expect(query).toHaveBeenCalled())
  expect(rows().map(([name]) => name)).toEqual(['cart → checkout', 'checkout → cart (2)'])
})

it('waits for times where the answer that is still up is about one event', async () => {
  const answer = (events: number) =>
    funnelOf({ breakdown: { $browser: 'Chrome' }, steps: steps(true, 10).slice(0, events) })
  const asked = (events: number) => waitFor(() => expect(query.mock.lastCall?.[0].spec.events).toHaveLength(events))
  getFilterSchema.mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'checkout' }] }))
  // With step timing on, the question about one event asks for times too.
  open(true, 'ft=1')
  await showTiming()
  let land = (_: unknown) => {}
  query.mockImplementation(() => new Promise(resolve => (land = resolve)))
  for (const at of [2, 1]) fireEvent.click(document.querySelectorAll('button:has(.lucide-x)')[at])
  await asked(1)
  await act(async () => land(answer(1)))

  fireEvent.click(screen.getByRole('button', { name: 'Event' }))
  fireEvent.click(await screen.findByRole('option', { name: /checkout/ }))
  await asked(2)
  expect(screen.queryByRole('group', { name: 'Conversion time distribution' })).toBeNull()
  expect(screen.getByText('Loading')).toBeTruthy()

  await act(async () => land(answer(2)))
  expect(rows()).toEqual([['Chrome', '200', expect.stringMatching(/^9s 98\dms$/)]])
})
