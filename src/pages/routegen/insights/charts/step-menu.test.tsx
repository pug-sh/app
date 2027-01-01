import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { asks, opened } from '@/test/insights-address'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import type { OncePer } from '../once-per'
import type { FunnelSeriesData } from './funnel-chart'

vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}) }
})

const { PartLinksProvider } = await import('./part-links')
const { FunnelBreakdownView, FunnelChart } = await import('./funnel-chart')

const KINDS = ['product_viewed', 'added_to_cart', 'payment_started', 'order_paid']
const WEEK = { from: new Date(2026, 2, 1, 10, 30), to: new Date(2026, 2, 8) }

type SpecInit = Omit<MessageInitShape<typeof InsightQuerySpecSchema>, '$typeName' | '$unknown'>
const checkout = (over: SpecInit = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    events: KINDS.map(kind => ({ event: { kind } })),
    conversionWindow: { seconds: 604_800n },
    ...over,
  })
const counted = (counts: number[], over: Partial<FunnelSeriesData> = {}): FunnelSeriesData => ({
  label: 'All',
  color: '#888888',
  breakdown: {},
  steps: counts.map((count, i) => ({ name: KINDS[i], count })),
  ...over,
})
const COUNTS = [1000, 700, 400, 280]
const perOrder = (skipped: number): OncePer => ({
  property: 'order_id',
  steps: COUNTS.map(events => ({ events, skipped })),
})

const chart = (series = [counted(COUNTS)], spec = checkout(), oncePer?: OncePer) => (
  <PartLinksProvider spec={spec} range={WEEK}>
    <FunnelChart series={series} oncePer={oncePer} />
  </PartLinksProvider>
)

const step = (name: string) => screen.getByRole('button', { name })
const names = () => screen.queryAllByRole('button').map(button => button.getAttribute('aria-label'))
const BY_MOUSE = { detail: 1, clientX: 300, clientY: 200 }
const pressWithFinger = (button: HTMLElement) => {
  fireEvent.pointerDown(button, { pointerType: 'touch' })
  fireEvent.mouseEnter(button)
  fireEvent.click(button, BY_MOUSE)
}
const items = (menu = screen.getByRole('menu')) => within(menu).getAllByRole('menuitem')
const texts = () => items().map(({ textContent }) => textContent)
const INSTEAD = 'See what they did instead'
const leadsTo = (item: HTMLElement) => {
  const { pathname, search } = new URL(item.getAttribute('href') ?? '', window.location.origin)
  const { funnelPeople, eventFilters, timeRange } = readFilterQueryParams(search)
  const { spec, ...people } = funnelPeople ?? {}
  return { pathname, spec: spec && asks(spec), people, eventFilters, timeRange, bots: readIncludeBotsParam(search) }
}
const boxOf = (name: string) => screen.queryByText(name, { selector: 'p' })

beforeEach(() => void vi.mocked(trackFeature).mockClear())

describe('pressing a step of a funnel', () => {
  it('leads to who completed it and to who dropped off before it, by the whole query of the chart', () => {
    const spec = checkout({ includeBots: true, sameProperties: ['order_id'] })
    render(chart(undefined, spec))
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)

    expect(screen.getByRole('menu', { name: 'payment_started' })).toBeTruthy()
    // A funnel that counts each order once is about no people whose paths could follow.
    expect(texts()).toEqual(['See who completed it400', 'See who dropped off before it300'])
    const of = (side: string) => ({
      pathname: '/profiles',
      spec: asks(spec),
      people: { side, step: 3 },
      eventFilters: [],
      timeRange: WEEK,
      // The funnel's own query says it.
      bots: false,
    })
    expect(items().map(leadsTo)).toMatchObject([of('completed'), of('before')])
  })

  it('leads to what those did who dropped off before it, and counts that as a use of its own', async () => {
    window.history.replaceState(null, '', '/insights')
    render(chart())
    fireEvent.click(step('added_to_cart: 700'), BY_MOUSE)
    const item = screen.getByRole('menuitem', { name: INSTEAD })
    const { spec, timeRange } = opened(item.getAttribute('href')?.split('?')[1] ?? '')
    expect(spec.userFlow).toMatchObject({
      after: { kind: 'product_viewed' },
      before: { kind: 'added_to_cart' },
      within: { seconds: 604_800n },
      didNotArrive: true,
    })
    expect(timeRange).toMatchObject(WEEK)

    await act(async () => void fireEvent.click(item))
    // Insights reads its address only as it mounts, and it is the page that this funnel can be on.
    expect(window.history.state).toEqual({ openedChart: expect.any(Number), hasSkippers: false })
    const seeInstead = { featureId: 'chart.see_instead', featureName: INSTEAD }
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[seeInstead]])
  })

  // The paths start at the step before, which people can do without the ones before that.
  it('tells the page from the third step on that it has people whom the funnel leaves out', async () => {
    window.history.replaceState(null, '', '/insights')
    render(chart())
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: INSTEAD })))
    expect(window.history.state).toEqual({ openedChart: expect.any(Number), hasSkippers: true })
  })

  it('has nobody dropping off before the first', () => {
    render(chart())
    fireEvent.click(step('product_viewed: 1K'), BY_MOUSE)
    expect(texts()).toEqual(['See who completed it1K'])
  })

  it('leaves out a side with nobody on it, and has no menu where both are empty', () => {
    render(chart([counted([9, 9, 0, 0])]))
    expect(names()).toEqual(['product_viewed: 9', 'added_to_cart: 9', 'payment_started: 0'])
    fireEvent.click(step('added_to_cart: 9'), BY_MOUSE)
    expect(texts()).toEqual(['See who completed it9'])
    fireEvent.click(step('payment_started: 0'), BY_MOUSE)
    expect(texts()).toEqual(['See who dropped off before it9', INSTEAD])
  })

  it('tells two steps with the same event apart', () => {
    const steps = [9, 5].map(count => ({ name: 'page_view', count }))
    render(chart([counted([], { steps })], checkout({ events: steps.map(() => ({ event: { kind: 'page_view' } })) })))
    expect(names()).toEqual(['page_view: 9', 'page_view (2): 5'])
    fireEvent.click(step('page_view (2): 5'), BY_MOUSE)
    expect(leadsTo(items()[0]).people).toEqual({ side: 'completed', step: 2 })
  })

  it('counts a use of it', async () => {
    render(chart())
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    await act(async () => void fireEvent.click(items()[1]))
    const seePeople = { featureId: 'chart.see_people', featureName: 'See people' }
    expect(vi.mocked(trackFeature).mock.calls).toEqual([[seePeople, { openedFrom: 'step' }]])
  })

  it.each([
    ['fewer people', [1000, 700, 390, 270]],
    ['nobody any more', [1000, 700, 0, 0]],
  ])('keeps what it opened for while a new answer comes in: %s', (_, counts) => {
    const { rerender } = render(chart())
    pressWithFinger(step('payment_started: 400'))
    rerender(chart([counted(counts)]))
    expect(texts()).toEqual(['See who completed it400', 'See who dropped off before it300', INSTEAD])
    expect(screen.getByRole('menu').textContent).toContain('From start40.0%')
  })
})

describe('a split funnel', () => {
  const by = (method: string, label: string, counts: number[]) =>
    counted(counts, { label, breakdown: { payment_method: method } })
  const split = checkout({ breakdowns: [{ property: 'payment_method' }] })

  it("leads to one part's people, and never from (others), which is many values at once", () => {
    const series = [by('upi', 'UPI', [90, 80, 70, 60]), by('$others', '(others)', [30, 20, 10, 5])]
    render(
      <PartLinksProvider spec={split} range={WEEK}>
        <FunnelBreakdownView series={series} />
      </PartLinksProvider>,
    )
    expect(names()).toEqual(
      ['product_viewed: 90', 'added_to_cart: 80', 'payment_started: 70', 'order_paid: 60'].map(name => `UPI · ${name}`),
    )
    fireEvent.click(step('UPI · order_paid: 60'), BY_MOUSE)
    expect(screen.getByRole('menu', { name: 'UPI · order_paid' })).toBeTruthy()
    expect(items().map(item => leadsTo(item).people)).toEqual([
      { side: 'completed', step: 4, part: { payment_method: 'upi' } },
      { side: 'before', step: 4, part: { payment_method: 'upi' } },
    ])
  })

  it('leads to the people without the property too', () => {
    render(chart([by('', '(not set)', [9, 5])], split))
    fireEvent.click(step('(not set) · added_to_cart: 5'), BY_MOUSE)
    expect(leadsTo(items()[0]).people).toEqual({ side: 'completed', step: 2, part: { payment_method: '' } })
  })
})

describe('a funnel split by its third step', () => {
  const split = checkout({ breakdowns: [{ property: 'payment_method' }], breakdownStep: 3 })
  const part = { payment_method: 'upi' }
  const draw = (spec: ReturnType<typeof checkout> | undefined = split) => {
    const steps = [180, 150].map((count, i) => ({ name: KINDS[i + 2], count }))
    const never = counted([600, 200], { breakdown: undefined, neverGotTo: 'payment_started' })
    return render(
      <PartLinksProvider spec={spec} range={WEEK}>
        <FunnelBreakdownView series={[counted([], { label: 'UPI', breakdown: part, firstStep: 3, steps }), never]} />
      </PartLinksProvider>,
    )
  }
  const never = () => screen.getByRole('button', { name: /^Never got to/ })

  // Whoever has a value got to that step.
  it('leads to a part by the steps of the whole funnel, with nobody who dropped off before its first', () => {
    const { unmount } = draw()
    fireEvent.click(step('UPI · payment_started: 180'), BY_MOUSE)
    expect(items().map(item => leadsTo(item).people)).toEqual([{ side: 'completed', step: 3, part }])
    unmount()
    draw()
    fireEvent.click(step('UPI · order_paid: 150'), BY_MOUSE)
    expect(items().map(item => leadsTo(item).people)).toEqual([
      { side: 'completed', step: 4, part },
      { side: 'before', step: 4, part },
    ])
  })

  it('leads to whoever never got to the step', () => {
    draw()
    fireEvent.click(never(), BY_MOUSE)
    expect(texts()).toEqual(['See people'])
    expect(leadsTo(items()[0]).people).toEqual({ side: 'never', step: 3 })
  })

  it('has no button for them where the chart leads nowhere', () => {
    render(
      <PartLinksProvider spec={undefined} range={WEEK}>
        <FunnelBreakdownView series={[counted([600, 200], { neverGotTo: 'payment_started' })]} />
      </PartLinksProvider>,
    )
    expect(names()).toEqual([])
  })
})

// A shared page and a tile being edited give no links.
it('has nothing to press where the chart leads nowhere', () => {
  render(
    <PartLinksProvider spec={undefined} range={WEEK}>
      <FunnelChart series={[counted(COUNTS)]} />
    </PartLinksProvider>,
  )
  expect(names()).toEqual([])
})

describe('the box with the numbers of a step', () => {
  it('is there under the pointer, on a step that leads nowhere too', () => {
    const { container } = render(chart([counted([9, 0, 0])]))
    fireEvent.mouseEnter(step('product_viewed: 9'))
    expect(boxOf('product_viewed')).toBeTruthy()
    fireEvent.mouseLeave(step('product_viewed: 9'))
    expect(boxOf('product_viewed')).toBeNull()
    const last = container.querySelector('.grid-flow-col')?.lastElementChild as HTMLElement
    fireEvent.mouseEnter(last)
    expect(boxOf('payment_started')).toBeTruthy()
  })

  it('makes room for the menu under a mouse', () => {
    render(chart())
    fireEvent.mouseEnter(step('payment_started: 400'))
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    expect(boxOf('payment_started')).toBeNull()
  })

  // Two boxes would cover the chart on a phone.
  it('is part of the menu that a finger opens, without the counts that the entries have', () => {
    render(chart())
    pressWithFinger(step('payment_started: 400'))
    expect(boxOf('payment_started')).toBeNull()
    expect(texts()).toEqual(['See who completed it400', 'See who dropped off before it300', INSTEAD])
    const rates = 'From start40.0%likely 37.0–43.1%From previous57.1%likely 53.4–60.8%'
    expect(screen.getByRole('menu').textContent).toBe(`payment_started${rates}${texts().join('')}`)
  })

  it('has no place in the menu of a mouse or a key', () => {
    render(chart())
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    expect(screen.getByRole('menu').textContent).toBe(`payment_started${texts().join('')}`)
    fireEvent.click(step('order_paid: 280'))
    expect(screen.getByRole('menu').textContent).toBe(`order_paid${texts().join('')}`)
  })

  it('does not come up behind a finger that puts the menu away, and does under a mouse that comes next', async () => {
    render(chart())
    const button = step('payment_started: 400')
    pressWithFinger(button)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(boxOf('payment_started')).toBeNull()

    fireEvent.pointerEnter(button, { pointerType: 'mouse' })
    fireEvent.mouseEnter(button)
    expect(boxOf('payment_started')).toBeTruthy()
  })

  it('comes up under a finger on a step without a menu', () => {
    const { container } = render(chart([counted([9, 0, 0])]))
    const last = container.querySelector('.grid-flow-col')?.lastElementChild as HTMLElement
    pressWithFinger(last)
    expect(boxOf('payment_started')).toBeTruthy()
  })

  it('comes with the focus of a key, which opens the menu on its first item', async () => {
    render(chart())
    act(() => step('payment_started: 400').focus())
    expect(boxOf('payment_started')).toBeTruthy()
    // As a browser sends Enter on a button.
    fireEvent.click(step('payment_started: 400'))
    await waitFor(() => expect(document.activeElement).toBe(items()[0]))
    expect(boxOf('payment_started')).toBeTruthy()
  })

  it.each([
    [
      'of people',
      undefined,
      'Completed400From start40.0%likely 37.0–43.1%From previous57.1%likely 53.4–60.8%Drop-off300',
    ],
    [
      'per order_id',
      perOrder(40),
      'Completed400From start40.0%From previous57.1%Drop-off300Without order_id40 events (10%)',
    ],
  ])('agrees with the menu that a key opened while a new answer comes in: %s', async (_, oncePer, numbers) => {
    const reads = () => boxOf('payment_started')?.parentElement?.textContent
    const { rerender } = render(chart(undefined, undefined, oncePer))
    act(() => step('payment_started: 400').focus())
    fireEvent.click(step('payment_started: 400'))
    rerender(chart([counted([1000, 700, 0, 0])], undefined, oncePer && perOrder(0)))
    expect(reads()).toBe(`payment_started${numbers}`)
    expect(texts()).toEqual(['See who completed it400', 'See who dropped off before it300', INSTEAD])

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(reads()).toContain('Completed0'))
  })
})

describe('the menu', () => {
  const at = () => {
    const place = screen.getByRole('menu').parentElement
    return place?.getAttribute('style')?.match(/(?:left|top|translate(?:3d)?)[^;]*/g)
  }
  const laidOut = (button: HTMLElement) => {
    button.getBoundingClientRect = () => new DOMRect(120, 100, 80, 160)
    return button
  }

  // Where the window has no room below, the menu goes above, and happy-dom's has no size.
  const withRoom = () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
    onTestFinished(() => void vi.restoreAllMocks())
  }

  it('is under the pointer of a mouse, and under the step for a finger', async () => {
    withRoom()
    const { unmount } = render(chart())
    fireEvent.click(laidOut(step('payment_started: 400')), BY_MOUSE)
    await waitFor(() => expect(at()).toEqual(['top: 0px', 'left: 0px', 'translate(300px, 212px)']))
    unmount()
    render(chart())
    pressWithFinger(laidOut(step('payment_started: 400')))
    await waitFor(() => expect(at()).toEqual(['top: 0px', 'left: 0px', 'translate(120px, 264px)']))
  })

  it('is under the numbers for a key, where they reach below the step', async () => {
    withRoom()
    render(chart())
    const button = laidOut(step('payment_started: 400'))
    act(() => button.focus())
    const numbers = boxOf('payment_started')?.parentElement as HTMLElement
    numbers.getBoundingClientRect = () => new DOMRect(90, 100, 200, 180)
    fireEvent.click(button)
    await waitFor(() => expect(at()).toEqual(['top: 0px', 'left: 0px', 'translate(120px, 284px)']))
  })

  it('keeps its step in front while the pointer is on it', () => {
    // The vendored funnel draws nothing until it has a size, and happy-dom gives it none.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
    onTestFinished(() => void vi.restoreAllMocks())
    const { container } = render(chart())
    const drawn = () => [...container.querySelectorAll<HTMLElement>('.pointer-events-none.shrink-0')]
    const inFront = () => drawn().map(({ style }) => Number(style.zIndex) > 1)
    fireEvent.mouseEnter(step('payment_started: 400'))
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    fireEvent.mouseLeave(step('payment_started: 400'))
    expect(inFront()).toEqual([false, false, true, false])
  })

  it('marks its own text, and leaves the names of the events alone', () => {
    speakTestLanguage()
    render(chart())
    fireEvent.click(step('payment_started: 400'), BY_MOUSE)
    expect(unmarkedTexts()).toEqual([])
    expect(texts()).toEqual([
      `${wide('See who completed it')}400`,
      `${wide('See who dropped off before it')}300`,
      wide(INSTEAD),
    ])
    expect(screen.getByRole('menu', { name: 'payment_started' })).toBeTruthy()
  })
})
