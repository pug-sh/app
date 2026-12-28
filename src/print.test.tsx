import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import type { Window as HappyDOMWindow } from 'happy-dom'
import { Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  RetentionCohortSchema,
  TopKQuery_Dimension,
  TopKRowSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { Toaster } from '@/components/ui/sonner'
import { noteNeededWidths } from '@/lib/print-width'
import { DashboardGrid } from '@/pages/routegen/dashboards/grid'
import { Sparkline } from '@/pages/routegen/dashboards/kpi-tile'
import {
  AreaChart,
  BarChart,
  FunnelChart,
  LineChart,
  PieChart,
  RetentionCohort,
  SankeyChart,
  TopKList,
} from '@/pages/routegen/insights/charts'
import { Shell } from '@/pages/shared-dashboard-skeleton'

// happy-dom reports a chart's container as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 300 }),
}))

// What a browser applies when it prints: the `@media print` block that ends index.css. Vitest loads no CSS, so the
// block is read from the file, and happy-dom applies it once its media type is print.
const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8')
const PRINT_RULES = css.slice(css.lastIndexOf('@media print {'))
const device = () => (document.defaultView as unknown as HappyDOMWindow).happyDOM.settings.device

afterEach(() => {
  vi.unstubAllGlobals()
  device().mediaType = 'screen'
  document.getElementById('print-rules')?.remove()
  toast.dismiss()
})

const printing = () => {
  const style = document.createElement('style')
  style.id = 'print-rules'
  style.textContent = PRINT_RULES
  document.head.append(style)
  device().mediaType = 'print'
}

// The app renders into #root, where the print rules keep everything but what they name.
const inRoot = () => document.body.appendChild(Object.assign(document.createElement('div'), { id: 'root' }))
const displayOf = (element: Element) => getComputedStyle(element).display

// Sonner draws its toasts in place, inside #root, and fixed, so Chrome would stamp one on every page.
it('leaves a toast off the print, as it does the sidebar', async () => {
  printing()
  render(
    <>
      <div data-slot="sidebar">Sidebar</div>
      <main>Session</main>
      <Toaster />
    </>,
    { container: inRoot() },
  )
  toast('Copy failed')
  const toaster = (await screen.findByText('Copy failed')).closest('[data-sonner-toaster]')
  expect(toaster).not.toBeNull()
  expect(displayOf(screen.getByText('Sidebar'))).toBe('none')
  expect(displayOf(screen.getByText('Session'))).toBe('block')
  expect(displayOf(toaster as Element)).toBe('none')
})

// Nothing is measured again for a print. What a script drew to the width it found on the screen keeps that width, and
// the paper cut off the rest. So its page is scaled as a whole, from the width noted as the print starts.
describe('a page drawn to the width of the screen', () => {
  const SHOWN = 1173
  const LEAST = 878

  const trend = {
    data: [1, 2, 3].map(day => ({ date: new Date(Date.UTC(2026, 4, day)), values: [day] })),
    seriesNames: ['page_view'],
    seriesColors: [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }],
    granularity: Granularity.DAY,
    timeZone: 'UTC',
  }
  const steps = [
    { name: 'page_view', count: 100 },
    { name: 'purchase', count: 40 },
  ]
  const flow = {
    nodes: ['home', 'pricing'].map((name, stepDepth) => ({ id: name, name, stepDepth, isOthers: false })),
    links: [{ source: 0, target: 1, value: 100, sourceName: 'home', targetName: 'pricing' }],
    droppedLinks: 0,
    collapsedNodes: 0,
  }
  const cohort = create(RetentionCohortSchema, { cohort: '2026-05-01T00:00:00Z', cohortSize: 10 })
  const retention = (
    <RetentionCohort
      cohorts={[cohort]}
      buckets={[]}
      granularity={Granularity.DAY}
      timeZone="UTC"
      startIsReturn={false}
    />
  )

  // happy-dom lays nothing out either, so every element has the page's width from here, or the least one when asked.
  const print = (page: ReactNode) => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.style.width === 'min-content' ? LEAST : SHOWN
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
    const { container, rerender } = render(page, { container: inRoot() })
    noteNeededWidths()
    printing()
    // The variables are filled in, and the division is left to the browser.
    const zoom = (box = '[data-fits-paper]') => {
      const [scaled] = container.querySelectorAll(box)
      expect(scaled).toBeDefined()
      return getComputedStyle(scaled).zoom
    }
    return { zoom, rerender }
  }
  const pageWith = (content: ReactNode) => <main data-fits-paper>{content}</main>

  it.each<[string, () => ReactNode]>([
    ['a line chart', () => <LineChart {...trend} />],
    ['an area chart', () => <AreaChart {...trend} />],
    ['a bar chart', () => <BarChart {...trend} />],
    ['a small line in a tile', () => <Sparkline points={[{ value: 1 }, { value: 2 }]} />],
    ['a funnel', () => <FunnelChart series={[{ label: 'All', color: '#888888', steps }]} />],
    ['a user flow', () => <SankeyChart data={flow} />],
    ['a retention table', () => retention],
    [
      "a dashboard's tiles",
      () => <DashboardGrid tiles={[create(DashboardTileSchema, { id: 't1' })]} renderTile={() => null} />,
    ],
    // MapLibre can't draw here. It puts this class on the element it is given.
    ['a map', () => <div className="maplibregl-map" />],
  ])('is scaled from that width with %s on it', (_, drawing) => {
    expect(print(pageWith(drawing())).zoom()).toContain(`${SHOWN}px`)
  })

  it('is scaled on a public link too', () => {
    const page = (
      <Shell>
        <LineChart {...trend} />
      </Shell>
    )
    expect(print(page).zoom()).toContain(`${SHOWN}px`)
  })

  // Settings: a column of 768px fits the paper nearly as it is, however wide the page around it is shown.
  it('is scaled by the width of the column its chart is in, where that has one', () => {
    const column = (
      <div data-fits-paper>
        <BarChart {...trend} />
      </div>
    )
    const { zoom } = print(pageWith(column))
    expect(zoom()).not.toContain(`${SHOWN}px`)
    expect(zoom('main > div')).toContain(`${SHOWN}px`)
  })

  // A table can be laid out anew for the paper, down to what its columns need. So it is scaled by itself, and less.
  it('has a wide table scaled by itself, from the least width it takes', () => {
    const box = (
      <div data-fits-paper>
        <table style={{ width: '100%' }} />
      </div>
    )
    const { zoom } = print(pageWith(box))
    expect(zoom()).toContain(' 0px')
    expect(zoom('main > div')).toContain(` ${LEAST}px`)
    expect(screen.getByRole('table').style.width).toBe('100%')
  })

  // Nobody can scroll on paper. Only the browser knows how wide a table's box is there, and works out from that how
  // high the line gets. Here the sum is done by hand.
  it.each([
    ['says that columns are missing from a table wider than its box', LEAST - 1, true],
    ['says nothing of that where the table fits', LEAST, false],
  ])('%s', (_, box, said) => {
    print(pageWith(retention))
    const { maxHeight, overflow } = getComputedStyle(screen.getByText(/^Not every column fits on the paper/))
    const [, needed, times] = /^calc\(\((\d+)px - 100cqw\) \* (\d+)\)$/.exec(maxHeight) ?? []
    expect(Number(needed)).toBe(LEAST)
    expect((Number(needed) - box) * Number(times) > 0).toBe(said)
    expect(overflow).toBe('hidden')
  })

  // Each of its small events is drawn thicker than it counts, which takes more height than the chart reckons with.
  const pages = Array.from({ length: 30 }, (_, i) => `page_${i}`)
  const busyFlow = {
    ...flow,
    nodes: ['home', ...pages].map((name, i) => ({ id: name, name, stepDepth: Math.min(i, 1), isOthers: false })),
    links: pages.map((targetName, i) => ({
      source: 0,
      target: i + 1,
      value: i === 0 ? 10_000 : 1,
      sourceName: 'home',
      targetName,
    })),
  }

  // On the screen its box scrolls. On paper the box would cut off what has no room, and fade what comes last.
  it.each([
    ['wider', flow, { width: 200, height: 300 }],
    ['higher', flow, { width: 1000, height: 100 }],
    ['wider and higher', flow, { width: 200, height: 100 }],
    ['higher, with many small events,', busyFlow, { width: 1000, height: 400 }],
  ])('has a user flow %s than its box shrunk to it', (_, data, box) => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly tell: (entries: { contentRect: typeof box }[]) => void) {}
        observe = () => this.tell([{ contentRect: box }])
        disconnect = () => {}
      },
    )
    print(pageWith(<SankeyChart data={data} />))
    const drawing = screen.getByRole('img')
    const fit = Number(drawing.style.getPropertyValue('--fit'))
    const room = (side: 'width' | 'height') => box[side] / (Number(drawing.getAttribute(side)) * fit)
    expect(fit).toBeLessThan(1)
    // It fills the box one way, and has room left the other.
    expect(Math.min(room('width'), room('height'))).toBeCloseTo(1)
    expect([...drawing.classList]).toContain('print:[zoom:var(--fit)]')
    expect([...(drawing.parentElement?.classList ?? [])]).toContain('print:mask-none!')
  })

  // These fit any width by themselves, so their letters keep their size.
  it.each<[string, () => ReactNode]>([
    [
      'a ranking',
      () => (
        <TopKList
          rows={[create(TopKRowSchema, { dimensionValue: 'IN', value: 50 })]}
          dimension={TopKQuery_Dimension.PROPERTY}
          property="$country"
          metric={AggregationType.TOTAL}
        />
      ),
    ],
    ['a pie', () => <PieChart {...trend} aggregations={[AggregationType.TOTAL]} />],
    ['an icon', () => <Users />],
  ])('is laid out for the paper with %s on it', (_, content) => {
    expect(print(pageWith(content())).zoom()).not.toContain(`${SHOWN}px`)
  })

  // The frame around the pages stays when the next one opens.
  it('is laid out for the paper once its chart is gone', () => {
    const { zoom, rerender } = print(pageWith(<LineChart {...trend} />))
    rerender(pageWith(<p>Members</p>))
    noteNeededWidths()
    expect(zoom()).not.toContain(`${SHOWN}px`)
  })
})
