import { create } from '@bufbuild/protobuf'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Annotation,
  AnnotationSchema,
  BurstDetailsSchema,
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
    id: text,
    text,
    origin: Origin.PERSON,
    authorDisplayName: author,
    startTime: timestampFromDate(new Date(start)),
  })

const burstNote = (text: string, start: string) =>
  create(AnnotationSchema, {
    id: text,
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
const place = ({ style }: HTMLElement) => ({ x: Number.parseFloat(style.left), y: Number.parseFloat(style.top) })

// Days 1, 2 and 3 of three sit at the chart's left, middle and right.
const pointerAt = (day: number) => ({ clientX: 60 + (day - 1) * 360 })
const hover = (container: HTMLElement, day: number) =>
  fireEvent.mouseMove(container.querySelector('svg > g[transform^="translate("]') as SVGGElement, pointerAt(day))

const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 60)))

const noteRow = (text: string) => {
  const row = screen.getByText(text).closest('li')
  if (!row) throw new Error(`no row holds ${text}`)
  return row
}

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.unstubAllGlobals()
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
    expect(rest).toHaveLength(0)
    expect(first.y).toBeCloseTo(line[1] + CHART_MARGIN.top, 1)
    expect(last.x - first.x).toBeCloseTo(line[line.length - 2] - line[0], 1)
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
    ])

    const button = await marker(/^2 notes/)
    await waitFor(() => expect(button.querySelector('img')?.src).toMatch(/^data:image\/png/))
    expect(fetcher.mock.calls).toEqual([['https://favicons.pug.sh/x.com']])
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
  ])("give %s, since the list's heading names the bucket", async (_name, granularity, start, line) => {
    await renderChart(OrgRole.VIEWER, [personNote('Launch', start)], lineChart(RISING, undefined, granularity))

    fireEvent.click(await marker(/^1 note/))

    expect(within(await screen.findByRole('dialog')).getByText(line)).toBeTruthy()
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

  it('ask before one is deleted, until the pointer leaves', async () => {
    await renderChart(OrgRole.MEMBER, TWO)
    fireEvent.click(await marker(/^2 notes/))
    await screen.findByText('Launch')
    const person = within(noteRow('Launch'))

    fireEvent.click(person.getByRole('button', { name: 'Delete note' }))
    fireEvent.mouseLeave(person.getByRole('button', { name: 'Delete?' }))

    expect(person.getByRole('button', { name: 'Delete note' })).toBeTruthy()
    expect(rpc.delete).not.toHaveBeenCalled()
  })

  // The open list hangs off its bucket's marker, so the marker must stay the same element when the last note
  // goes: a new element in its place leaves the list stranded in the page's corner.
  it('keep their marker when the last one is deleted', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])
    const button = await marker(/^1 note/)
    fireEvent.click(button)
    await screen.findByText('Launch')
    serveNotes([])

    fireEvent.click(within(noteRow('Launch')).getByRole('button', { name: 'Delete note' }))
    fireEvent.click(within(noteRow('Launch')).getByRole('button', { name: 'Delete?' }))

    expect(await marker(/^Add a note, May\s2/)).toBe(button)
  })
})

describe('adding a note', () => {
  it('is offered on the hovered bucket, to a member only', async () => {
    const member = await renderChart(OrgRole.MEMBER, [])
    hover(member.container, 2)
    const button = await marker(/^Add a note, May\s2/)
    // The class print and the Share export leave a control out by.
    expect(button.classList.contains('print:hidden')).toBe(true)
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

    hover(container, 2)
    fireEvent.click(await marker(/^Add a note, May\s2/))
    expect(await screen.findByRole('dialog', { name: /^May\s2(,\s2026)?$/ })).toBeTruthy()
  })

  it('takes one click to the text box, and saves to that bucket', async () => {
    const { container } = await renderChart(OrgRole.MEMBER, [])
    hover(container, 2)
    const button = await marker(/^Add a note, May\s2/)

    fireEvent.click(button)
    fireEvent.change(await screen.findByRole('textbox', { name: 'Note' }), { target: { value: '  Launch  ' } })
    serveNotes([personNote('Launch', '2026-05-02T00:00:00Z')])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    // The bucket's marker stays, so the popover closes where it opened.
    expect(await marker(/^1 note, May\s2/)).toBe(button)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [{ text, startTime }] = rpc.create.mock.calls[0]
    expect(text).toBe('Launch')
    expect(timestampDate(startTime)).toEqual(new Date('2026-05-02T00:00:00Z'))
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

  it('keeps a noted bucket hovered from anywhere on its marker', async () => {
    await renderChart(OrgRole.MEMBER, [personNote('Launch', '2026-05-02T09:00:00Z')])

    fireEvent.pointerMove(await marker(/^1 note/), { ...pointerAt(3), buttons: 0 })

    expect(await screen.findByText('Launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Add a note/ })).toBeNull()
  })
})
