import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { InsightType, type QueryRequest, QueryResponseSchema } from '@/api/genproto/shared/insights/v1/insights_pb'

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
const open = (breakdown = false) => {
  const events = ['cart', 'checkout', 'cart'].map(kind => ({ kind, filters: [] }))
  const search = [`it=${InsightType.FUNNEL}`, param('ef', events), ...(breakdown ? [param('bd', ['$browser'])] : [])]
  window.history.replaceState(null, '', `/insights?${search.join('&')}`)
  return render(<Insights />)
}

const timing = (value: number, count = 200n) => ({
  median: { seconds: BigInt(value) },
  p95: { seconds: BigInt(value + 3) },
  sampleSeconds:
    count === 3n ? [value - 2, value + 1, value + 3] : Array.from({ length: 128 }, (_, i) => value - 2 + i / 32),
  distribution: [{ count }],
})

const steps = (withTiming: boolean, value: number) => [
  { eventKind: 'cart', total: 300 },
  { eventKind: 'checkout', total: 200, timing: withTiming ? timing(value) : undefined },
  { eventKind: 'cart', total: 3, timing: withTiming ? timing(value * 2, 3n) : undefined },
]

const showTiming = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'view Conversion' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Time to convert' }))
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

it('draws the violin by default, then switches to the box plot using the same timing answer', async () => {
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
  const violinRows = violin.querySelector('[data-violin]')?.children
  expect(violinRows?.[0]?.querySelector('path')?.getAttribute('d')).toMatch(/^M/)
  expect(violinRows?.[1]?.querySelectorAll('circle')).toHaveLength(3)
  expect(within(violin).getByRole('row', { name: 'cart → checkout 200 10s 13s' })).toBeTruthy()
  expect(within(violin).getByRole('row', { name: 'checkout → cart (2) 3 20s 23s' })).toBeTruthy()

  fireEvent.click(within(plot).getByRole('button', { name: 'plot Violin plot' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Box plot' }))
  const box = within(plot).getByRole('figure', { name: 'Conversion time box plot' })
  expect(box.querySelector('[data-bar-whisker="boxMin-boxMax"]')).toBeTruthy()
  expect(
    within(box)
      .getAllByRole('listitem')
      .map(row => row.textContent),
  ).toEqual([
    expect.stringMatching(/^cart → checkout\. Minimum 8s, 25th percentile \(est\.\).*Median 10s/),
    expect.stringMatching(/^checkout → cart \(2\)\. Minimum 18s, 25th percentile 19s 500ms, Median 20s/),
  ])

  expect(query).toHaveBeenCalledTimes(2)

  fireEvent.click(screen.getByRole('button', { name: 'view Time to convert' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Conversion' }))
  await waitFor(() => expect(query).toHaveBeenCalledTimes(3))
  expect(query.mock.calls[2][0].spec.includeStepTiming).toBe(false)
})

it('compares breakdown values for the selected transition using the same answer', async () => {
  open(true)
  await waitFor(() => expect(query).toHaveBeenCalledTimes(1))
  const plot = await showTiming()
  expect(within(plot).getByRole('row', { name: 'Chrome 200 10s 13s' })).toBeTruthy()
  expect(within(plot).getByRole('row', { name: 'Firefox 200 30s 33s' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'transition cart → checkout' }))
  fireEvent.click(await screen.findByRole('button', { name: 'checkout → cart (2)' }))
  expect(within(plot).getByRole('row', { name: 'Chrome 3 20s 23s' })).toBeTruthy()
  expect(within(plot).getByRole('row', { name: 'Firefox 3 1m 1m 3s' })).toBeTruthy()
  expect(query).toHaveBeenCalledTimes(2)
})

it('shows the empty timing state when the answer contains counts only', async () => {
  query.mockResolvedValue(
    create(QueryResponseSchema, {
      result: { case: 'funnel', value: { series: [{ steps: steps(false, 10) }] } },
    }),
  )
  open()
  const plot = await showTiming()
  expect(within(plot).getByRole('status').textContent).toBe('Conversion durations are unavailable for this selection.')
  expect(within(plot).queryByRole('figure')).toBeNull()
})
