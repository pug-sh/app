import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { type Timestamp, timestampFromDate, timestampMs } from '@bufbuild/protobuf/wkt'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactElement } from 'react'
import { expect, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import {
  type Annotation,
  AnnotationSchema,
  BurstDetailsSchema,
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
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { AnnotationsProvider } from '@/pages/routegen/insights/charts/annotations-context'
import type { ChartComparison } from '@/pages/routegen/insights/charts/common'
import { LineChart } from '@/pages/routegen/insights/charts/line-chart'
import type { ChartPoint } from '@/pages/routegen/insights/charts/types'
import { rpc } from './annotations-rpc'

// Draws charts with notes on them, for the tests of both. Each test file mocks '@/api/rpc' and the charts' ParentSize
// with annotations-rpc.ts, since vi.mock only works from a test file.

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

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

export const burstNote = (text: string, start: string) =>
  create(AnnotationSchema, {
    id: `id-${text}`,
    text,
    origin: Origin.BURST,
    category: Category.TRAFFIC,
    startTime: timestampFromDate(new Date(start)),
    endTime: timestampFromDate(new Date(new Date(start).getTime() + 30 * 60_000)),
    details: { case: 'burst', value: create(BurstDetailsSchema, { setupPeakVisitorCount: 3n }) },
  })

// Answers as the server does: a read has its own window's notes, and a write shows in the next one.
export const serveNotes = (notes: Annotation[]) => {
  let stored = notes
  rpc.list.mockImplementation(async ({ startTime, endTime }: ListRequest) => {
    const at = (time?: Timestamp) => (time ? timestampMs(time) : 0)
    const annotations = stored.filter(note => at(startTime) <= at(note.startTime) && at(note.startTime) < at(endTime))
    return create(ListResponseSchema, { annotations })
  })
  rpc.create.mockImplementation(async ({ text, startTime, emoji, category, uri }: CreateRequest) => {
    const annotation = create(AnnotationSchema, {
      id: `id-${text}`,
      text,
      startTime,
      emoji,
      category,
      uri,
      origin: Origin.PERSON,
      authorDisplayName: 'Ada',
    })
    stored = [...stored, annotation]
    return create(CreateResponseSchema, { annotation })
  })
  rpc.update.mockImplementation(async (request: UpdateRequest) => {
    const { id, updateMask } = request
    // The mask names start_time, and the message startTime.
    const keys = updateMask?.paths.map(path => path.replace(/_(.)/g, (_, letter) => letter.toUpperCase())) ?? []
    const changed = Object.fromEntries(keys.map(key => [key, request[key as keyof UpdateRequest]]))
    stored = stored.map(note => (note.id === id ? create(AnnotationSchema, { ...note, ...changed }) : note))
    return create(UpdateResponseSchema, { annotation: stored.find(note => note.id === id) })
  })
  rpc.delete.mockImplementation(async ({ id }: DeleteRequest) => {
    stored = stored.filter(note => note.id !== id)
  })
}

// Charts over a window whose notes they draw, as a page or a tile has them.
export const withNotes = (charts: ReactElement, range = may(1, 4)) => (
  <AnnotationsProvider range={range} granularity={Granularity.DAY}>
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
) => {
  const drawn = (next: ReactElement) => (notes ? withNotes(next, range) : next)
  const page = await renderPage(role, notes ?? [], drawn(chart))
  return { ...page, redraw: (next: ReactElement) => page.redraw(drawn(next)) }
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
// The middle of a "+", or of the first chip in a stack.
export const centerOf = (button: HTMLElement) => {
  const { x, y } = cornerOf(button)
  return { x: x + 12, y: y + 12 }
}

// Days 1, 2 and 3 of three sit at the chart's left, middle and right.
export const pointerAt = (day: number) => ({ clientX: 60 + (day - 1) * 360 })
export const plotOf = (container: HTMLElement) =>
  container.querySelector('svg > g[transform^="translate("]') as SVGGElement
export const hover = (container: HTMLElement, day: number) => fireEvent.mouseMove(plotOf(container), pointerAt(day))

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
