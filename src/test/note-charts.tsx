import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { type Timestamp, timestampFromDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps, ReactElement } from 'react'
import { expect, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  type Annotation,
  AnnotationSchema,
  BurstDetailsSchema,
  CompareResponseSchema,
  type CreateRequest,
  CreateResponseSchema,
  type DeleteRequest,
  type ListRequest,
  ListResponseSchema,
  Origin,
  type UpdateRequest,
  UpdateResponseSchema,
} from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { type OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AnnotationsProvider } from '@/pages/routegen/insights/charts/annotations-context'
import type { ChartComparison } from '@/pages/routegen/insights/charts/common'
import { LineChart } from '@/pages/routegen/insights/charts/line-chart'
import { MARKER_SIZE } from '@/pages/routegen/insights/charts/rail-layout'
import type { ChartPoint } from '@/pages/routegen/insights/charts/types'
import { rpc } from './annotations-rpc'
import { refusedBecause } from './rpc-errors'

// Draws charts with notes on them, for the tests of both. Each test file mocks '@/api/rpc' and the charts' ParentSize
// with annotations-rpc.ts, since vi.mock only works from a test file.

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientTop', { value: 0, configurable: true })

export const COLORS: SeriesColor[] = Array.from({ length: 6 }, () => ({
  line: '#4c8dff',
  fill: '#4c8dff1a',
  dot: '#4c8dff',
}))
export const NAMES = ['page_view', 'signup', 'purchase', 'search', 'share', 'refund']

// Daily buckets from May 1, 2026, in UTC.
export const daily = (...values: number[][]): ChartPoint[] =>
  values.map((v, i) => ({ date: new Date(Date.UTC(2026, 4, 1 + i)), values: v }))
export const RISING = daily([1], [2], [3])
// Buckets starting on the given days of May 2026.
export const startingOn = (...days: number[]): ChartPoint[] =>
  days.map((day, i) => ({ date: new Date(Date.UTC(2026, 4, day)), values: [i + 1] }))
// From the start of one day of May 2026 to the start of another.
export const may = (from: number, to: number) => ({
  from: new Date(Date.UTC(2026, 4, from)),
  to: new Date(Date.UTC(2026, 4, to)),
})

export const lineChart = (data: ChartPoint[], comparison?: ChartComparison, granularity = Granularity.DAY) => (
  <LineChart
    data={data}
    seriesNames={NAMES.slice(0, data[0].values.length)}
    seriesColors={COLORS}
    granularity={granularity}
    timeZone="UTC"
    comparison={comparison}
  />
)

export const personNote = (text: string, start: string, fields?: MessageInitShape<typeof AnnotationSchema>) =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin: Origin.PERSON,
    authorDisplayName: 'Ada',
    startTime: timestampFromDate(new Date(start)),
    ...fields,
  })

export const rangeNote = (
  text: string,
  start: string,
  end: string,
  fields?: MessageInitShape<typeof AnnotationSchema>,
) => personNote(text, start, { endTime: timestampFromDate(new Date(end)), ...fields })

export const burstNote = (text: string, start: string, counts?: MessageInitShape<typeof BurstDetailsSchema>) =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin: Origin.BURST,
    category: Category.TRAFFIC,
    startTime: timestampFromDate(new Date(start)),
    endTime: timestampFromDate(new Date(new Date(start).getTime() + 30 * 60_000)),
    details: { case: 'burst', value: create(BurstDetailsSchema, { setupPeakVisitorCount: 3n, ...counts }) },
  })

// A note pug wrote of an origin after bursts, over a day from start unless fields say otherwise. Its end is exclusive,
// as a person's range's is.
export const pugNote = (
  text: string,
  start: string,
  origin: Origin,
  fields?: MessageInitShape<typeof AnnotationSchema>,
) =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin,
    category: Category.TRAFFIC,
    startTime: timestampFromDate(new Date(start)),
    endTime: timestampFromDate(new Date(new Date(start).getTime() + 24 * 60 * 60_000)),
    ...fields,
  })

// One that says how many visitors a new page had.
export const pageNote = (text: string, start: string, path: string, visitorCount = 24n) =>
  pugNote(text, start, Origin.PAGE_LAUNCH, { details: { case: 'pageLaunch', value: { path, visitorCount } } })

const at = (time?: Timestamp) => (time ? timestampMs(time) : 0)
// Whether a note was on at some time in a window. A person's range is over at its end, and a burst still on.
const isDuring = (note: Annotation, { startTime, endTime }: ListRequest) => {
  const start = at(note.startTime)
  const overAt = note.ongoing ? Number.POSITIVE_INFINITY : at(note.endTime)
  const lastOn = Math.max(start, note.origin === Origin.BURST ? overAt : overAt - 1)
  return start < at(endTime) && lastOn >= at(startTime)
}

// Answers as the server does: a read has its own window's notes, and a write shows in the next one. One to a note that
// is gone is refused, and so is one with an etag the note no longer has.
export const serveNotes = (notes: Annotation[]) => {
  let stored = notes
  const named = ({ id, etag }: UpdateRequest | DeleteRequest) => {
    const note = stored.find(each => each.id === id)
    if (!note) throw refusedBecause('ANNOTATION_NOT_FOUND', Code.NotFound)
    if (etag && etag !== note.etag) throw refusedBecause('ANNOTATION_CHANGED', Code.Aborted)
    return note
  }
  rpc.list.mockImplementation(async (window: ListRequest) =>
    create(ListResponseSchema, { annotations: stored.filter(note => isDuring(note, window)) }),
  )
  rpc.compare.mockResolvedValue(create(CompareResponseSchema))
  rpc.create.mockImplementation(async (request: CreateRequest) => {
    const { text, startTime, endTime, ongoing, emoji, category, uri, chartQuery } = request
    const annotation = create(AnnotationSchema, {
      id: `id-${text}`,
      text,
      startTime,
      endTime,
      ongoing,
      emoji,
      category,
      uri,
      chartQuery,
      origin: Origin.PERSON,
      authorDisplayName: 'Ada',
    })
    stored = [...stored, annotation]
    return create(CreateResponseSchema, { annotation })
  })
  rpc.update.mockImplementation(async (request: UpdateRequest) => {
    const note = named(request)
    // The mask names start_time, and the message startTime.
    const keys = request.updateMask?.paths.map(path => path.replace(/_(.)/g, (_, letter) => letter.toUpperCase())) ?? []
    const changed = Object.fromEntries(keys.map(key => [key, request[key as keyof UpdateRequest]]))
    const annotation = create(AnnotationSchema, { ...note, ...changed, etag: String(Number(note.etag) + 1) })
    stored = stored.map(each => (each === note ? annotation : each))
    return create(UpdateResponseSchema, { annotation })
  })
  rpc.delete.mockImplementation(async (request: DeleteRequest) => {
    const note = named(request)
    stored = stored.filter(each => each !== note)
  })
}

// What the server says of a chart in the week after a note: its figure, and the other notes in those days.
export const weekAfter = ({ startTime }: Annotation, annotations: Annotation[]) =>
  create(CompareResponseSchema, {
    comparison: {
      after: {
        timeRange: { from: startTime, to: timestampFromDate(new Date(at(startTime) + 7 * 24 * 60 * 60_000)) },
        value: 51,
      },
      annotations,
    },
  })

// The query of a trends chart of these events.
export const trendsOf = (...kinds: string[]) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: kinds.map(kind => ({ event: { kind } })),
  })

// What a page can have besides a window: a way to change it, and a query of its charts.
type Page = Pick<ComponentProps<typeof AnnotationsProvider>, 'onZoom' | 'onShowFunnel' | 'chartQuery' | 'figure'>

// Charts over a window whose notes they draw, as a page or a tile has them.
export const withNotes = (charts: ReactElement, range = may(1, 4), page?: Page) => (
  <AnnotationsProvider range={range} granularity={Granularity.DAY} {...page}>
    {charts}
  </AnnotationsProvider>
)

// Renders a page of charts for someone of that role, past its charts' reveal. redraw puts another in its place. With no
// notes the test answers for the server itself.
export const renderPage = async (role: OrgRole, notes: Annotation[] | undefined, page: ReactElement) => {
  if (notes) serveNotes(notes)
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', reportingTimezone: 'UTC' }))
  const tree = (drawn: ReactElement) => (
    <Provider store={store}>
      <TooltipProvider>
        <StaticChartPreviewProvider>{drawn}</StaticChartPreviewProvider>
      </TooltipProvider>
    </Provider>
  )
  const view = render(tree(page))
  await act(async () => {})
  return { ...view, store, redraw: (next: ReactElement) => act(async () => view.rerender(tree(next))) }
}

// One chart, inside a provider holding the notes, or with no provider at all when notes is undefined.
export const renderChart = async (
  role: OrgRole,
  notes: Annotation[] | undefined,
  chart: ReactElement = lineChart(RISING),
  range = may(1, 4),
  page?: Page,
) => {
  const drawn = (next: ReactElement) => (notes ? withNotes(next, range, page) : next)
  const view = await renderPage(role, notes ?? [], drawn(chart))
  return { ...view, redraw: (next: ReactElement) => view.redraw(drawn(next)) }
}

export const marker = (name: RegExp) => screen.findByRole('button', { name })
export const chipsDrawn = () => [...document.querySelectorAll<HTMLElement>('button[data-note-chip]')]
export const findChips = () =>
  waitFor(() => {
    const chips = chipsDrawn()
    expect(chips).not.toHaveLength(0)
    return chips
  })

// Where an element's top left corner is in the chart, by the px its styles and its parents' place it at.
export const cornerOf = (element: HTMLElement) => {
  const corner = { x: 0, y: 0 }
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    corner.x += Number.parseFloat(at.style.left) || 0
    corner.y += Number.parseFloat(at.style.top) || 0
  }
  return corner
}
// The middle of a "+", or of a marker's button.
export const centerOf = (button: HTMLElement) => {
  const { x, y } = cornerOf(button)
  return { x: x + MARKER_SIZE / 2, y: y + MARKER_SIZE / 2 }
}

// Days 1, 2 and 3 of three sit at the chart's left, middle and right.
export const pointerAt = (day: number) => ({ clientX: 60 + (day - 1) * 360 })
export const plotOf = (container: HTMLElement) =>
  container.querySelector('svg > g[transform^="translate("]') as SVGGElement
// Where the plot starts in the chart, and how wide it is.
export const plotBox = (container: HTMLElement) => {
  const [left, top] =
    plotOf(container)
      .getAttribute('transform')
      ?.match(/[\d.]+/g)
      ?.map(Number) ?? []
  return { left, top, width: Number(plotOf(container).querySelector('rect')?.getAttribute('width')) }
}
// The middle of a bar of the chart, for a pointer.
export const middleOf = (container: HTMLElement, bar: Element) => {
  const { left, top } = plotBox(container)
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(name =>
    Number.parseFloat(bar.getAttribute(name) ?? ''),
  )
  return { clientX: left + x + width / 2, clientY: top + y + height / 2 }
}
export const hover = (container: HTMLElement, day: number) => fireEvent.mouseMove(plotOf(container), pointerAt(day))

// The marker a chip's button stands for, which has the pointer, and where the pointer lands on it.
export const markerOf = (chip: HTMLElement) =>
  document.querySelector(`[data-note-marker="${chip.dataset.noteChip}"]`) as SVGGElement
export const hitOf = (chip: HTMLElement) => markerOf(chip).querySelector('rect') as SVGRectElement
// As a browser sends a mouse onto a marker, and off it to the plot.
export const pointAt = (chip: HTMLElement) => fireEvent.mouseEnter(hitOf(chip))
export const pointAway = (chip: HTMLElement, container: HTMLElement) =>
  fireEvent.mouseLeave(hitOf(chip), { relatedTarget: plotOf(container) })

export const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 60)))

// As a browser sends it: a mouse's or a finger's click names its pointer, a keyboard's or a screen reader's doesn't.
export const clickWith = (button: HTMLElement, pointerType: 'mouse' | 'touch' | '') =>
  fireEvent(button, new PointerEvent('click', { bubbles: true, cancelable: true, detail: 1, pointerType }))

// Opens a chip's notes in the drawer.
export const openNotes = async (name: RegExp) => {
  fireEvent.click(await marker(name))
  return screen.findByRole('dialog')
}

// Opens the composer on a day of May 2026, from the chart's "+".
export const openComposer = async (container: HTMLElement, day = 2) => {
  hover(container, day)
  fireEvent.click(await marker(new RegExp(`^Add a note, May\\s${day}`)))
  return screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Note' })
}

// Base UI takes a closed popup away once its animations end, and these never do.
export const keepFading = () => {
  const endless = { finished: new Promise(() => {}) } as Partial<Animation> as Animation
  vi.spyOn(Element.prototype, 'getAnimations').mockReturnValue([endless])
}
