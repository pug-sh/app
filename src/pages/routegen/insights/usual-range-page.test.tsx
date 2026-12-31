import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  Granularity,
  type QueryRequest,
  QueryRequestSchema,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'

const { rpc } = vi.hoisted(() => ({ rpc: { query: vi.fn(), getFilterSchema: vi.fn(), list: vi.fn() } }))

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { insightsRPCAtom: atom(rpc), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default

const JAN_6 = Date.UTC(2026, 0, 6)
const DAYS = [0, 1, 2].map(day => timestampFromDate(new Date(JAN_6 + day * 86_400_000)))
const visit = { kind: 'page_view', filters: [] }
const signup = { kind: 'signup', filters: [] }
const RATE = { ef: [visit, signup].map(row => ({ ...row, hidden: true })), fm: [{ expression: 'B / A', name: '' }] }

const open = async (params: Record<string, string | object[]>) => {
  const written = Object.entries(params).map(([key, value]) => [
    key,
    typeof value === 'string' ? value : JSON.stringify(value),
  ])
  const range = { tf: String(JAN_6), tt: String(Date.UTC(2026, 0, 11) - 1) }
  window.history.replaceState(
    null,
    '',
    `/insights?${new URLSearchParams({ ...range, ...Object.fromEntries(written) })}`,
  )
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Insights />
      </Provider>,
    )
  })
}
const requests = () => rpc.query.mock.calls.map(([request]) => request as QueryRequest)
const asked = (count: number) => waitFor(() => expect(requests()).toHaveLength(count))
// Longer than the page waits before it asks.
const quiet = () => act(() => new Promise<void>(resolve => void setTimeout(resolve, 400)))
const withIt = () => requests().map(({ spec }) => spec?.includeUsualRange)
const inAddress = () => new URLSearchParams(window.location.search).get('ur')
const chip = () => screen.getByRole('button', { name: /^analysis/ })
const openMenu = async () => {
  fireEvent.click(chip())
  await screen.findByRole('checkbox', { name: 'Usual range' })
}
const box = () => screen.getByRole('checkbox', { name: 'Usual range' })
const isOn = () => box().getAttribute('aria-checked') === 'true'
const isOff = () => box().getAttribute('aria-disabled') === 'true' || box().hasAttribute('data-disabled')
const drawn = () => [
  document.querySelectorAll('g.chart-band').length,
  document.body.textContent?.includes('Shaded band is the usual range'),
]
const pick = async (name: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await act(async () => fireEvent.click(screen.getByRole('button', { name: option })))
}
// The form's crosses, which hold an icon alone.
const remove = (at: number) =>
  act(async () => void fireEvent.click(document.querySelectorAll('button:has(.lucide-x)')[at]))

beforeEach(() => {
  rpc.getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'page_view' }, { name: 'signup' }] }))
  rpc.query.mockReset().mockImplementation(async ({ spec }: QueryRequest) =>
    create(QueryResponseSchema, {
      result: {
        case: 'trends',
        value: {
          series: spec?.events.map(({ event }, eventIndex) => ({
            eventKind: event?.kind,
            eventIndex,
            total: 9,
            points: DAYS.map(time => ({ time, value: 3 })),
          })),
          usualRange: spec?.includeUsualRange ? { points: DAYS.map(time => ({ time, low: 1, high: 5 })) } : undefined,
        },
      },
    }),
  )
})

it('is asked for once its box is ticked, and is in the address', async () => {
  await open({ ef: [signup] })
  await asked(1)
  await openMenu()
  expect([isOn(), isOff(), chip().textContent]).toEqual([false, false, 'analysisNone'])

  fireEvent.click(box())
  await asked(2)
  expect(validator.validate(QueryRequestSchema, requests()[1]).kind).toBe('valid')
  expect([isOn(), inAddress(), chip().textContent]).toEqual([true, '1', 'analysisUsual range'])

  fireEvent.click(box())
  await asked(3)
  expect([isOn(), inAddress(), chip().textContent]).toEqual([false, null, 'analysisNone'])
  expect(withIt()).toEqual([false, true, false])
})

it('is drawn with its answer, and goes as soon as its box is unticked', async () => {
  await open({ ef: [signup] })
  await asked(1)
  await openMenu()
  expect(drawn()).toEqual([0, false])
  fireEvent.click(box())
  await waitFor(() => expect(drawn()).toEqual([1, true]))

  rpc.query.mockImplementation(() => new Promise(() => {}))
  fireEvent.click(box())
  expect(drawn()).toEqual([0, false])
})

// The server sends no row for a count of 0, and says all the same what is usual there.
it.each<[string, Record<string, string | object[]>]>([
  ['an event', { ef: [signup] }],
  ['a formula', { ...RATE, fm: [{ expression: 'A + B', name: '' }] }],
])('is over a line at zero for %s that has stopped, and not over an empty period', async (_, params) => {
  const usualRange = { points: DAYS.map(time => ({ time, low: 52, high: 76 })) }
  rpc.query.mockResolvedValue(create(QueryResponseSchema, { result: { case: 'trends', value: { usualRange } } }))
  const isEmpty = () => document.body.textContent?.includes('No events recorded in this period')
  await open({ ...params, ur: '1' })
  await waitFor(() => expect(drawn()).toEqual([1, true]))
  expect(isEmpty()).toBe(false)

  await pick('view Line', 'Bar (grouped)')
  expect([...drawn(), isEmpty()]).toEqual([0, false, true])
  await pick('view Bar (grouped)', 'Line')
  expect([...drawn(), isEmpty()]).toEqual([1, true, false])
  await openMenu()
  fireEvent.click(box())
  expect(drawn()).toEqual([0, false])
  await waitFor(() => expect(isEmpty()).toBe(true))
})

it('asks nothing again for bars or an average, which only draw without it', async () => {
  await open({ ef: [signup], ur: '1' })
  await asked(1)
  await waitFor(() => expect(drawn()).toEqual([1, true]))
  await pick('view Line', 'Bar (grouped)')
  expect(drawn()).toEqual([0, false])
  await openMenu()
  expect([isOn(), isOff(), chip().textContent]).toEqual([false, true, 'analysisNone'])
  expect(screen.getByRole('checkbox', { description: 'Needs a line or area chart' })).toBe(box())

  await pick('view Bar (grouped)', 'Area')
  expect(drawn()).toEqual([1, true])
  await openMenu()
  expect([isOn(), isOff(), chip().textContent]).toEqual([true, false, 'analysisUsual range'])
  fireEvent.click(screen.getByRole('button', { name: '7-day average' }))
  expect([isOn(), isOff(), chip().textContent]).toEqual([false, true, 'analysis7-day average'])
  expect(drawn()).toEqual([0, false])
  expect(screen.getByRole('checkbox', { description: 'Not with an average or a running total' })).toBe(box())
  fireEvent.click(screen.getByRole('button', { name: 'None' }))
  expect([isOn(), isOff()]).toEqual([true, false])
  expect(drawn()).toEqual([1, true])

  await quiet()
  expect(withIt()).toEqual([true])
})

it('is left out while a second event is there, and is back without it', async () => {
  await open({ ef: [signup, visit], ur: '1' })
  await asked(1)
  await openMenu()
  expect([isOn(), inAddress()]).toEqual([false, '1'])
  await remove(1)
  await asked(2)
  await openMenu()
  expect([isOn(), inAddress()]).toEqual([true, '1'])
  expect(withIt()).toEqual([false, true])
})

it('takes the formula along, and what it hides, once the formula is written', async () => {
  await open({ ...RATE, ur: '1' })
  await asked(1)
  await openMenu()
  const type = (value: string) => fireEvent.change(screen.getByLabelText('Formula'), { target: { value } })
  type('B / A *')
  await asked(2)
  expect(isOn()).toBe(true)
  type('B / A * 100')
  await asked(3)

  const hidden = [{ hidden: true }, { hidden: true }]
  const shown = [{ hidden: false }, { hidden: false }]
  expect(requests().map(({ spec }) => spec)).toMatchObject([
    { formulas: [{ expression: 'B / A' }], events: hidden, includeUsualRange: true },
    { formulas: [], events: shown, includeUsualRange: false },
    { formulas: [{ expression: 'B / A * 100' }], events: hidden, includeUsualRange: true },
  ])
  for (const request of requests()) expect(validator.validate(QueryRequestSchema, request).kind).toBe('valid')
})

// The line changes at once, over the counts that are here. Its range takes another answer.
it('is gone from a rewritten formula until its own answer is in', async () => {
  await open({ ...RATE, ur: '1' })
  await waitFor(() => expect(drawn()).toEqual([1, true]))
  let arrive = () => {}
  const held = new Promise<void>(resolve => {
    arrive = resolve
  })
  const serve = rpc.query.getMockImplementation()
  rpc.query.mockImplementation(async request => {
    await held
    return serve?.(request)
  })
  fireEvent.change(screen.getByLabelText('Formula'), { target: { value: 'B / A * 100' } })
  expect(drawn()).toEqual([0, false])
  await asked(2)
  expect(drawn()).toEqual([0, false])

  arrive()
  await waitFor(() => expect(drawn()).toEqual([1, true]))
})

it('asks nothing again while a formula is written, or its events are hidden, with the range off', async () => {
  await open(RATE)
  await asked(1)
  fireEvent.change(screen.getByLabelText('Formula'), { target: { value: 'B / A * 100' } })
  fireEvent.click(screen.getAllByRole('button', { name: 'Hide from the chart', pressed: true })[0])
  await quiet()
  expect(requests()).toHaveLength(1)
})

it.each([
  ['two events', { ef: [signup, visit] }, 'Needs one event and no breakdown'],
  ['a breakdown', { ef: [signup], bd: ['$country'] }, 'Needs one event and no breakdown'],
  [
    'a formula beside a line',
    { ...RATE, ef: [{ ...visit, hidden: true }, signup] },
    'Needs one formula, every event hidden and no breakdown',
  ],
  ['months', { ef: [signup], gr: String(Granularity.MONTH) }, 'Only by hour, day or week'],
] as [string, Record<string, string | object[]>, string][])(
  'is off for %s, which it says',
  async (_, params, reason) => {
    await open({ ...params, ur: '1' })
    await asked(1)
    await openMenu()
    expect([isOn(), isOff(), chip().textContent]).toEqual([false, true, 'analysisNone'])
    expect(screen.getByRole('checkbox', { description: reason })).toBe(box())
  },
)
