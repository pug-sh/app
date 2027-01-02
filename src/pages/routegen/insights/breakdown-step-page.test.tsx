import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type GetFilterSchemaResponse, GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import {
  AggregationType,
  type FunnelResultSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
  QueryResponseSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { insightsSearchFromSpec } from '@/lib/insights-link'
import { clickFound } from '@/test/click-found'
import { opened } from '@/test/insights-address'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'
import { timed } from '@/test/step-timing'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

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
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})

const Insights = (await import('./index.page')).default
const { LastStepSplit } = await import('./last-step-split')

const KINDS = ['product_viewed', 'added_to_cart', 'payment_started', 'order_paid']
const VIEWED_TO_STARTED = KINDS.slice(0, 3)

const open = ({ kinds = KINDS, by = [] as string[], more = '' } = {}) => {
  const events = kinds.map(kind => ({ kind, filters: [] }))
  const search = new URLSearchParams({ ef: JSON.stringify(events), it: String(InsightType.FUNNEL) })
  if (by.length > 0) search.set('bd', JSON.stringify(by))
  window.history.replaceState(null, '', `/insights?${search}${more}`)
  return render(<Insights />)
}

const answer = (result: MessageInitShape<typeof FunnelResultSchema>) =>
  create(QueryResponseSchema, { result: { case: 'funnel', value: result } })
const stepsOf = (kinds: string[], totals: number[]) => kinds.map((eventKind, i) => ({ eventKind, total: totals[i] }))
const BY_METHOD = {
  breakdownStep: 3,
  series: [
    { breakdown: { payment_method: 'card' }, steps: stepsOf(KINDS, [220, 220, 220, 130]) },
    { breakdown: { payment_method: 'upi' }, steps: stepsOf(KINDS, [180, 180, 180, 150]) },
    { beforeBreakdownStep: true, steps: stepsOf(KINDS, [600, 300, 0, 0]) },
  ],
}
// As a server that has the choice answers whatever it is asked.
const answers = async ({ spec }: QueryRequest) =>
  answer(spec?.breakdownStep === 3 ? BY_METHOD : { breakdownStep: spec?.breakdownStep, series: [] })

const requests = () => query.mock.calls.map(([request]) => request as QueryRequest)
const askedStep = () => requests().at(-1)?.spec?.breakdownStep
const inAddress = () => new URLSearchParams(window.location.search).get('bs')

// Every answer lists all of the project's events, as the server's do.
const named = (names: string[]) => names.map(name => ({ name, count: 5n }))
const sent = (...own: string[]) =>
  create(GetFilterSchemaResponseSchema, { events: named(KINDS), customPropertyKeys: named(own) })
const SENT: Record<string, GetFilterSchemaResponse> = {
  product_viewed: sent('product_id'),
  added_to_cart: sent('product_id', 'cart_id'),
  payment_started: sent('cart_id', 'payment_method'),
  order_paid: sent('payment_method', 'order_id'),
}
const answersFor = async ({ eventKind }: { eventKind: string }) => SENT[eventKind] ?? sent()

const STEP = /^value from step/
const chip = () => screen.queryByRole('button', { name: STEP })?.textContent
const openSteps = () => fireEvent.click(screen.getByRole('button', { name: STEP }))
const offered = () => within(screen.getByRole('dialog')).getAllByRole('button')
const pickStep = async (name: RegExp) => {
  openSteps()
  await act(async () => void fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name })))
}
const breakBy = async (property: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Breakdown' }))
  await clickFound(screen.findByRole('option', { name: new RegExp(`^${property}`) }))
}
const reads = (text: string) => screen.findByText(sentence(text))
const NOTHING_AFTER = 'Nothing comes after it, so there is no rate to compare.'
const handsOn = () =>
  ['Download CSV', 'Share', 'Add to dashboard'].filter(name => screen.queryByRole('button', { name }))
const addsToBoard = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add to dashboard' })

beforeEach(({ onTestFinished }) => {
  // At 0x0, as happy-dom lays everything out, a funnel draws nothing.
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  onTestFinished(() => void vi.restoreAllMocks())
  clearSchemaCache()
  getFilterSchema.mockReset().mockImplementation(answersFor)
  query.mockReset().mockImplementation(answers)
})

describe('the step that a funnel is split by', () => {
  it('is the first whose events have the property', async () => {
    open()
    await waitFor(() => expect(requests()).toHaveLength(1))
    expect(chip()).toBeUndefined()

    await breakBy('payment_method')
    await waitFor(() => expect(askedStep()).toBe(3))
    expect(chip()).toBe('value from step3. payment_started')
    expect(inAddress()).toBe('3')
    // Never by step 1 first, which would draw a chart of one part without a value.
    expect(requests().filter(({ spec }) => spec?.breakdowns.length === 1 && spec.breakdownStep !== 3)).toEqual([])
    expect(await reads('400 of 1K got to payment_started. Each funnel starts there.')).toBeTruthy()
    expect(handsOn()).toHaveLength(3)
  })

  // Nothing comes after the last one, and this one can bring the property once it comes in.
  it('is one that has not come in yet, rather than the last', async () => {
    const kinds = ['product_viewed', 'added_to_cart', 'express_started', 'order_paid']
    const steps = stepsOf(kinds, [1000, 700, 0, 0])
    const nobody = answer({ breakdownStep: 3, series: [{ beforeBreakdownStep: true, steps }] })
    query.mockImplementation(async request => (request.spec?.breakdownStep === 3 ? nobody : answers(request)))
    open({ kinds })
    await waitFor(() => expect(requests()).toHaveLength(1))
    await breakBy('payment_method')
    await waitFor(() => expect(askedStep()).toBe(3))
    expect(chip()).toBe('value from step3. express_started')
    expect(await reads('No express_started events yet')).toBeTruthy()
    expect(await reads('Nobody got to express_started, so there are no parts to compare.')).toBeTruthy()
  })

  it('says in its list which steps lack the property, and why it takes no last one', async () => {
    open({ by: ['payment_method'], more: '&bs=3' })
    await waitFor(() => expect(getFilterSchema).toHaveBeenCalledTimes(5))
    openSteps()
    await waitFor(() =>
      expect(offered().map(({ textContent }) => textContent)).toEqual([
        '1. product_viewedHas no payment_method',
        '2. added_to_cartHas no payment_method',
        '3. payment_started',
        '4. order_paidNothing comes after it to compare. Trends can break it down.',
      ]),
    )
    expect(offered().map(option => option.getAttribute('aria-disabled'))).toEqual(['false', 'false', 'false', 'true'])
  })

  // It can bring the property once it comes in.
  it('says nothing of a step whose event has not come in yet', async () => {
    const events = named(KINDS.filter(kind => kind !== 'added_to_cart'))
    getFilterSchema.mockImplementation(async ({ eventKind }) => {
      const { customPropertyKeys } = eventKind === 'added_to_cart' ? sent() : await answersFor({ eventKind })
      return create(GetFilterSchemaResponseSchema, { events, customPropertyKeys })
    })
    const steps = stepsOf(KINDS, [600, 0, 0, 0])
    query.mockResolvedValue(answer({ breakdownStep: 3, series: [{ beforeBreakdownStep: true, steps }] }))
    open({ by: ['payment_method'], more: '&bs=3' })
    expect(await reads('No added_to_cart events yet')).toBeTruthy()
    openSteps()
    await waitFor(() =>
      expect(offered().map(({ textContent }) => textContent)).toEqual([
        '1. product_viewedHas no payment_method',
        '2. added_to_cart',
        '3. payment_started',
        '4. order_paidNothing comes after it to compare. Trends can break it down.',
      ]),
    )
  })

  it('is asked for once another is picked, step 1 without its number', async () => {
    open({ by: ['payment_method'], more: '&bs=3' })
    await waitFor(() => expect(askedStep()).toBe(3))
    await pickStep(/^2\. added_to_cart/)
    await waitFor(() => expect(askedStep()).toBe(2))
    expect(inAddress()).toBe('2')
    await pickStep(/^1\. product_viewed/)
    await waitFor(() => expect(askedStep()).toBe(0))
    expect(inAddress()).toBeNull()
  })

  it('stays the first in a link from before there was a choice', async () => {
    open({ by: ['payment_method'] })
    await waitFor(() => expect(getFilterSchema).toHaveBeenCalledTimes(5))
    await waitFor(() => expect(requests()).toHaveLength(1))
    expect(askedStep()).toBe(0)
    expect(chip()).toBe('value from step1. product_viewed')
  })

  it('goes with the breakdown', async () => {
    open({ by: ['payment_method'], more: '&bs=3' })
    await waitFor(() => expect(askedStep()).toBe(3))
    const taken = screen.getByTitle('payment_method').closest('span.inline-flex')?.querySelector('button')
    await act(async () => void fireEvent.click(taken as Element))
    await waitFor(() => expect(askedStep()).toBe(0))
    expect(chip()).toBeUndefined()
    expect(inAddress()).toBeNull()
  })

  // It would answer by step 1, which is another question.
  it('has no chart from a server that knows no other than the first', async () => {
    query.mockResolvedValue(answer({ series: BY_METHOD.series.slice(0, 2) }))
    open({ by: ['payment_method'], more: '&bs=3' })
    expect(await screen.findByText("This server doesn't support this kind of chart yet")).toBeTruthy()
    expect(screen.queryByText('Highest conversion rate')).toBeNull()
    expect(handsOn()).toEqual([])
  })
})

// In a big project the properties of its events take seconds to read, and the form takes a breakdown meanwhile.
describe('the step of a breakdown that is added before its events are read', () => {
  const splitEarly = async () => {
    let read = () => {}
    let fail = (_: Error) => {}
    const late = new Promise<void>((resolve, reject) => {
      read = resolve
      fail = reject
    })
    getFilterSchema.mockImplementation(async ({ eventKind }) => {
      if (!eventKind) return sent('payment_method')
      await late
      return answersFor({ eventKind })
    })
    const unsplit = answer({ series: [{ steps: stepsOf(KINDS, [1000, 700, 400, 280]) }] })
    query.mockImplementation(async ({ spec }) => (spec?.breakdownStep === 3 ? answer(BY_METHOD) : unsplit))
    const page = open()
    await waitFor(() => expect(handsOn()).toHaveLength(3))
    await breakBy('payment_method')
    return { ...page, read: () => act(async () => read()), fail: () => act(async () => fail(new Error('down'))) }
  }

  // Whatever keeps the chart meanwhile would keep it by the wrong step.
  it('is asked for once it is found, and nothing is handed on before', async () => {
    const { read } = await splitEarly()
    expect(await screen.findByText('Loading')).toBeTruthy()
    expect(handsOn()).toEqual(['Add to dashboard'])
    expect(addsToBoard().disabled).toBe(true)

    await read()
    await waitFor(() => expect(handsOn()).toHaveLength(3))
    expect(addsToBoard().disabled).toBe(false)
    expect(chip()).toBe('value from step3. payment_started')
    expect(requests().map(({ spec }) => [spec?.breakdowns.length, spec?.breakdownStep])).toEqual([
      [0, 0],
      [1, 3],
    ])
  })

  it('is the first once they could not be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { fail } = await splitEarly()
    await fail()
    await waitFor(() => expect(handsOn()).toHaveLength(3))
    expect(addsToBoard().disabled).toBe(false)
    expect(chip()).toBe('value from step1. product_viewed')
    expect(askedStep()).toBe(0)
  })

  it('is found by whoever opens its address', async () => {
    const { unmount } = await splitEarly()
    const { search } = window.location
    unmount()
    clearSchemaCache()
    getFilterSchema.mockImplementation(answersFor)
    window.history.replaceState(null, '', `/insights${search}`)
    render(<Insights />)
    await waitFor(() => expect(askedStep()).toBe(3))
    expect(chip()).toBe('value from step3. payment_started')
  })
})

// Whoever never got to it took their time to the steps before, which no plot of the parts shows.
it('has no times to share where nobody got to the step', async () => {
  const [viewed, added, ...later] = stepsOf(KINDS, [600, 300, 0, 0])
  const steps = [viewed, { ...added, timing: timed([8, 9, 10], 300) }, ...later]
  query.mockResolvedValue(answer({ breakdownStep: 3, series: [{ beforeBreakdownStep: true, steps }] }))
  open({ by: ['payment_method'], more: '&bs=3' })
  await waitFor(() => expect(handsOn()).toHaveLength(3))
  fireEvent.click(screen.getByRole('button', { name: 'view Conversion' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Time to convert' }))
  await waitFor(() => expect(handsOn()).toEqual(['Download CSV', 'Add to dashboard']))
  expect(await reads('Nobody got to payment_started, so there are no parts to compare.')).toBeTruthy()
})

describe('a split by the last step', () => {
  const TREND = 'See payment_started by payment_method in Trends'

  it('is no chart, and leads to the trend that has the answer', async () => {
    open({ kinds: VIEWED_TO_STARTED })
    await waitFor(() => expect(requests()).toHaveLength(1))
    await breakBy('payment_method')
    expect(
      await reads(`Only payment_started has payment_method, and it is the last step. ${NOTHING_AFTER}`),
    ).toBeTruthy()
    expect(chip()).toBe('value from step3. payment_started')
    // No server takes such a query, nor a tile with it.
    expect(requests().filter(({ spec }) => spec?.breakdowns.length)).toEqual([])
    expect(handsOn()).toEqual(['Add to dashboard'])
    const add = screen.getByRole('button', { name: 'Add to dashboard' }) as HTMLButtonElement
    expect(add.disabled).toBe(true)
    expect(add.title).toBe('Fix the query first. Nothing comes after the last step to compare.')

    const link = screen.getByText(sentence(TREND)).closest('a')
    const { spec } = opened(link?.getAttribute('href')?.split('?')[1] ?? '')
    expect(spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'payment_started' }, aggregation: AggregationType.UNIQUE_USERS }],
      breakdowns: [{ property: 'payment_method' }],
      breakdownStep: 0,
    })
  })

  // Those of an event that was just picked come in after it.
  it('names the property once those of every step are known, on a page that a browser has translated', () => {
    const spec = create(InsightQuerySpecSchema, {
      insightType: InsightType.FUNNEL,
      events: VIEWED_TO_STARTED.map(kind => ({ event: { kind } })),
      breakdowns: [{ property: 'payment_method' }],
    })
    const says = (known: Partial<typeof SENT>) => (
      <LastStepSplit
        spec={spec}
        schemaOf={kind => known[kind]}
        nameOf={kind => kind}
        range={undefined}
        granularity={Granularity.DAY}
        exactStart={false}
      />
    )
    const { container, rerender } = render(says({ payment_started: SENT.payment_started }))
    expect(container.textContent).toBe(`payment_started is the last step. ${NOTHING_AFTER}`)
    translatePage(container)
    rerender(says(SENT))
    expect(container.textContent).toBe(
      `Only payment_started has payment_method, and it is the last step. ${NOTHING_AFTER}`,
    )
  })

  // A try is a person and a value, and a trend counts one or the other.
  it('leads nowhere where the funnel counts tries', async () => {
    open({ kinds: VIEWED_TO_STARTED, by: ['payment_method'], more: '&bs=3&fp=order_id' })
    expect(
      await reads(`Only payment_started has payment_method, and it is the last step. ${NOTHING_AFTER}`),
    ).toBeTruthy()
    expect(screen.queryByText(sentence(TREND))).toBeNull()
  })

  it.each([true, false])('starts the trend where the funnel does, within a bar: %s', async exactStart => {
    const spec = create(InsightQuerySpecSchema, {
      insightType: InsightType.FUNNEL,
      events: VIEWED_TO_STARTED.map(kind => ({ event: { kind } })),
      breakdowns: [{ property: 'payment_method' }],
      breakdownStep: 3,
    })
    const range = { from: new Date('2026-05-01T12:30:00Z'), to: new Date('2026-05-08T12:30:00Z') }
    const search = insightsSearchFromSpec(spec, range, Granularity.DAY, { exactStart })
    window.history.replaceState(null, '', `/insights?${search}`)
    render(<Insights />)
    const link = (await reads(TREND)).closest('a')
    const trend = opened(link?.getAttribute('href')?.split('?')[1] ?? '')
    expect(trend).toMatchObject({ exactStart, timeRange: range, granularity: Granularity.DAY })
  })

  it('goes by another once there is one that has the property', async () => {
    open({ kinds: VIEWED_TO_STARTED, by: ['payment_method'] })
    await waitFor(() => expect(requests()).toHaveLength(1))
    await pickStep(/^2\. added_to_cart/)
    await waitFor(() => expect(askedStep()).toBe(2))
    expect(screen.queryByText(sentence(TREND))).toBeNull()
  })

  it('is still looked up while nobody knows what the events have', async () => {
    let land = (_: GetFilterSchemaResponse) => {}
    const late = new Promise<GetFilterSchemaResponse>(resolve => (land = resolve))
    getFilterSchema.mockImplementation(request =>
      request.eventKind === 'payment_started' ? late : answersFor(request),
    )
    // As somebody leaves it who took out the step after it.
    open({ kinds: VIEWED_TO_STARTED, by: ['cart_id'], more: '&bs=3' })
    expect(await screen.findByText('Loading')).toBeTruthy()
    expect(requests()).toEqual([])
    await act(async () => land(SENT.payment_started))
    await waitFor(() => expect(askedStep()).toBe(2))
  })
})

it('marks its own text, and leaves the names of events and properties alone', async () => {
  speakTestLanguage()
  open({ by: ['payment_method'], more: '&bs=3' })
  const line = `400 ${wide('of')} 1000 ${wide('got to')} payment_started. ${wide('Each funnel starts there')}.`
  await waitFor(() => expect(screen.getByText(sentence(/payment_started\. /)).textContent).toBe(line))
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${wide('value from step')}`) }))
  await waitFor(() => expect(offered()[0].textContent).toBe(`1. product_viewed${wide('Has no')} payment_method`))
  // The letters of the steps' rows.
  expect(unmarkedTexts()).toEqual(['A', 'B', 'C', 'D'])
})
