import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { createValidator } from '@bufbuild/protovalidate'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactElement, ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Annotation,
  AnnotationSchema,
  BurstDetailsSchema,
  CreateRequestSchema,
  ListResponseSchema,
  Origin,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AnnotationsProvider } from './annotations-context'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import type { ChartComparison } from './common'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const { rpc, size } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  size: { width: 800, height: 400 },
}))

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// The vendored charts size themselves off the DOM, which happy-dom reports as 0x0; without a real
// size they render nothing, and every assertion that finds no marker would pass vacuously.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const COLORS: SeriesColor[] = Array.from({ length: 6 }, () => ({ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }))
const NAMES = ['page_view', 'signup', 'purchase', 'search', 'share', 'refund']

// Daily buckets from May 1, 2026, in UTC.
const daily = (...values: number[][]): ChartPoint[] =>
  values.map((v, i) => ({ date: new Date(Date.UTC(2026, 4, 1 + i)), values: v }))
const RISING = daily([1], [2], [3])
// Buckets starting on the given days of May 2026.
const startingOn = (...days: number[]): ChartPoint[] =>
  days.map((day, i) => ({ date: new Date(Date.UTC(2026, 4, day)), values: [i + 1] }))
// From the start of one day of May 2026 to the start of another.
const may = (from: number, to: number) => ({
  from: new Date(Date.UTC(2026, 4, from)),
  to: new Date(Date.UTC(2026, 4, to)),
})

const lineChart = (data: ChartPoint[], comparison?: ChartComparison, granularity = Granularity.DAY) => (
  <LineChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={granularity}
    timeZone="UTC"
    comparison={comparison}
  />
)

const areaChart = (data: ChartPoint[]) => (
  <AreaChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={Granularity.DAY}
    timeZone="UTC"
  />
)

const barChart = (data: ChartPoint[], stacked: boolean) => (
  <BarChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={Granularity.DAY}
    timeZone="UTC"
    stacked={stacked}
  />
)

const personNote = (text: string, start: string, author = 'Ada') =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin: Origin.PERSON,
    authorDisplayName: author,
    startTime: timestampFromDate(new Date(start)),
  })

const burstNote = (text: string, start: string) =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin: Origin.BURST,
    startTime: timestampFromDate(new Date(start)),
    endTime: timestampFromDate(new Date(new Date(start).getTime() + 30 * 60_000)),
    burst: create(BurstDetailsSchema, { setupPeakVisitorCount: 3n }),
  })

const serveNotes = (notes: Annotation[]) =>
  rpc.list.mockResolvedValue(create(ListResponseSchema, { annotations: notes }))

// Renders a chart for a member or a viewer, past its reveal, inside a provider holding notes, or with no provider
// at all when notes is undefined. redraw puts another chart in its place.
const renderChart = async (
  role: OrgRole,
  notes: Annotation[] | undefined,
  chart: ReactElement = lineChart(RISING),
  range = may(1, 4),
) => {
  serveNotes(notes ?? [])
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'UTC' }))
  const tree = (drawn: ReactElement) => (
    <Provider store={store}>
      <TooltipProvider>
        <StaticChartPreviewProvider>
          {notes ? (
            <AnnotationsProvider range={range} granularity={Granularity.DAY}>
              {drawn}
            </AnnotationsProvider>
          ) : (
            drawn
          )}
        </StaticChartPreviewProvider>
      </TooltipProvider>
    </Provider>
  )
  const view = render(tree(chart))
  await act(async () => {})
  return { ...view, redraw: (next: ReactElement) => act(async () => view.rerender(tree(next))) }
}

const marker = (name: RegExp) => screen.findByRole('button', { name })
const chipsDrawn = () => [...document.querySelectorAll<HTMLElement>('button[data-note-chip]')]
const findChips = () =>
  waitFor(() => {
    const chips = chipsDrawn()
    expect(chips).not.toHaveLength(0)
    return chips
  })
const rail = () => screen.getByRole('toolbar', { name: 'Notes' })
const hairline = (container: HTMLElement) => container.querySelector('[data-note-hairline]')

// Where an element's top left corner is in the chart, by the px its styles and its parents' place it at.
const cornerOf = (element: HTMLElement) => {
  const corner = { x: 0, y: 0 }
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    corner.x += Number.parseFloat(at.style.left) || 0
    corner.y += Number.parseFloat(at.style.top) || 0
  }
  return corner
}
// The middle of a "+", or of the first chip in a stack.
const centerOf = (button: HTMLElement) => {
  const { x, y } = cornerOf(button)
  return { x: x + 12, y: y + 12 }
}

// Days 1, 2 and 3 of three sit at the chart's left, middle and right.
const pointerAt = (day: number) => ({ clientX: 60 + (day - 1) * 360 })
const plotOf = (container: HTMLElement) => container.querySelector('svg > g[transform^="translate("]') as SVGGElement
const plotHeight = (container: HTMLElement) => Number(plotOf(container).querySelector('rect')?.getAttribute('height'))
// Where the plot starts in the chart, and how wide it is.
const plotBox = (container: HTMLElement) => ({
  left: Number.parseFloat(plotOf(container).getAttribute('transform')?.slice('translate('.length) ?? ''),
  width: Number(plotOf(container).querySelector('rect')?.getAttribute('width')),
})
const hover = (container: HTMLElement, day: number) => fireEvent.mouseMove(plotOf(container), pointerAt(day))

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 60)))

// As a browser sends it: a mouse's or a finger's click names its pointer, a keyboard's or a screen reader's doesn't.
const clickWith = (button: HTMLElement, pointerType: 'mouse' | 'touch' | '') =>
  fireEvent(button, new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType }))

// Base UI takes a closed popup away once its animations end, and these never do.
const keepFading = () => {
  const endless = { finished: new Promise(() => {}) } as Partial<Animation> as Animation
  vi.spyOn(Element.prototype, 'getAnimations').mockReturnValue([endless])
}

const noteRow = (text: string) => {
  const row = screen.getByText(text).closest('li')
  if (!row) throw new Error(`no row holds ${text}`)
  return row
}

const deleteNote = (text: string) => {
  const row = within(noteRow(text))
  fireEvent.click(row.getByRole('button', { name: 'Delete note' }))
  fireEvent.click(row.getByRole('button', { name: 'Delete?' }))
}

const openList = async (name: RegExp) => {
  fireEvent.click(await marker(name))
  return screen.findByRole('dialog')
}

const openForm = async (container: HTMLElement) => {
  hover(container, 2)
  fireEvent.click(await marker(/^Add a note, May\s2/))
  return screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
  toast.dismiss()
})

describe('the rail', () => {
  it('has no strip, and draws no chip, without a provider', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, undefined)
    hover(container, 2)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(plotHeight(container)).toBe(352)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(rpc.list).not.toHaveBeenCalled()
  })

  // The chart is 400 px high: 8 above the plot, and 28 for the rail and 40 for the axis under it.
  it.each([
    ['a line', lineChart(RISING)],
    ['an area', areaChart(RISING)],
    ['a bar', barChart(RISING, false)],
  ])('puts chips in a strip under the plot of %s chart', async (_name, chart) => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-01T09:00:00Z'), burstNote('Bots', '2026-05-03T09:00:00Z')],
      chart,
    )

    expect((await findChips()).map(chip => centerOf(chip).y)).toEqual([346, 346])
    expect(plotHeight(container)).toBe(324)
  })

  it('puts each chip at its own time', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T12:00:00Z')])

    const { left, width } = plotBox(container)
    expect(centerOf(await marker(/^Launch/)).x).toBeCloseTo(left + width * 0.75, 1)
  })

  it('gives notes of one day a chip each where there is room, with a list of its own', async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-02T01:00:00Z'),
      personNote('Sale', '2026-05-02T12:00:00Z'),
    ])

    const list = within(await openList(/^Sale, May\s2/))
    expect(list.getByText('Sale')).toBeTruthy()
    expect(list.queryByText('Launch')).toBeNull()
  })

  // A bar stands centred on its bucket's start, so by its own time this note would sit nearer the next day's bar.
  it('puts a chip under its bar on a bar chart', async () => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Late', '2026-05-02T20:00:00Z')],
      barChart(RISING, false),
    )

    const { left, width } = plotBox(container)
    expect(centerOf(await marker(/^Late/)).x).toBeCloseTo(left + width / 2, 1)
  })

  // Nothing on the chart may move when its notes arrive.
  it('keeps the strip while notes load, and after they come', async () => {
    let load = () => {}
    rpc.list.mockReturnValueOnce(
      new Promise(resolve => {
        load = () =>
          resolve(create(ListResponseSchema, { annotations: [personNote('Launch', '2026-05-02T09:00:00Z')] }))
      }),
    )
    const { container } = await renderChart(OrgRole.VIEWER, [])
    expect(plotHeight(container)).toBe(324)
    expect(screen.queryAllByRole('button')).toHaveLength(0)

    load()
    await marker(/^Launch/)
    expect(plotHeight(container)).toBe(324)
  })

  it('keeps the strip after they fail to load', async () => {
    rpc.list.mockRejectedValueOnce(new Error('unavailable'))
    const { container } = await renderChart(OrgRole.VIEWER, [])

    expect(plotHeight(container)).toBe(324)
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  // The first 1,000 alone would leave the rest out without a word, so the chart draws none and says why. A member can
  // still add one.
  it('draws no notes over 1,000, and says so in the strip', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 500 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    const { container } = await renderChart(OrgRole.MEMBER, [])

    expect(cornerOf(await screen.findByText('Over 1,000 notes: pick a shorter range')).y).toBe(332)
    expect(chipsDrawn()).toHaveLength(0)
    hover(container, 2)
    expect(await marker(/^Add a note, May\s2/)).toBeTruthy()
  })

  it('names a chip by its note, and the bucket it is in the way the chart does', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('**Launch** v2\nOn every plan', '2026-05-02T09:00:00Z')])

    // The year shows once the date falls outside the current one.
    expect(await marker(/^Launch v2, May\s2(,\s2026)?$/)).toBeTruthy()
  })

  it('draws up to three chips in a stack, then a count', async () => {
    const hours = [9, 10, 11, 12, 13].map(hour => `2026-05-02T${`${hour}`.padStart(2, '0')}:00:00Z`)
    await renderChart(
      OrgRole.VIEWER,
      hours.map(start => personNote(start, start)),
      barChart(RISING, false),
    )

    const stack = await marker(/^5 notes, May\s2(,\s2026)?$/)
    expect(stack.querySelectorAll('[data-chip-face]')).toHaveLength(3)
    expect(stack.textContent).toBe('+2')
  })

  describe('on a chart too dense for them', () => {
    const MONTH = Array.from({ length: 31 }, () => [1])

    it('merges chips into a stack, named by its first day and its last', async () => {
      const notes = [
        personNote('Launch', '2026-05-02T09:00:00Z'),
        personNote('Fix', '2026-05-03T01:00:00Z'),
        personNote('Sale', '2026-05-20T09:00:00Z'),
      ]
      await renderChart(OrgRole.VIEWER, notes, lineChart(daily(...MONTH)), may(1, 32))

      const [stack, single, ...rest] = (await findChips()).map(chip => chip.getAttribute('aria-label'))
      expect(stack).toMatch(/^2 notes, May\s2(,\s2026)? to May\s3(,\s2026)?$/)
      expect(single).toMatch(/^Sale, May\s20/)
      expect(rest).toEqual([])
    })

    // One chip covers the places of the days beside its own, where nothing could be added with a pointer.
    it('puts the + above a chip in its way, and leaves the chip where it is', async () => {
      const { container } = await renderChart(
        OrgRole.MEMBER,
        [personNote('Launch', '2026-05-15T09:00:00Z')],
        lineChart(daily(...MONTH)),
        may(1, 32),
      )
      const chip = await marker(/^Launch/)
      const before = centerOf(chip)

      const { left, width } = plotBox(container)
      fireEvent.mouseMove(plotOf(container), { clientX: left + (width * 15) / 30 })
      const add = centerOf(await marker(/^Add a note, May\s16/))
      expect(Math.abs(add.x - before.x)).toBeLessThan(24)
      expect(add.y).toBe(322)
      expect(centerOf(chip)).toEqual(before)

      fireEvent.mouseMove(plotOf(container), { clientX: left + (width * 19) / 30 })
      expect(centerOf(await marker(/^Add a note, May\s20/)).y).toBe(346)
    })
  })

  it('fades its chips in only where motion is welcome', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    const { className } = await marker(/^Launch/)
    const animates = className.split(/\s+/).filter(name => /animate-|fade-|zoom-|duration-/.test(name))
    expect(animates).not.toEqual([])
    expect(animates.filter(name => !name.startsWith('motion-safe:'))).toEqual([])
  })

  it('shows chips without a pointer, in print and Share too', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    expect((await marker(/^Launch/)).className).not.toMatch(/(^|\s)(invisible|print:hidden)(\s|$)/)
  })

  // A page keeps its last result on screen while the next one loads, so for a moment the notes can be another
  // window's. A note goes on a bucket the chart draws or on none, never onto the last one for being later.
  it("keeps a note off a chart that doesn't draw its bucket", async () => {
    const { container, redraw } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-11T09:00:00Z')],
      lineChart(RISING),
      may(10, 13),
    )
    hover(container, 3)

    await screen.findByText('Sun, May 3')
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByText('Launch')).toBeNull()

    await redraw(lineChart(startingOn(10, 11, 12)))
    expect(await marker(/^Launch, May\s11/)).toBeTruthy()
  })

  // The last bucket runs to its own end, by the chart's granularity.
  it('keeps a note from late in the last week on it', async () => {
    const weekly = lineChart(startingOn(3, 10, 17), undefined, Granularity.WEEK)
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-22T09:00:00Z')], weekly, may(3, 24))

    expect(await marker(/^Launch/)).toBeTruthy()
  })

  // A bar chart's axis ends half a bucket past its last bar.
  it("keeps a note from late in a bar chart's last day", async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Late', '2026-05-03T20:00:00Z')], barChart(RISING, false))

    expect(await marker(/^Late, May\s3/)).toBeTruthy()
  })

  it('draws the icon of the first site each note links to', async () => {
    const fetcher = vi.fn(async (_url: string) => new Response(new Blob(['icon'], { type: 'image/png' })))
    vi.stubGlobal('fetch', fetcher)
    await renderChart(OrgRole.VIEWER, [
      personNote('Plain', '2026-05-02T08:00:00Z'),
      personNote('Tweet https://x.com/a/status/1, post https://www.reddit.com/r/a', '2026-05-02T09:00:00Z'),
    ])

    const stack = await marker(/^2 notes/)
    await waitFor(() => expect(stack.querySelector('img')?.src).toMatch(/^data:image\/png/))
    expect(stack.querySelectorAll('svg')).toHaveLength(1)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://favicons.pug.sh/x.com'])
  })

  it('draws a plain icon until the site answers', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    await renderChart(OrgRole.VIEWER, [personNote('https://x.com/a', '2026-05-02T09:00:00Z')])

    expect((await marker(/^x\.com/)).querySelector('svg')).not.toBeNull()
  })
})

describe('pointing at a chip', () => {
  // By its time this note is nearer the next day's point, which is where a pointer on the plot would land.
  const LATE = personNote('Late', '2026-05-02T20:00:00Z')

  it.each([
    ['hovering', (chip: HTMLElement) => fireEvent.pointerMove(chip, { clientX: centerOf(chip).x, buttons: 0 })],
    ['focusing', (chip: HTMLElement) => act(() => chip.focus())],
  ])('%s it draws a line up from its time, and hovers its bucket', async (_name, point) => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    expect(hairline(container)).toBeNull()

    point(chip)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(Number(hairline(container)?.getAttribute('x1'))).toBeCloseTo(centerOf(chip).x - plotBox(container).left, 1)
  })

  it('goes with the pointer', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    fireEvent.pointerMove(chip, { clientX: centerOf(chip).x, buttons: 0 })
    expect(hairline(container)).not.toBeNull()

    fireEvent.pointerLeave(rail())

    expect(hairline(container)).toBeNull()
  })

  it('goes with the focus, and takes the hover with it', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [LATE])
    const chip = await marker(/^Late/)
    act(() => chip.focus())
    await screen.findByText('Sat, May 2')

    act(() => chip.blur())

    expect(hairline(container)).toBeNull()
    await waitFor(() => expect(screen.queryByText('Sat, May 2')).toBeNull())
  })

  // A click leaves a chip focused, though not :focus-visible, which happy-dom says of any focus.
  it('leaves the hover to the pointer when the focus is from a click', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [LATE])
    const chip = await marker(/^Late/)
    vi.spyOn(chip, 'matches').mockReturnValue(false)

    act(() => chip.focus())
    await settle()
    expect(hairline(container)).toBeNull()
    expect(screen.queryByText('Sat, May 2')).toBeNull()

    hover(container, 3)
    const add = await marker(/^Add a note, May\s3/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))
    act(() => chip.blur())
    await settle()
    expect(add.dataset.hovered).toBe('true')
  })

  it('shows its card, which takes no focus', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('**Launch** v2\nOn every plan', '2026-05-02T09:00:00Z')])
    const focused = document.activeElement

    fireEvent.mouseEnter(await marker(/^Launch v2/))

    const card = (await screen.findByText(/^May 2, (2026, )?09:00 UTC/)).closest('[data-slot="tooltip-content"]')
    expect(card?.textContent).toContain('Launch v2')
    expect(card?.textContent).toContain('Ada')
    expect(document.activeElement).toBe(focused)
  })

  // React bubbles its events to the strip, though it is drawn at the end of the page.
  it("doesn't move the hover as the pointer goes over its card", async () => {
    await renderChart(OrgRole.MEMBER, [LATE])
    fireEvent.mouseEnter(await marker(/^Late/))
    const card = await screen.findByText(/20:00 UTC/)

    fireEvent.pointerMove(card, { ...pointerAt(3), buttons: 0 })
    await settle()

    expect(document.querySelector('[data-note-add][data-hovered]')).toBeNull()
  })

  // As in the app, where the sidebar sits left of the chart and a browser sends a mousemove after each pointermove.
  it('keeps its bucket hovered from anywhere on it', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 800, 400))
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const button = await marker(/^Launch/)
    const pointer = { clientX: 300 + pointerAt(3).clientX, buttons: 0 }

    fireEvent.pointerMove(button, pointer)
    fireEvent.mouseMove(button, pointer)
    await settle()

    expect(screen.getByText('Launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Add a note/ })).toBeNull()
  })
})

describe("a bucket's notes", () => {
  const TWO = [burstNote('Bots', '2026-05-02T10:00:00Z'), personNote('Launch', '2026-05-02T11:00:00Z')]

  it("show in the chart's hover box, with who wrote each", async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [...TWO, personNote('Old', '2026-05-02T12:00:00Z', '')])
    await marker(/^3 notes/)

    hover(container, 2)

    expect(await screen.findByText('Bots')).toBeTruthy()
    expect(screen.getByText('pug · 10:00')).toBeTruthy()
    expect(screen.getByText('usually at most 3 from this setup in a half hour')).toBeTruthy()
    expect(screen.getByText('Ada · 11:00')).toBeTruthy()
    expect(screen.getByText('Former member · 12:00')).toBeTruthy()
  })

  it.each([
    ['no time at the start of their bucket', Granularity.DAY, '2026-05-02T00:00:00Z', /^Ada$/],
    ['the hour in a day', Granularity.DAY, '2026-05-02T09:00:00Z', /^Ada · 09:00$/],
    ['the day too in a week', Granularity.WEEK, '2026-05-02T09:00:00Z', /^Ada · May 2(, 2026)?, 09:00$/],
    ['the day too in a month', Granularity.MONTH, '2026-05-02T09:00:00Z', /^Ada · May 2(, 2026)?, 09:00$/],
  ])("give %s, since the list's heading names the bucket", async (_name, granularity, start, line) => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', start)], lineChart(RISING, undefined, granularity))

    fireEvent.click(await marker(/^Launch/))

    expect(within(await screen.findByRole('dialog')).getByText(line)).toBeTruthy()
  })

  // CI runs in UTC, so a chart in UTC can't tell the project's zone from the browser's.
  it("give their hour in the project's zone", async () => {
    await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-02T09:30:00Z')],
      <LineChart
        data={RISING.map(({ date, values }) => ({ date: new Date(date.getTime() - 14 * 3_600_000), values }))}
        seriesNames={['page_view']}
        seriesColors={COLORS}
        granularity={Granularity.DAY}
        timeZone="Pacific/Kiritimati"
      />,
    )

    expect(within(await openList(/^Launch/)).getByText(/^Ada . 23:30$/)).toBeTruthy()
  })

  // A dashboard tile cuts the box off below the chart, and the values come first.
  it('stay out of a hover box the values fill', async () => {
    Object.assign(size, { width: 800, height: 200 })
    const { container } = await renderChart(
      OrgRole.VIEWER,
      TWO,
      lineChart(daily([1, 1, 1, 1], [2, 2, 2, 2], [3, 3, 3, 3])),
    )
    await marker(/^2 notes/)

    hover(container, 2)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(screen.queryByText('Launch')).toBeNull()
  })

  it('open in a list a viewer can only read', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, TWO)
    hover(container, 2)
    await screen.findByText('Launch')

    const button = await marker(/^2 notes/)
    fireEvent.click(button)

    const panel = within(await screen.findByRole('dialog'))
    expect(panel.getByText('Bots')).toBeTruthy()
    expect(panel.getByText('Launch')).toBeTruthy()
    expect(panel.queryAllByRole('button')).toHaveLength(0)
    // The chart's own box goes, and stays away while the list is open, so the two don't overlap.
    await waitFor(() => expect(screen.getAllByText('Launch')).toHaveLength(1))
    fireEvent.pointerMove(button, { ...pointerAt(2), buttons: 0 })
    await settle()
    expect(screen.getAllByText('Launch')).toHaveLength(1)
  })

  // To the chart the open list is still its plot.
  it('keep the pointer off the chart while it is in their list', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, TWO)
    const panel = await openList(/^2 notes/)

    fireEvent.mouseMove(panel, pointerAt(3))
    await settle()
    expect(screen.queryByText('Sun, May 3')).toBeNull()

    hover(container, 3)
    await screen.findByText('Sun, May 3')
    fireEvent.mouseEnter(panel)
    await waitFor(() => expect(screen.queryByText('Sun, May 3')).toBeNull())
  })

  // The list is portaled out of <main> and its no-capture marker.
  it('stay out of our own analytics', async () => {
    await renderChart(OrgRole.MEMBER, TWO)

    expect((await openList(/^2 notes/)).closest('[data-pug-no-capture]')).not.toBeNull()
  })

  // An open list belongs to its bucket, not to a place on the axis: when the buckets change under it, it keeps
  // naming the one it was opened on, along with any note being typed into it.
  it('stay in their list when the buckets change under it', async () => {
    const { redraw } = await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-03T09:00:00Z')])
    fireEvent.click(await marker(/^Launch, May\s3/))
    const panel = await screen.findByRole('dialog')

    await redraw(lineChart(startingOn(2, 3, 4)))

    expect((await marker(/^Launch, May\s3/)).getAttribute('aria-expanded')).toBe('true')
    expect(within(panel).getByText(/^May\s3(,\s2026)?$/)).toBeTruthy()
    expect(within(panel).getByText('Launch')).toBeTruthy()
  })

  // Base UI keeps a popover open when its trigger unmounts, and the markers pass no hover on while one is.
  it('close their list when the chart stops drawing the bucket', async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Ship', '2026-05-03T09:00:00Z'),
    ])
    fireEvent.click(await marker(/^Launch, May\s1/))
    await screen.findByRole('dialog')

    await redraw(lineChart(startingOn(2, 3, 4)))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.pointerMove(await marker(/^Ship, May\s3/), { ...pointerAt(2), buttons: 0 })
    expect(await screen.findByText('Ship')).toBeTruthy()

    await redraw(lineChart(RISING))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // With no marker left to hang off, it would fade out in the window's corner.
  it('hide their list the moment its marker goes', async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-01T09:00:00Z')])
    await openList(/^Launch/)
    keepFading()

    await redraw(lineChart(startingOn(2, 3, 4)))

    expect(screen.getByRole('dialog').classList.contains('hidden')).toBe(true)
  })

  it("open in a list where a member can change a person's note, dismiss a burst note and add one", async () => {
    await renderChart(OrgRole.MEMBER, TWO)

    fireEvent.click(await marker(/^2 notes/))

    await screen.findByText('Launch')
    const person = within(noteRow('Launch'))
    expect(person.getByRole('button', { name: 'Edit note' })).toBeTruthy()
    expect(person.getByRole('button', { name: 'Delete note' })).toBeTruthy()
    const burst = within(noteRow('Bots'))
    expect(burst.getByRole('button', { name: 'Dismiss note' })).toBeTruthy()
    expect(burst.queryByRole('button', { name: 'Edit note' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add note' })).toBeTruthy()
  })

  it.each([
    ['the pointer', fireEvent.mouseLeave],
    ['the focus', fireEvent.blur],
  ])('ask before one is deleted, until %s leaves', async (_name, leave) => {
    await renderChart(OrgRole.MEMBER, TWO)
    fireEvent.click(await marker(/^2 notes/))
    await screen.findByText('Launch')
    const person = within(noteRow('Launch'))

    fireEvent.click(person.getByRole('button', { name: 'Delete note' }))
    leave(person.getByRole('button', { name: 'Delete?' }))

    expect(person.getByRole('button', { name: 'Delete note' })).toBeTruthy()
    expect(rpc.delete).not.toHaveBeenCalled()
  })

  it('close their list when the last one is deleted, and its chip goes', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    await openList(/^Launch/)
    serveNotes([])

    deleteNote('Launch')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(chipsDrawn()).toHaveLength(0)
    expect(rpc.delete).toHaveBeenCalledExactlyOnceWith({ id: 'id-Launch' }, { headers: { 'x-project-id': 'p1' } })
  })

  it('stay in their list when one of them is deleted', async () => {
    await renderChart(OrgRole.MEMBER, TWO)
    await openList(/^2 notes/)
    serveNotes([TWO[0]])

    deleteNote('Launch')

    await marker(/^Bots/)
    await settle()
    const panel = within(screen.getByRole('dialog'))
    expect(panel.getByText('Bots')).toBeTruthy()
    expect(panel.queryByText('Launch')).toBeNull()
  })

  it('say when one could not be deleted, and let it be tried again', async () => {
    rpc.delete.mockRejectedValue(new Error('unavailable'))
    await renderChart(OrgRole.MEMBER, TWO)
    await openList(/^2 notes/)
    const person = within(noteRow('Launch'))

    deleteNote('Launch')

    expect((await person.findByRole('alert')).textContent).toBe("Couldn't delete the note.")
    const button = person.getByRole('button', { name: 'Delete?' })
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'))
  })

  it('say when one could not be deleted after their list closed', async () => {
    render(<Toaster />)
    let refuse = () => {}
    rpc.delete.mockReturnValue(
      new Promise((_, reject) => {
        refuse = () => reject(new Error('unavailable'))
      }),
    )
    await renderChart(OrgRole.MEMBER, TWO)
    const panel = await openList(/^2 notes/)
    deleteNote('Launch')

    fireEvent.keyDown(panel, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    refuse()

    expect(await screen.findByText("Couldn't delete the note.")).toBeTruthy()
  })

  it('take an edit, and keep the time they had', async () => {
    await renderChart(OrgRole.MEMBER, TWO)
    await openList(/^2 notes/)

    fireEvent.click(within(noteRow('Launch')).getByRole('button', { name: 'Edit note' }))
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
    expect(box.value).toBe('Launch')
    fireEvent.change(box, { target: { value: 'Relaunch' } })
    serveNotes([TWO[0], personNote('Relaunch', '2026-05-02T11:00:00Z')])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Relaunch', { selector: 'li p' })).toBeTruthy()
    const [{ id, text, startTime }, options] = rpc.update.mock.calls[0]
    expect({ id, text, at: timestampDate(startTime) }).toEqual({
      id: 'id-Launch',
      text: 'Relaunch',
      at: new Date('2026-05-02T11:00:00Z'),
    })
    expect(options).toEqual({ headers: { 'x-project-id': 'p1' } })
  })
})

describe('adding a note', () => {
  it('is offered on the hovered bucket, to a member only', async () => {
    const member = await renderChart(OrgRole.MEMBER, [])
    hover(member.container, 2)
    const button = await marker(/^Add a note, May\s2/)
    // The class print and the Share export leave a control out by.
    expect(button.classList.contains('print:hidden')).toBe(true)
    // It is invisible without this, which happy-dom can't tell.
    expect(button.hasAttribute('data-hovered')).toBe(true)
    member.unmount()

    const viewer = await renderChart(OrgRole.VIEWER, [])
    hover(viewer.container, 2)
    await screen.findByText('Sat, May 2')
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('is offered in the strip, for the bucket under a pointer there too', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { left, width } = plotBox(container)
    hover(container, 2)
    const add = centerOf(await marker(/^Add a note, May\s2/))
    expect(add.x).toBeCloseTo(left + width / 2, 1)
    expect(add.y).toBe(346)

    fireEvent.pointerMove(rail(), { ...pointerAt(3), buttons: 0 })
    expect(centerOf(await marker(/^Add a note, May\s3/)).x).toBeCloseTo(left + width, 1)
  })

  // Or the chart's box would fade in again each time the pointer crossed from the strip to the plot.
  it('stays, with the hover, as a mouse leaves the strip for the plot', async () => {
    await renderChart(OrgRole.MEMBER, [])
    fireEvent.pointerMove(rail(), { ...pointerAt(2), buttons: 0 })
    const add = await marker(/^Add a note, May\s2/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))

    fireEvent.pointerLeave(rail(), { pointerType: 'mouse' })
    await settle()

    expect(add.dataset.hovered).toBe('true')
  })

  it('follows a finger along the strip, and leaves no hover when it lifts', async () => {
    await renderChart(OrgRole.MEMBER, [])
    const finger = { pointerType: 'touch', buttons: 1 }

    fireEvent.pointerMove(rail(), { ...pointerAt(2), ...finger })
    const add = await marker(/^Add a note, May\s2/)
    await waitFor(() => expect(add.dataset.hovered).toBe('true'))

    fireEvent.pointerLeave(rail(), finger)
    await waitFor(() => expect(add.dataset.hovered).toBeUndefined())
    expect(add.dataset.last).toBe('true')
  })

  it('goes with its form when the chart stops drawing its bucket', async () => {
    const { container, redraw } = await renderChart(OrgRole.MEMBER, [])
    await openForm(container)

    await redraw(lineChart(startingOn(10, 11, 12)))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('button', { name: /May\s2/ })).toBeNull()
  })

  // A chart with no notes still needs a place for the keyboard to add its first, and a tab stop on every bucket
  // would put dozens in each chart's way.
  it('takes the keyboard to any bucket, from one tab stop', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-01T09:00:00Z')])
    const button = await marker(/^Add a note, May\s3/)
    // A button that isn't drawn can't be focused, which happy-dom doesn't know.
    expect(button.className).not.toMatch(/(^|\s)(invisible|hidden)(\s|$)/)
    expect(screen.getAllByRole('button').filter(b => b.tabIndex === 0)).toHaveLength(2)

    button.focus()
    fireEvent.keyDown(button, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s2/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Launch, May\s1/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s2/ }))
  })

  it("takes a viewer's keyboard from chip to chip", async () => {
    await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Ship', '2026-05-03T09:00:00Z'),
    ])
    const launch = await marker(/^Launch/)

    launch.focus()
    fireEvent.keyDown(launch, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Ship/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Ship/ }))
  })

  it('takes the keyboard along the chart with the pointer at rest on it', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    await screen.findByText('Sat, May 2')
    const button = await marker(/^Add a note, May\s2/)

    button.focus()
    fireEvent.keyDown(button, { key: 'ArrowRight' })

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s3/ }))
  })

  // A screen reader says the form's name as it opens, so the name is the bucket's, and it changes with the bucket
  // when another is picked while the form is open.
  it('names the form after its bucket', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 1)
    fireEvent.click(await marker(/^Add a note, May\s1/))
    expect(await screen.findByRole('dialog', { name: /^May\s1(,\s2026)?$/ })).toBeTruthy()
    // The date is a label, at a label's weight. The app's headings carry none.
    expect(screen.queryByRole('heading')).toBeNull()

    hover(container, 2)
    fireEvent.click(await marker(/^Add a note, May\s2/))
    expect(await screen.findByRole('dialog', { name: /^May\s2(,\s2026)?$/ })).toBeTruthy()
  })

  it("takes one click to the text box, saves to that bucket, and shows the note in the bucket's list", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.click(button)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: '  Launch  ' } })
    serveNotes([personNote('Launch', '2026-05-02T00:00:00Z')])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    // The + stays under the note's chip, so the popover stays where it opened.
    expect(centerOf(await marker(/^Launch, May\s2/))).toEqual(centerOf(button))
    expect(button.isConnected).toBe(true)
    await settle()
    const panel = within(screen.getByRole('dialog'))
    expect(panel.getByText('Launch')).toBeTruthy()
    expect(panel.queryByRole('textbox')).toBeNull()
    const [{ text, startTime }] = rpc.create.mock.calls[0]
    expect(text).toBe('Launch')
    expect(timestampDate(startTime)).toEqual(new Date('2026-05-02T00:00:00Z'))
  })

  it('keeps the text, and says so, when the save fails', async () => {
    rpc.create.mockRejectedValue(new Error('unavailable'))
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const box = await openForm(container)

    fireEvent.change(box, { target: { value: 'Launch' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save the note.")
    expect(box.isConnected && box.value).toBe('Launch')
  })

  describe('while its save is on the way', () => {
    let settleSave: { land: () => void; refuse: () => void }

    const save = async (container: HTMLElement, text: string) => {
      rpc.create.mockReturnValue(
        new Promise((resolve, reject) => {
          settleSave = { land: () => resolve({}), refuse: () => reject(new Error('unavailable')) }
        }),
      )
      fireEvent.change(await openForm(container), { target: { value: text } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    }

    it('says so, and gives the text back, when the save fails after the form closed', async () => {
      render(<Toaster />)
      const { container } = await renderChart(OrgRole.MEMBER, [])
      await save(container, 'Launch')
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

      settleSave.refuse()

      expect(await screen.findByText("Couldn't save the note.")).toBeTruthy()
      // A toast sits outside <main>, whose marker keeps what people write out of our own analytics.
      expect(screen.getByText('Launch').closest('[data-pug-no-capture]')).not.toBeNull()
    })

    // An error shown in a form that is fading out is never read.
    it('says so when the save fails while the form fades out', async () => {
      render(<Toaster />)
      const { container } = await renderChart(OrgRole.MEMBER, [])
      await save(container, 'Launch')
      keepFading()
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
      await settle()
      expect(screen.getByRole('textbox', { name: 'Note' })).toBeTruthy()

      settleSave.refuse()

      expect(await screen.findByText("Couldn't save the note.", { selector: '[data-title]' })).toBeTruthy()
    })

    it("leaves another bucket's list open when the save lands", async () => {
      const { container } = await renderChart(OrgRole.MEMBER, [personNote('Ship', '2026-05-03T09:00:00Z')])
      await save(container, 'Launch')
      await openList(/^Ship, May\s3/)

      settleSave.land()
      await settle()

      expect(screen.getByRole('dialog', { name: /^May\s3/ })).toBeTruthy()
    })
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
  ])('saves once on %s+Enter, and not on Enter alone', async (_name, modifier) => {
    rpc.create.mockReturnValue(new Promise(() => {}))
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const box = await openForm(container)
    fireEvent.change(box, { target: { value: 'Launch' } })

    fireEvent.keyDown(box, { key: 'Enter' })
    expect(rpc.create).not.toHaveBeenCalled()

    fireEvent.keyDown(box, { key: 'Enter', ...modifier })
    fireEvent.keyDown(box, { key: 'Enter', ...modifier })
    await act(async () => {})
    expect(rpc.create).toHaveBeenCalledOnce()
  })

  it('takes as long a note as the server does', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const { maxLength } = await openForm(container)
    const startTime = timestampFromDate(new Date())
    const check = (length: number) =>
      createValidator().validate(
        CreateRequestSchema,
        create(CreateRequestSchema, { text: 'a'.repeat(length), startTime }),
      ).kind

    expect([check(maxLength), check(maxLength + 1)]).toEqual(['valid', 'invalid'])
  })

  // At the bucket's start it would get a chip of its own, and never show in the list it was added in.
  it('goes in the list it was added in, at the time of its chip', async () => {
    const launch = personNote('Launch', '2026-05-02T11:00:00Z')
    await renderChart(OrgRole.MEMBER, [launch])
    await openList(/^Launch/)

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Second' } })
    serveNotes([launch, personNote('Second', '2026-05-02T11:00:00Z')])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await marker(/^2 notes/)
    await settle()
    expect(rpc.create.mock.calls[0][0].startTime).toEqual(launch.startTime)
    const list = within(screen.getByRole('dialog'))
    expect(list.getByText('Launch')).toBeTruthy()
    expect(list.getByText('Second')).toBeTruthy()
    expect(list.getByRole('button', { name: 'Add note' })).toBeTruthy()
  })

  it('takes the focus, and closes on Cancel', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T11:00:00Z')])
    await openList(/^Launch/)

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Note' }))

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it("doesn't carry a draft to another bucket's list", async () => {
    await renderChart(OrgRole.MEMBER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Price change', '2026-05-03T09:00:00Z'),
    ])
    await openList(/^Launch, May\s1/)
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Draft' } })

    fireEvent.click(await marker(/^Price change, May\s3/))

    await screen.findByText('Price change')
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  // In a dense chart the icon is wider than its bucket, so it has to pass the pointer on, but never mid-click.
  it('follows the pointer across the icon, except while it is pressed', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 1 })
    await settle()
    expect(button.isConnected).toBe(true)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 0 })
    expect(await marker(/^Add a note, May\s3/)).toBeTruthy()
  })

  // The chart hovers a frame after the pointer moves, so a press can come before the marker it moves to.
  it('keeps its bucket when pressed while the pointer still moves', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.pointerMove(button, { ...pointerAt(3), buttons: 0 })
    fireEvent.pointerDown(button, { ...pointerAt(3), buttons: 1 })
    await settle()
    expect(button.isConnected).toBe(true)
    clickWith(button, 'mouse')

    expect(await screen.findByRole('dialog', { name: /^May\s2/ })).toBeTruthy()
  })

  // A tap on the chart brings a marker up under the finger, and the browser sends the tap's click to whatever is
  // there once it lifts.
  it("opens on a press of its own, not on a tap's click that lands on it", async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    const tapTheChart = async () => {
      fireEvent.touchStart(plotOf(container), { touches: [pointerAt(2)] })
      const button = await marker(/^Add a note, May\s2/)
      fireEvent.touchEnd(plotOf(container), { touches: [] })
      clickWith(button, 'touch')
      await settle()
      return button
    }
    const button = await tapTheChart()
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.pointerDown(button, { pointerType: 'touch' })
    clickWith(button, 'touch')
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    await tapTheChart()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // Firefox sends a screen reader's click with no pointerdown before it.
  it('opens for a screen reader', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    clickWith(await marker(/^Launch/), '')

    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  // A finger that slides off the marker sends no click, which is what ends the hover.
  it('leaves the chart unhovered under a finger', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.pointerDown(await marker(/^Launch/), { pointerType: 'touch' })
    await settle()

    expect(screen.queryByText('Sat, May 2')).toBeNull()
  })

  // Until the chart hears that a drag is over, it hovers nothing.
  it('lets a drag over the chart end on it', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.mouseDown(plotOf(container), pointerAt(1))
    fireEvent.mouseUp(await marker(/^Launch/), pointerAt(2))
    hover(container, 3)

    expect(await screen.findByText('Sun, May 3')).toBeTruthy()
  })
})
