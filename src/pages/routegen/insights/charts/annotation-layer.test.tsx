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
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AnnotationsProvider } from './annotations-context'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import { CHART_MARGIN, type ChartComparison } from './common'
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
const hourly = (values: number[]): ChartPoint[] =>
  values.map((v, i) => ({ date: new Date(Date.UTC(2026, 4, 1, i)), values: [v] }))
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
    details: { case: 'burst', value: create(BurstDetailsSchema, { setupPeakVisitorCount: 3n }) },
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
      <StaticChartPreviewProvider>
        {notes ? (
          <AnnotationsProvider range={range} granularity={Granularity.DAY}>
            {drawn}
          </AnnotationsProvider>
        ) : (
          drawn
        )}
      </StaticChartPreviewProvider>
    </Provider>
  )
  const view = render(tree(chart))
  await act(async () => {})
  return { ...view, redraw: (next: ReactElement) => act(async () => view.rerender(tree(next))) }
}

const marker = (name: RegExp) => screen.findByRole('button', { name })
type Place = { x: number; y: number }
const place = ({ style }: HTMLElement): Place => ({ x: Number.parseFloat(style.left), y: Number.parseFloat(style.top) })

// Days 1, 2 and 3 of three sit at the chart's left, middle and right.
const pointerAt = (day: number) => ({ clientX: 60 + (day - 1) * 360 })
const plotOf = (container: HTMLElement) => container.querySelector('svg > g[transform^="translate("]') as SVGGElement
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

describe('where the markers go', () => {
  it('draws none without a provider', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, undefined)
    hover(container, 2)

    expect(await screen.findByText('Sat, May 2')).toBeTruthy()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(rpc.list).not.toHaveBeenCalled()
  })

  it('puts one on the line at each bucket that holds notes', async () => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-01T09:00:00Z'), personNote('Price change', '2026-05-03T09:00:00Z')],
      lineChart(daily([1], [3], [2])),
    )

    const [first, last, ...rest] = (await screen.findAllByRole('button', { name: /^1 note/ })).map(place)
    const line =
      container
        .querySelector('path[fill="none"]')
        ?.getAttribute('d')
        ?.match(/[\d.]+/g)
        ?.map(Number) ?? []
    const [left] =
      plotOf(container)
        .getAttribute('transform')
        ?.match(/[\d.]+/g)
        ?.map(Number) ?? []
    expect(rest).toHaveLength(0)
    expect(first.x).toBeCloseTo(line[0] + left, 1)
    expect(first.y).toBeCloseTo(line[1] + CHART_MARGIN.top, 1)
    expect(last.x).toBeCloseTo(line[line.length - 2] + left, 1)
    expect(last.y).toBeCloseTo(line[line.length - 1] + CHART_MARGIN.top, 1)
  })

  // Two days that top out at one height for different reasons. The third keeps the plot's top clear of both.
  it.each([
    ['the top of stacked bars', barChart(daily([1, 2], [3, 0], [9, 9]), true)],
    ['the highest of grouped bars', barChart(daily([3, 1], [2, 3], [9, 9]), false)],
    [
      'the line, not the comparison',
      lineChart(daily([2], [2], [9]), { label: 'before', values: [1, 8, 1], color: COLORS[0] }),
    ],
  ])('puts one at %s', async (_name, chart) => {
    await renderChart(
      OrgRole.VIEWER,
      [personNote('Launch', '2026-05-01T09:00:00Z'), personNote('Price change', '2026-05-02T09:00:00Z')],
      chart,
    )

    const [first, second] = (await screen.findAllByRole('button', { name: /^1 note/ })).map(place)
    expect(first.y).toBeCloseTo(second.y, 5)
  })

  // Past 1,000 notes the chart draws the earliest 1,000, the ones read, and says the later ones are left out, so a
  // member can still manage the notes of a dense window.
  it('draws the earliest 1,000 notes over 1,000, and says so', async () => {
    const page = (day: number, nextPageToken: string) =>
      create(ListResponseSchema, {
        annotations: Array.from({ length: 500 }, (_, i) => personNote(`Note ${day}.${i}`, `2026-05-0${day}T09:00:00Z`)),
        nextPageToken,
      })
    rpc.list.mockResolvedValueOnce(page(1, 'p2')).mockResolvedValueOnce(page(2, 'p3'))
    const { container } = await renderChart(OrgRole.MEMBER, [])

    expect(
      await screen.findByText('Showing the earliest 1,000 notes: pick a shorter range for later ones'),
    ).toBeTruthy()
    expect(await marker(/^500 notes, May\s1/)).toBeTruthy()
    fireEvent.click(await marker(/^500 notes, May\s2/))
    await screen.findByText('Note 2.0')
    expect(within(noteRow('Note 2.0')).getByRole('button', { name: 'Edit note' })).toBeTruthy()
    hover(container, 3)
    expect(await marker(/^Add a note, May\s3/)).toBeTruthy()
    // A thousand notes and a list of 500 take seconds on a busy machine.
  }, 30_000)

  it('puts them on an area chart too', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')], areaChart(RISING))

    expect(await marker(/^1 note/)).toBeTruthy()
  })

  it('keeps one at the peak inside the chart', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-03T09:00:00Z')])

    expect(place(await marker(/^1 note/)).y).toBe(12)
  })

  // A bar chart's axis ends half a bucket past its last bar.
  it("keeps a note from late in a bar chart's last day", async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Late', '2026-05-03T20:00:00Z')], barChart(RISING, false))

    expect(await marker(/^1 note, May\s3/)).toBeTruthy()
  })

  // On a chart of hours two px apart, a marker hid its neighbours and took every click meant for them.
  describe('on a chart too dense for them', () => {
    const covers = (a: Place, b: Place, size = 24) => Math.abs(a.x - b.x) < size && Math.abs(a.y - b.y) < 24
    const noted = () => screen.getAllByRole('button', { name: /^1 note/ }).map(place)
    const MORNING = [5, 6, 7].map(hour => personNote(`${hour}`, `2026-05-02T0${hour}:30:00Z`))
    const LOW = [...Array(47).fill(1), 9]

    beforeEach(() => {
      Object.assign(size, { width: 360, height: 280 })
    })

    it.each([
      ['up from the line', -1, LOW],
      ['down from it at the top', 1, Array(48).fill(1)],
    ])('puts them %s, inside it', async (_name, direction, values) => {
      await renderChart(OrgRole.VIEWER, MORNING, lineChart(hourly(values), undefined, Granularity.HOUR))

      const places = noted()
      const steps = places.slice(1).map(({ y }, i) => Math.round(y - places[i].y))
      expect(steps).toEqual([24 * direction, 24 * direction])
      expect(places.filter(({ y }) => y < 12 || y > 268)).toEqual([])
    })

    it('puts the one that adds a note clear of them, and leaves them where they are', async () => {
      const chart = lineChart(hourly(LOW), undefined, Granularity.HOUR)
      const { container } = await renderChart(OrgRole.MEMBER, MORNING, chart)
      const before = noted()
      const [five, six] = before

      fireEvent.mouseMove(plotOf(container), { clientX: five.x - (six.x - five.x) })

      const add = place(await marker(/^Add a note, May\s2(,\s2026)?,\s04:00$/))
      expect(before.filter(other => covers(add, other))).toEqual([])
      expect(noted()).toEqual(before)
    })

    // A closed form's marker stays for its focus, unseen, and must not take the next one's place.
    it('puts the one that adds a note clear of an open form, and on the line once that closes', async () => {
      const chart = lineChart(hourly(LOW), undefined, Granularity.HOUR)
      const { container } = await renderChart(OrgRole.MEMBER, [], chart)
      const addAt = async (clientX: number) => {
        fireEvent.mouseMove(plotOf(container), { clientX })
        await settle()
        const hovered = screen.getAllByRole('button', { name: /^Add a note/ }).find(add => 'hovered' in add.dataset)
        if (!hovered) throw new Error(`nothing hovered at ${clientX}`)
        return hovered
      }
      const opened = await addAt(150)
      const line = place(opened)
      fireEvent.click(opened)
      const form = await screen.findByRole('dialog')

      const next = await addAt(165)
      expect(place(opened)).toEqual(line)
      expect(covers(place(next), line)).toBe(false)

      fireEvent.keyDown(form, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(place(next).y).toBe(line.y)
    })

    it('leaves room for a count, and moves none that has room', async () => {
      const days = [3, 4].map(day => `2026-05-0${day}T09:00:00Z`)
      const chart = lineChart(daily(...Array.from({ length: 11 }, () => [1]), [9]))
      const single = await renderChart(
        OrgRole.VIEWER,
        days.map(day => personNote(day, day)),
        chart,
        may(1, 13),
      )
      const [a, b] = noted()
      expect(b.x - a.x).toBeGreaterThan(24)
      expect(a.y).toBe(b.y)
      single.unmount()

      const pairs = days.flatMap(day => [personNote(day, day), personNote(`${day} again`, day)])
      await renderChart(OrgRole.VIEWER, pairs, chart, may(1, 13))
      const [c, d] = screen.getAllByRole('button', { name: /^2 notes/ }).map(place)
      expect(covers(c, d, 38)).toBe(false)
    })
  })

  it('shows them without a pointer, in print and Share too', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    expect((await marker(/^1 note/)).className).not.toMatch(/(^|\s)(invisible|print:hidden)(\s|$)/)
  })

  // A daily chart names its buckets by day, as its own hover does, rather than by the midnight each starts at.
  // The year shows once the date falls outside the current one.
  it('names each bucket the way the chart does', async () => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.click(await marker(/^1 note, May\s2(,\s2026)?$/))

    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText(/^May\s2(,\s2026)?$/)).toBeTruthy()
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
    expect(await marker(/^1 note, May\s11/)).toBeTruthy()
  })

  // The last bucket runs to its own end, by the chart's granularity.
  it('keeps a note from late in the last week on it', async () => {
    const weekly = lineChart(startingOn(3, 10, 17), undefined, Granularity.WEEK)
    await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-22T09:00:00Z')], weekly, may(3, 24))

    expect(await marker(/^1 note/)).toBeTruthy()
  })

  it("draws the icon of the first site a bucket's notes link to", async () => {
    const fetcher = vi.fn(async () => new Response(new Blob(['icon'], { type: 'image/png' })))
    vi.stubGlobal('fetch', fetcher)
    await renderChart(OrgRole.VIEWER, [
      personNote('Plain', '2026-05-02T08:00:00Z'),
      personNote('Tweet https://x.com/a/status/1, post https://www.reddit.com/r/a', '2026-05-02T09:00:00Z'),
      personNote('https://news.ycombinator.com/item?id=1', '2026-05-02T10:00:00Z'),
    ])

    const button = await marker(/^3 notes/)
    expect(button.textContent).toBe('3')
    await waitFor(() => expect(button.querySelector('img')?.src).toMatch(/^data:image\/png/))
    expect(fetcher.mock.calls).toEqual([['https://favicons.pug.sh/x.com']])
  })

  it('draws a plain icon until the site answers', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    await renderChart(OrgRole.VIEWER, [personNote('https://x.com/a', '2026-05-02T09:00:00Z')])

    expect((await marker(/^1 note/)).querySelector('svg')).not.toBeNull()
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

    fireEvent.click(await marker(/^1 note/))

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

    expect(within(await openList(/^1 note/)).getByText('Ada · 23:30')).toBeTruthy()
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
    fireEvent.click(await marker(/^1 note, May\s3/))
    const panel = await screen.findByRole('dialog')

    await redraw(lineChart(startingOn(2, 3, 4)))

    expect((await marker(/^1 note, May\s3/)).getAttribute('aria-expanded')).toBe('true')
    expect(within(panel).getByText(/^May\s3(,\s2026)?$/)).toBeTruthy()
    expect(within(panel).getByText('Launch')).toBeTruthy()
  })

  // Base UI keeps a popover open when its trigger unmounts, and the markers pass no hover on while one is.
  it('close their list when the chart stops drawing the bucket', async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [
      personNote('Launch', '2026-05-01T09:00:00Z'),
      personNote('Ship', '2026-05-03T09:00:00Z'),
    ])
    fireEvent.click(await marker(/^1 note, May\s1/))
    await screen.findByRole('dialog')

    await redraw(lineChart(startingOn(2, 3, 4)))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.pointerMove(await marker(/^1 note, May\s3/), { ...pointerAt(2), buttons: 0 })
    expect(await screen.findByText('Ship')).toBeTruthy()

    await redraw(lineChart(RISING))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // With no marker left to hang off, it would fade out in the window's corner.
  it('hide their list the moment its marker goes', async () => {
    const { redraw } = await renderChart(OrgRole.VIEWER, [personNote('Launch', '2026-05-01T09:00:00Z')])
    await openList(/^1 note/)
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

  // The open list hangs off its bucket's marker, so the marker must stay the same element when the last note
  // goes: a new element in its place leaves the list stranded in the page's corner.
  it('keep their marker when the last one is deleted, which closes their list', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const button = await marker(/^1 note/)
    fireEvent.click(button)
    await screen.findByText('Launch')
    serveNotes([])

    deleteNote('Launch')

    expect(await marker(/^Add a note, May\s2/)).toBe(button)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rpc.delete).toHaveBeenCalledExactlyOnceWith({ id: 'id-Launch' }, { headers: { 'x-project-id': 'p1' } })
  })

  it('keep the last one in their list while it fades out', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const panel = await openList(/^1 note/)
    keepFading()
    serveNotes([])

    deleteNote('Launch')

    await waitFor(() => expect(panel.hasAttribute('data-open')).toBe(false))
    expect(within(panel).getByText('Launch')).toBeTruthy()
  })

  it('stay in their list when one of them is deleted', async () => {
    await renderChart(OrgRole.MEMBER, TWO)
    await openList(/^2 notes/)
    serveNotes([TWO[0]])

    deleteNote('Launch')

    await marker(/^1 note/)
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
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^1 note, May\s1/ }))

    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Add a note, May\s2/ }))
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

    // The bucket's marker stays, so the popover stays where it opened.
    expect(await marker(/^1 note, May\s2/)).toBe(button)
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
      await openList(/^1 note, May\s3/)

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

  it('goes beside the notes a bucket has, and leaves their list open', async () => {
    const launch = personNote('Launch', '2026-05-02T11:00:00Z')
    await renderChart(OrgRole.MEMBER, [launch])
    await openList(/^1 note/)

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Second' } })
    serveNotes([launch, personNote('Second', '2026-05-02T00:00:00Z')])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await marker(/^2 notes/)
    await settle()
    expect(screen.getByRole('button', { name: 'Add note' })).toBeTruthy()
  })

  it('takes the focus, and closes on Cancel', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T11:00:00Z')])
    await openList(/^1 note/)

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
    await openList(/^1 note, May\s1/)
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: 'Draft' } })

    fireEvent.click(await marker(/^1 note, May\s3/))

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

    clickWith(await marker(/^1 note/), '')

    expect(await screen.findByRole('dialog')).toBeTruthy()
  })

  // A finger that slides off the marker sends no click, which is what ends the hover.
  it('leaves the chart unhovered under a finger', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.pointerDown(await marker(/^1 note/), { pointerType: 'touch' })
    await settle()

    expect(screen.queryByText('Sat, May 2')).toBeNull()
  })

  // Until the chart hears that a drag is over, it hovers nothing.
  it('lets a drag over the chart end on it', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.mouseDown(plotOf(container), pointerAt(1))
    fireEvent.mouseUp(await marker(/^1 note/), pointerAt(2))
    hover(container, 3)

    expect(await screen.findByText('Sun, May 3')).toBeTruthy()
  })

  // As in the app, where the sidebar sits left of the chart and a browser sends a mousemove after each pointermove.
  it('keeps a noted bucket hovered from anywhere on its marker', async () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 0, 800, 400))
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const button = await marker(/^1 note/)
    const pointer = { clientX: 300 + pointerAt(3).clientX, buttons: 0 }

    fireEvent.pointerMove(button, pointer)
    fireEvent.mouseMove(button, pointer)
    await settle()

    expect(screen.getByText('Launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Add a note/ })).toBeNull()
  })
})
