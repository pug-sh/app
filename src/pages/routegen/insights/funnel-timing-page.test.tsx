import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type FunnelSeriesSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { sentence } from '@/test/sentence'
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

describe('a funnel split by its second step', () => {
  const splitBySecond = (...series: MessageInitShape<typeof FunnelSeriesSchema>[]) => {
    query.mockResolvedValue(
      create(QueryResponseSchema, { result: { case: 'funnel', value: { breakdownStep: 2, series } } }),
    )
    open(true, 'bs=2')
  }
  const NEVER = {
    beforeBreakdownStep: true,
    steps: steps(false, 0).map((step, i) => ({ ...step, total: i ? 0 : 100 })),
  }

  it('has the times from there on, by the names of the whole funnel and without whoever never got there', async () => {
    const [, ...later] = steps(true, 10)
    splitBySecond({ breakdown: { $browser: 'Chrome' }, steps: [{ eventKind: 'cart', total: 200 }, ...later] }, NEVER)
    await showTiming()
    expect(screen.getByRole('table').querySelector('caption')?.textContent).toBe('checkout → cart (2)')
    expect(rows()).toEqual([['Chrome', '3', '20s']])
  })

  it('says so where nobody got there, and draws no plot', async () => {
    splitBySecond(NEVER)
    await pickTiming()
    const line = sentence('Nobody got to checkout, so there are no parts to compare.')
    expect(await screen.findByText(line)).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Conversion time distribution' })).toBeNull()
  })
})

describe('a split funnel', () => {
  // As the server sends them: the rest of them first, then by value.
  const PEOPLE = { $others: 900, Brave: 20, Chrome: 300, Edge: 40, Firefox: 40, Opera: 5, Safari: 120 }
  const LARGEST_FIRST = ['Chrome', 'Safari', 'Edge', 'Firefox', 'Brave', 'Opera']
  const openSplit = async () => {
    const series = Object.entries(PEOPLE).map(([$browser, people]) => ({
      breakdown: { $browser },
      steps: [
        { eventKind: 'cart', total: people },
        // The server measures no times for the rest.
        { eventKind: 'checkout', total: 3, timing: $browser === '$others' ? undefined : timed([8, 9, 10]) },
        { eventKind: 'cart', total: 0 },
      ],
    }))
    query.mockResolvedValue(funnelOf(...series))
    open(true)
    await screen.findByText('Most conversions')
  }
  const inView = (selector: string) => {
    const view = screen.getByText('Most conversions').closest('.space-y-4')
    return [...(view?.querySelectorAll<HTMLElement>(selector) ?? [])]
  }
  // The name and the colour of each part, in the drawing and in the list under it.
  const drawn = () => inView('.rounded-full').map(dot => [dot.nextElementSibling?.textContent, dot.style.background])
  const listed = () =>
    inView('.group').map(row => [
      row.querySelector('[translate="no"]')?.textContent,
      (row.firstElementChild as HTMLElement).style.borderColor,
    ])

  it('has its largest parts first, and the rest of them last, however it is drawn', async () => {
    await openSplit()
    expect(listed().map(([name]) => name)).toEqual([...LARGEST_FIRST, '(others)'])
    expect(drawn().map(([name]) => name)).toEqual(LARGEST_FIRST.slice(0, 4))
    await showTiming()
    expect(rows().map(([name]) => name)).toEqual([...LARGEST_FIRST, '(others)'])
  })

  it('has each part in one colour, whichever are ticked and however it is drawn', async () => {
    await openSplit()
    const parts = listed()
    expect(drawn()).toEqual(parts.slice(0, 4))
    const press = (name: string) => fireEvent.click(screen.getAllByText(name).at(-1) as HTMLElement)
    press('Chrome')
    press('Brave')
    expect(drawn()).toEqual(parts.slice(1, 5))
    expect(listed()).toEqual(parts)

    const plot = await showTiming()
    const colors = parts.slice(0, LARGEST_FIRST.length).map(([, color]) => color)
    // So few times are drawn as dots.
    const violins = [...plot.querySelectorAll('[data-violin] > g')]
    expect(violins.map(violin => violin.querySelector('circle')?.getAttribute('fill'))).toEqual(colors)
    fireEvent.click(within(plot).getByRole('button', { name: 'plot Violin plot' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Box plot' }))
    const boxes = [...plot.querySelectorAll('[data-bar-whisker] > g')]
    expect(boxes.map(box => box.getAttribute('color'))).toEqual(colors)
  })
})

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
