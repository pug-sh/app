import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  RetentionCohortSchema,
  RetentionSeriesSchema,
  SessionMetric,
  TopKQuery_Dimension,
  type UserFlowResult,
  UserFlowResultSchema,
  WeekdayHourResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { daysFrom, KINDS, pointsAnswer, repeat } from '@/test/funnel-points'
import { translatePage } from '@/test/page-translator'
import { sentence } from '@/test/sentence'
import { inZone } from '@/test/timezone'
import { weekOf } from '@/test/weekday-hour-answers'
import type { ChartPoint } from './charts/types'
import type { ViewMode } from './constants'
import { InsightsContent } from './content'
import { overTimeOf } from './funnel-points'
import { toFunnelSeriesData } from './funnel-series'
import type { Trend } from './trend'
import { buildSankeyData } from './user-flow'

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 800, height: 400 }),
}))

// content.tsx reads activeProjectTimezoneAtom, which pulls workspace.atoms, then api/rpc, then transport, and that
// throws at module scope with no VITE_API_BASE_URL. Nothing here reads an RPC atom; the stubs exist only to keep
// transport out of the graph.
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

const at = (hour: number) => new Date(Date.UTC(2026, 6, 19, hour))

const ZERO: ChartPoint[] = [0, 1, 2].map(h => ({ date: at(h), values: [0] }))
const LIVE: ChartPoint[] = [1, 2, 3].map((v, i) => ({ date: at(i), values: [v] }))

const comparison = (values: number[]) => ({
  label: 'vs prior day',
  values,
  color: { line: '#4c8dff99', fill: '#4c8dff1a', dot: '#4c8dff99' },
})

type Props = ComponentProps<typeof InsightsContent>

const CAPTION = 'Dashed line is the previous period'
const EMPTY = 'No events recorded in this period'

// Scoped to the render's own container: several of these render more than once, and RTL's queries
// default to document.body, where every mount is still attached.
const shows = (container: HTMLElement, text: string) => container.textContent?.includes(text) ?? false

const base = {
  error: null,
  retry: () => {},
  unknownResultCase: false,
  resultCase: 'trends',
  resultSeriesCount: 1,
  isRetention: false,
  isTrends: true,
  isUserFlow: false,
  hasIncompleteNumericAggregation: false,
  points: LIVE,
  seriesNames: ['page_view'],
  seriesColors: COLORS,
  seriesAggregations: [AggregationType.TOTAL],
  viewMode: 'area' as const,
  granularity: Granularity.HOUR,
  breakdowns: [],
  breakdownResponseLimit: 100,
  retentionSeriesList: [],
  retentionLabels: [],
  retentionCohorts: [],
  funnelSeriesData: [],
  hideLegend: true,
}

describe('InsightsContent with an hour that isn’t over', () => {
  // Hours up to the running one. A strip for one of 24 is too narrow for the words.
  const NOW = new Date(Date.UTC(2026, 6, 19, 23, 20))
  const DAY: ChartPoint[] = Array.from({ length: 24 }, (_, hour) => ({ date: at(hour), values: [hour + 3] }))
  const counted = { range: { from: at(0), to: NOW, label: 'Last 24 hours' }, at: NOW }
  const SAID = 'Dotted end is still counting'

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it.each(['area', 'line'] as const)('says it under the chart as %s, beside what else there is to say', viewMode => {
    const { container } = render(
      <InsightsContent
        {...base}
        viewMode={viewMode}
        chartData={DAY}
        counted={counted}
        comparison={comparison(DAY.map(() => 9))}
      />,
    )
    expect(shows(container, `${CAPTION} · ${SAID}`)).toBe(true)
  })

  it('leaves it to the hover on a board, but for a page of one chart', () => {
    const board = render(<InsightsContent {...base} chartData={DAY} counted={counted} compact />)
    expect(board.container.querySelector('[data-open-end]')).toBeTruthy()
    expect(shows(board.container, SAID)).toBe(false)

    const alone = render(<InsightsContent {...base} chartData={DAY} counted={counted} compact alone />)
    expect(shows(alone.container, SAID)).toBe(true)
  })

  it('hands it to a caller with a line of its own', () => {
    const onEndCaption = vi.fn()
    const { container, unmount } = render(
      <InsightsContent {...base} chartData={DAY} counted={counted} compact onEndCaption={onEndCaption} />,
    )
    expect(shows(container, SAID)).toBe(false)
    expect(onEndCaption).toHaveBeenLastCalledWith('counting')
    unmount()
    expect(onEndCaption).toHaveBeenLastCalledWith(undefined)
  })

  it.each([
    ['once the chart shows bars', { viewMode: 'bar-grouped' as const }],
    ['once the hour is over', { counted: { range: { from: at(0), to: at(24) }, at: at(48) } }],
  ])('says nothing %s', (_, change) => {
    const chart = <InsightsContent {...base} chartData={DAY} counted={counted} />
    const { container, rerender } = render(chart)
    expect(shows(container, SAID)).toBe(true)
    rerender(<InsightsContent {...base} chartData={DAY} counted={counted} {...change} />)
    expect(shows(container, SAID)).toBe(false)
  })
})

// A window that fell to zero is exactly what a compare line is for, so the empty state has to yield
// to it, but only when the prior window has something to show.
describe('InsightsContent usual range', () => {
  const HINT = 'About 9 in 10 days fall inside.'
  const SAID = 'Shaded band is the usual range'
  const usual = {
    band: { label: 'Usual', ranges: LIVE.map(() => ({ low: 2, high: 9 })) },
    caption: SAID,
    hint: HINT,
  }
  const bands = (container: HTMLElement) => container.querySelectorAll('g.chart-band')

  it.each(['area', 'line'] as const)('shades it, and says so between the others, as %s', viewMode => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 6, 19, 23, 20) })
    const day: ChartPoint[] = Array.from({ length: 24 }, (_, hour) => ({ date: at(hour), values: [hour + 3] }))
    const ranges = day.map((_, hour) => (hour < 23 ? { low: 2, high: 40 } : undefined))
    const { container } = render(
      <InsightsContent
        {...base}
        viewMode={viewMode}
        chartData={day}
        counted={{ range: { from: at(0), to: new Date(), label: 'Last 24 hours' }, at: new Date() }}
        comparison={comparison(day.map(() => 9))}
        usual={{ ...usual, band: { label: 'Usual', ranges } }}
      />,
    )
    vi.useRealTimers()
    expect(bands(container)).toHaveLength(1)
    expect(shows(container, `${CAPTION} · ${SAID} · Dotted end is still counting`)).toBe(true)
  })

  it('says it on a board too, and explains it on focus and to a screen reader', async () => {
    render(<InsightsContent {...base} chartData={LIVE} usual={usual} compact />)
    const said = screen.getByRole('button', { name: SAID })
    expect(said.getAttribute('aria-description')).toBe(HINT)
    expect(screen.queryByText(HINT)).toBeNull()
    fireEvent.focus(said)
    expect(await screen.findByText(HINT)).toBeTruthy()
  })

  it('says why there is no band, with nothing more to explain', () => {
    const { container } = render(
      <InsightsContent {...base} viewMode="line" chartData={LIVE} usual={{ caption: 'No usual range yet' }} />,
    )
    expect(shows(container, 'No usual range yet')).toBe(true)
    expect(screen.queryByRole('button', { name: 'No usual range yet' })).toBeNull()
    expect(bands(container)).toHaveLength(0)
  })

  it.each(['bar-grouped', 'pie', 'table'] as const)('leaves it out as %s', viewMode => {
    const { container } = render(<InsightsContent {...base} viewMode={viewMode} chartData={LIVE} usual={usual} />)
    expect(shows(container, SAID)).toBe(false)
    expect(bands(container)).toHaveLength(0)
  })

  it.each(['area', 'line'] as const)('draws a line that stays at zero under it, as %s', viewMode => {
    const { container } = render(<InsightsContent {...base} viewMode={viewMode} chartData={ZERO} usual={usual} />)
    expect(bands(container)).toHaveLength(1)
    expect(shows(container, SAID)).toBe(true)
    expect(shows(container, EMPTY)).toBe(false)
  })

  it.each([
    ['bars, which have no band', { viewMode: 'bar-grouped' as const, usual }],
    ['a line without one', { viewMode: 'line' as const, usual: { caption: 'No usual range yet' } }],
  ])('says that a period of zeros is empty over %s', (_, props) => {
    const { container } = render(<InsightsContent {...base} chartData={ZERO} {...props} />)
    expect(container.textContent).toBe(EMPTY)
  })
})

// A browser's translation keeps the first text of an element that holds more than that text.
it.each<[string, Partial<Props>, Partial<Props>, string]>([
  [
    'usual range',
    { usual: { caption: 'No usual range yet' } },
    { usual: { caption: "Couldn't work it out" } },
    `${CAPTION} · Couldn't work it out`,
  ],
  [
    'rolling average',
    { analysis: { rolling: 7, runningTotal: false, goals: [], percentStack: false, trendLine: false } },
    { analysis: { rolling: 28, runningTotal: false, goals: [], percentStack: false, trendLine: false } },
    `28-hour average · ${CAPTION}`,
  ],
])('says the next %s on a page that a browser has translated', (_, first, next, says) => {
  const chart = (props: Partial<Props>) => (
    <InsightsContent {...base} viewMode="line" chartData={LIVE} comparison={comparison([4, 5, 6])} {...props} />
  )
  const { container, rerender } = render(chart(first))
  translatePage(container)
  rerender(chart(next))
  expect(container.textContent).toContain(says)
})

describe('InsightsContent compare-vs-prior', () => {
  it('draws the prior window over a live window that is all zeros', () => {
    const { container } = render(<InsightsContent {...base} chartData={ZERO} comparison={comparison([40, 50, 60])} />)

    expect(shows(container, EMPTY)).toBe(false)
    expect(container.querySelectorAll('path[stroke-dasharray]').length).toBeGreaterThan(0)
  })

  it('keeps the empty state when neither window has data', () => {
    const { container } = render(<InsightsContent {...base} chartData={ZERO} comparison={comparison([0, 0, 0])} />)

    expect(shows(container, EMPTY)).toBe(true)
  })

  it('keeps the empty state when there is no comparison at all', () => {
    const { container } = render(<InsightsContent {...base} chartData={ZERO} />)

    expect(shows(container, EMPTY)).toBe(true)
  })

  // The caption stands in for a legend, so it must not outlive the line it names.
  it('names the dashed line only when one is drawn', () => {
    const drawn = render(<InsightsContent {...base} chartData={LIVE} comparison={comparison([40, 50, 60])} />)
    expect(shows(drawn.container, CAPTION)).toBe(true)

    const none = render(<InsightsContent {...base} chartData={LIVE} />)
    expect(shows(none.container, CAPTION)).toBe(false)

    const empty = render(<InsightsContent {...base} chartData={ZERO} comparison={comparison([0, 0, 0])} />)
    expect(shows(empty.container, CAPTION)).toBe(false)
  })

  // With the caption suppressed, what is reported is the only thing naming the line.
  it('hands the caption to a hoisting caller instead of drawing it', () => {
    const onComparisonCaption = vi.fn()
    const { container, unmount } = render(
      <InsightsContent
        {...base}
        chartData={LIVE}
        comparison={comparison([40, 50, 60])}
        onComparisonCaption={onComparisonCaption}
      />,
    )

    expect(shows(container, CAPTION)).toBe(false)
    expect(onComparisonCaption).toHaveBeenLastCalledWith('line')

    unmount()
    expect(onComparisonCaption).toHaveBeenLastCalledWith(undefined)
  })

  // Silence: a view that never draws a line has nothing to report and the caller's own initial state
  // stands. What must never happen is claiming one.
  it('says nothing to a hoisting caller when no line is drawn', () => {
    const onComparisonCaption = vi.fn()
    render(<InsightsContent {...base} chartData={LIVE} onComparisonCaption={onComparisonCaption} />)

    expect(onComparisonCaption).not.toHaveBeenCalled()
  })

  // A comparison with no data draws no line, and unexplained that reads as one that didn't work.
  it('says when the earlier window held no data, inline or to a hoisting caller', () => {
    const inline = render(<InsightsContent {...base} chartData={LIVE} comparisonEmpty />)
    expect(shows(inline.container, 'No data in the previous period')).toBe(true)
    expect(shows(inline.container, CAPTION)).toBe(false)

    const spy = vi.fn()
    render(<InsightsContent {...base} chartData={LIVE} comparisonEmpty onComparisonCaption={spy} />)
    expect(spy).toHaveBeenLastCalledWith('empty')
  })

  it.each([
    ['bars, which draw no comparison', { chartData: LIVE, viewMode: 'bar-grouped' as const }],
    ['a window of zeros, which shows the empty state', { chartData: ZERO }],
    ['a window with no rows', { chartData: [] }],
  ])('says nothing of an empty earlier window over %s', (_, props) => {
    const spy = vi.fn()
    render(<InsightsContent {...base} {...props} comparisonEmpty onComparisonCaption={spy} />)
    expect(spy).not.toHaveBeenCalled()
  })

  // Every gate that hides the inline caption has to reach the hoisted one too, and by rerender:
  // a stat or filter change swaps the data under a chart that stays mounted.
  it('reports the same gates to a hoisting caller that hide the inline caption', () => {
    const spy = vi.fn()
    const { rerender } = render(
      <InsightsContent {...base} chartData={LIVE} comparison={comparison([40, 50, 60])} onComparisonCaption={spy} />,
    )
    expect(spy).toHaveBeenLastCalledWith('line')

    rerender(
      <InsightsContent {...base} chartData={ZERO} comparison={comparison([0, 0, 0])} onComparisonCaption={spy} />,
    )
    expect(spy).toHaveBeenLastCalledWith(undefined)

    rerender(
      <InsightsContent
        {...base}
        chartData={LIVE}
        viewMode="bar-grouped"
        comparison={comparison([40, 50, 60])}
        onComparisonCaption={spy}
      />,
    )
    expect(spy).toHaveBeenLastCalledWith(undefined)

    // No rows means no chart, so the footer must not name a line over the empty state.
    rerender(
      <InsightsContent {...base} chartData={[]} comparison={comparison([40, 50, 60])} onComparisonCaption={spy} />,
    )
    expect(spy).toHaveBeenLastCalledWith(undefined)

    // An early return that has nothing to do with the data: the caption goes with the chart it names.
    rerender(
      <InsightsContent
        {...base}
        chartData={LIVE}
        comparison={comparison([40, 50, 60])}
        error="Query failed"
        onComparisonCaption={spy}
      />,
    )
    expect(spy).toHaveBeenLastCalledWith(undefined)
  })

  // Bars and the table never receive the comparison, so they must neither advertise one nor let it
  // stand in for live data: a zero window on those views is still an empty window.
  it('ignores the comparison entirely on a view that cannot draw it', () => {
    const named = render(
      <InsightsContent {...base} chartData={LIVE} viewMode="bar-grouped" comparison={comparison([40, 50, 60])} />,
    )
    expect(shows(named.container, CAPTION)).toBe(false)

    const empty = render(
      <InsightsContent {...base} chartData={ZERO} viewMode="bar-grouped" comparison={comparison([40, 50, 60])} />,
    )
    expect(shows(empty.container, EMPTY)).toBe(true)
  })
})

describe('InsightsContent analysis', () => {
  const analysis = { rolling: 24, runningTotal: false, percentStack: false, trendLine: false, goals: [] }

  it('names what each point holds, before the dashed line', () => {
    const alone = render(<InsightsContent {...base} chartData={LIVE} analysis={analysis} />)
    expect(alone.container.querySelector('p.text-faint')?.textContent).toBe('24-hour average')

    const compared = render(
      <InsightsContent {...base} chartData={LIVE} analysis={analysis} comparison={comparison([40, 50, 60])} />,
    )
    expect(compared.container.querySelector('p.text-faint')?.textContent).toBe(`24-hour average · ${CAPTION}`)
  })

  it('names it inline even for a caller that hoists the dashed line', () => {
    const onComparisonCaption = vi.fn()
    const { container } = render(
      <InsightsContent
        {...base}
        chartData={LIVE}
        analysis={analysis}
        comparison={comparison([40, 50, 60])}
        onComparisonCaption={onComparisonCaption}
      />,
    )
    expect(container.querySelector('p.text-faint')?.textContent).toBe('24-hour average')
    expect(onComparisonCaption).toHaveBeenLastCalledWith('line')
  })

  it("adds up the buckets' own values in the legend and the pie, which has no average to name", () => {
    const averages = LIVE.map(point => ({ ...point, values: [100] }))
    const line = render(
      <InsightsContent {...base} hideLegend={false} chartData={averages} points={LIVE} analysis={analysis} />,
    )
    expect(line.container.querySelector('p.tabular-nums')?.textContent).toBe('6')

    const pie = render(
      <InsightsContent
        {...base}
        viewMode="pie"
        hideLegend={false}
        chartData={averages}
        points={LIVE}
        analysis={analysis}
      />,
    )
    expect(pie.container.textContent).toBe('page_view100.0%6total6page_view')
  })
})

describe('InsightsContent trends', () => {
  const trend: Trend = { from: at(0), to: at(2), start: 1, end: 3, clear: true, growth: 0.05 }
  const draw = (count: number, viewMode: ViewMode = 'line') => {
    const each = <T,>(value: T) => Array.from({ length: count }, () => value)
    const rows = LIVE.map(point => ({ ...point, values: each(point.values[0]) }))
    const { container } = render(
      <InsightsContent
        {...base}
        hideLegend={false}
        viewMode={viewMode}
        granularity={Granularity.DAY}
        breakdowns={count > 1 ? ['$os'] : []}
        chartData={rows}
        points={rows}
        seriesNames={each('page_view')}
        seriesColors={each(COLORS[0])}
        seriesAggregations={each(AggregationType.TOTAL)}
        trends={each(trend)}
      />,
    )
    return {
      lines: container.querySelectorAll('.trend-lines line:not(.trend-halo)').length,
      figures: container.textContent?.match(/\+5% a week/g)?.length,
    }
  }

  it.each(['line', 'area', 'bar-grouped'] as const)(
    'draws up to five in a %s view, and only the figures of more',
    view => {
      expect(draw(1, view)).toEqual({ lines: 1, figures: 1 })
      expect(draw(5, view)).toEqual({ lines: 5, figures: 5 })
      expect(draw(6, view)).toEqual({ lines: 0, figures: 6 })
    },
  )
})

// A user-flow response can be non-empty and still have nothing drawable, because buildSankeyData
// drops links whose endpoints don't resolve, whose count isn't positive, or that don't advance
// exactly one step. What the reader is told about that is the whole point of these.
describe('InsightsContent user flow', () => {
  const flow = (nodes: unknown[], links: unknown[]) =>
    buildSankeyData(create(UserFlowResultSchema, { nodes, links } as never) as UserFlowResult)

  const WHOLE = flow(
    [
      { id: 'a0', depth: 0, label: 'home' },
      { id: 'b1', depth: 1, label: 'search' },
    ],
    [{ source: 'a0', target: 'b1', value: 40n }],
  )

  // Every link here skips a step, so all of them drop: the shape a backend that switched to
  // 1-based depths would produce.
  const ALL_DROPPED = flow(
    [
      { id: 'a0', depth: 1, label: 'home' },
      { id: 'b1', depth: 3, label: 'search' },
    ],
    [{ source: 'a0', target: 'b1', value: 9999n }],
  )

  // A user-flow query sends no events, so there is no trend series behind it.
  const userFlow = { ...base, chartData: [], isTrends: false, isUserFlow: true, resultCase: 'userFlow' }

  it('draws the flow when there is something to draw', () => {
    const { container } = render(<InsightsContent {...userFlow} userFlow={WHOLE} />)

    expect(container.querySelector('svg')).toBeTruthy()
    expect(shows(container, 'No transitions recorded in this period')).toBe(false)
  })

  it('says nothing happened only when nothing did', () => {
    const { container } = render(<InsightsContent {...userFlow} userFlow={flow([], [])} />)

    expect(shows(container, 'No transitions recorded in this period')).toBe(true)
  })

  // It counts visits with one step too, so none at all means that there was no event.
  it('says that there were no events where the server counted no visit', () => {
    const none = buildSankeyData(create(UserFlowResultSchema, { total: 0n }))
    const { container } = render(<InsightsContent {...userFlow} userFlow={none} />)

    expect(shows(container, 'No events recorded in this period')).toBe(true)
  })

  it('draws visits that all had one step alone', () => {
    const home = { id: 'a0', depth: 0, label: 'home', value: 7n, ended: 7n }
    const flow = buildSankeyData(create(UserFlowResultSchema, { nodes: [home], total: 7n }))
    const { container } = render(<InsightsContent {...userFlow} userFlow={flow} />)

    expect(shows(container, 'The first steps of 7 visits.')).toBe(true)
    expect(shows(container, 'No transitions recorded')).toBe(false)
  })

  // Matching events with no transitions between them are still events: "no events match" would be false.
  it('keeps its own wording under dashboard filters', () => {
    const { container } = render(<InsightsContent {...userFlow} userFlow={flow([], [])} emptyQualifier="dashboard" />)
    expect(shows(container, 'No transitions recorded in this period under the dashboard filters')).toBe(true)
  })

  // The damaging case. "No transitions recorded in this period" over a response carrying 9,999
  // sessions tells a growth manager their traffic is single-event bounces. It is the one sentence
  // this feature must never emit about data it merely failed to read.
  it('does not claim an empty period when the transitions were dropped', () => {
    const { container } = render(<InsightsContent {...userFlow} userFlow={ALL_DROPPED} />)

    expect(shows(container, 'No transitions recorded in this period')).toBe(false)
    expect(shows(container, 'could not be drawn')).toBe(true)
  })

  it('captions a partly-drawn flow so its totals are not read as exact', () => {
    const partial = flow(
      [
        { id: 'a0', depth: 0, label: 'home' },
        { id: 'b1', depth: 1, label: 'search' },
        { id: 'c9', depth: 9, label: 'ghost' },
      ],
      [
        { source: 'a0', target: 'b1', value: 40n },
        { source: 'a0', target: 'c9', value: 7n },
      ],
    )
    const { container } = render(<InsightsContent {...userFlow} userFlow={partial} />)

    expect(container.querySelector('svg')).toBeTruthy()
    expect(shows(container, 'flow totals may be incomplete')).toBe(true)
  })

  // A tile that cannot run has to say why: it renders on a dashboard with no query above it.
  it('says why the flow is not running instead of hinting at a query bar', () => {
    const { container } = render(
      <InsightsContent {...userFlow} userFlowIncompleteReason="Select a property to group the flow by" />,
    )

    expect(shows(container, 'Select a property to group the flow by')).toBe(true)
    expect(shows(container, 'Adjust the query above')).toBe(false)
  })

  it('does not hint at a query bar while a tile is still loading', () => {
    const { container } = render(<InsightsContent {...userFlow} compact />)

    expect(shows(container, 'Adjust the query above')).toBe(false)
  })
})

describe('InsightsContent pie view', () => {
  it('renders the selected trend series as a pie chart', () => {
    render(<InsightsContent {...base} chartData={LIVE} viewMode="pie" />)

    expect(screen.getByRole('group', { name: 'Pie chart' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'page_view: 6 (100.0%)' })).toBeTruthy()
  })

  it('places the shared series legend below the pie', () => {
    const { container } = render(<InsightsContent {...base} chartData={LIVE} viewMode="pie" hideLegend={false} />)

    const pie = screen.getByRole('group', { name: 'Pie chart' })
    const legendLabel = [...container.querySelectorAll('span')].find(element => element.textContent === 'page_view')

    expect(legendLabel).toBeTruthy()
    expect(pie.compareDocumentPosition(legendLabel as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('does not impose the Cartesian minimum height on a compact pie', () => {
    render(<InsightsContent {...base} chartData={LIVE} viewMode="pie" compact />)

    const pieWrapper = screen.getByRole('group', { name: 'Pie chart' }).parentElement
    expect(pieWrapper).not.toBeNull()
    expect(pieWrapper?.getAttribute('class')).not.toContain('min-h-[120px]')
  })

  it('does not show a partial legend when a negative value makes the pie unsupported', () => {
    const points = [{ date: at(0), values: [5, -1] }]
    render(
      <InsightsContent
        {...base}
        chartData={points}
        points={points}
        viewMode="pie"
        hideLegend={false}
        seriesNames={['positive', 'negative']}
        seriesColors={[COLORS[0]!, COLORS[0]!]}
        seriesAggregations={[AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )

    expect(screen.getByText('Pie charts require non-negative values')).toBeTruthy()
    expect(screen.queryByText('positive')).toBeNull()
  })
})

describe('InsightsContent treemap view', () => {
  it.each([
    ['a negative total', [5, -1], [0, 0], 'Treemaps require non-negative values'],
    ['nothing at all', [0, 0], [0, 0], 'No events recorded in this period'],
    ['days that come to 0', [3, 0], [-3, 0], 'No positive values to draw in this period'],
  ])('says why it draws nothing of %s, without a legend', (_, first, second, reason) => {
    const points = [first, second].map((values, day) => ({ date: at(day), values }))
    const { container } = render(
      <InsightsContent
        {...base}
        chartData={points}
        points={points}
        viewMode="treemap"
        hideLegend={false}
        seriesNames={['first', 'second']}
        seriesColors={[COLORS[0]!, COLORS[0]!]}
        seriesAggregations={[AggregationType.TOTAL, AggregationType.TOTAL]}
      />,
    )
    expect(container.textContent).toBe(reason)
  })
})

describe('InsightsContent of sessions', () => {
  const rate = create(InsightQuerySpecSchema, { session: { metric: SessionMetric.BOUNCE_RATE } })
  const days = [40, Number.NaN, 10].map((value, i) => ({ date: at(i), values: [value] }))
  const pie = (total?: number) =>
    render(
      <InsightsContent
        {...base}
        chartData={days}
        points={days}
        resultSpec={rate}
        breakdowns={['$os']}
        seriesNames={['iOS']}
        seriesAggregations={[AggregationType.AVG]}
        seriesTotals={[total]}
        viewMode="pie"
        hideLegend={false}
      />,
    )

  it("gives a slice of a pie the server's number for the whole range", () => {
    pie(13)
    expect(screen.getAllByText('13').length).toBeGreaterThan(0)
    expect(screen.queryByText('avg')).toBeNull()
  })

  it('says where a slice is only the average of its days', () => {
    pie()
    expect(screen.getByText('avg').previousElementSibling?.textContent).toBe('25')
  })
})

describe('InsightsContent of a funnel over time', () => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.FUNNEL,
    includePoints: true,
    events: KINDS.map(kind => ({ event: { kind } })),
  })
  const { DAY } = Granularity
  const answer = (buckets: string, first = '2026-12-08', limit?: number) =>
    pointsAnswer({ '': buckets }, daysFrom(first, buckets.split(' ').length), { limit })
  const ratesOf = (result: ReturnType<typeof answer>, kinds = KINDS) =>
    overTimeOf(result, {
      kinds,
      nameOf: kind => kind,
      granularity: DAY,
      timeZone: 'UTC',
      range: undefined,
      counted: undefined,
    })
  // As the page and a tile hand an answer on.
  const drawn = (result = answer(repeat(14, '1000/300'))) => ({
    ...base,
    resultCase: 'funnel',
    isTrends: false,
    granularity: DAY,
    chartData: [],
    points: [],
    resultSpec: spec,
    funnelResult: result,
    funnelSeriesData: toFunnelSeriesData(result, KINDS, kind => kind),
    overTime: ratesOf(result),
    timeZone: 'UTC',
  })
  const NAME = 'app_open → purchase within 7 days'
  const FEW = 'Too little data in the previous period for a line'
  const BAND = 'Shaded band is where the rate likely is, with so few people'
  const earlier = () => ratesOf(answer(repeat(14, '1000/230'), '2026-11-24'))

  // The view is the last one of a trend, or a tile's own, and says nothing of a funnel.
  it.each(['area', 'bar-grouped', 'table'] as const)('draws the rates, whatever the view (%s)', viewMode => {
    const props = drawn()
    const { container } = render(<InsightsContent {...props} viewMode={viewMode} />)
    expect(screen.getByText(NAME)).toBeTruthy()
    expect(container.querySelector(`path[stroke="${props.overTime?.lines[0].color.line}"]`)).not.toBeNull()
  })

  it('says so where the server doesn’t know them yet', () => {
    render(<InsightsContent {...drawn()} overTime={undefined} />)
    expect(screen.getByText("This server doesn't support this kind of chart yet")).toBeTruthy()
  })

  it('says that nobody started', () => {
    render(<InsightsContent {...drawn(answer('0/0 0/0'))} />)
    expect(screen.getByText(EMPTY)).toBeTruthy()
  })

  it('says that nobody got to the step that splits it', () => {
    const kinds = ['app_open', 'cart', 'purchase']
    const result = pointsAnswer({}, daysFrom('2026-12-08', 14), { kinds, splitStep: 2, never: 600 })
    const props = { ...drawn(result), overTime: ratesOf(result, kinds) }
    render(<InsightsContent {...props} funnelSeriesData={toFunnelSeriesData(result, kinds, kind => kind)} />)
    expect(screen.getByText(sentence('Nobody got to cart, so there are no parts to compare.'))).toBeTruthy()
  })

  it('names the band and the dashed line under it', () => {
    const few = answer(repeat(14, '60/18'))
    const { container, rerender } = render(<InsightsContent {...drawn(few)} />)
    expect(shows(container, BAND)).toBe(true)
    // On a board only the hover says it.
    rerender(<InsightsContent {...drawn(few)} compact />)
    expect(shows(container, BAND)).toBe(false)

    rerender(<InsightsContent {...drawn()} comparisonLabel="vs prior 14 days" overTimeBefore={earlier()} />)
    expect(shows(container, CAPTION)).toBe(true)
    expect(shows(container, 'up from')).toBe(true)
  })

  it('says why no dashed line is there, inline or to a hoisting caller', () => {
    const few = ratesOf(answer(repeat(14, '9/2'), '2026-11-24'))
    const props = { ...drawn(), comparisonLabel: 'vs prior 14 days', overTimeBefore: few }
    const { container, rerender } = render(<InsightsContent {...props} />)
    expect(shows(container, FEW)).toBe(true)

    const onComparisonCaption = vi.fn()
    rerender(<InsightsContent {...props} onComparisonCaption={onComparisonCaption} />)
    expect(shows(container, FEW)).toBe(false)
    expect(onComparisonCaption).toHaveBeenLastCalledWith('few')
  })

  it('offers to load an earlier period again that failed', () => {
    const retry = vi.fn()
    const label = 'vs prior 14 days'
    render(<InsightsContent {...drawn()} comparisonLabel={label} comparisonFailed={{ label, retry }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it('leaves it to the chart to say what can still rise, unlike the other views', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00Z') })
    try {
      const result = answer(`${repeat(28, '1000/300')} ${repeat(2, '1000/100+')}`, '2026-12-01', 24)
      result.finalTime = timestampFromDate(new Date('2026-12-31T12:00:00Z'))
      const props = drawn(result)
      const { container, rerender } = render(<InsightsContent {...props} />)
      expect(shows(container, 'Still counting until')).toBe(false)
      rerender(<InsightsContent {...props} resultSpec={{ ...spec, includePoints: false }} />)
      expect(shows(container, 'Still counting until')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says that the end counts where it has no room for that, but not on every tile of a board', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00Z') })
    try {
      const props = drawn(answer(`${repeat(28, '1000/300')} ${repeat(2, '1000/100+')}`, '2026-12-01', 24))
      const { container, rerender } = render(<InsightsContent {...props} />)
      expect(shows(container, 'Dotted end is still counting')).toBe(true)
      rerender(<InsightsContent {...props} compact />)
      expect(shows(container, 'Dotted end is still counting')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('InsightsContent legend placement', () => {
  it('renders an explicit top legend before the chart', () => {
    const { container } = render(<InsightsContent {...base} chartData={LIVE} hideLegend={false} legendPosition="top" />)

    expect(shows(container.firstElementChild?.firstElementChild as HTMLElement, 'page_view')).toBe(true)
  })

  it('keeps the shared legend to the right in a deterministic two-track layout', () => {
    const { container } = render(
      <InsightsContent {...base} chartData={LIVE} hideLegend={false} legendPosition="right" />,
    )

    const layout = container.querySelector('[data-legend-position="right"]')
    expect(layout).toBeTruthy()
    expect(layout?.children).toHaveLength(2)
    expect(layout?.className).toContain('grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')
    expect(shows(layout as HTMLElement, 'page_view')).toBe(true)
  })
})

describe('InsightsContent empty trends', () => {
  it('shows a returned result with no series as empty, not as the pre-query placeholder', () => {
    const { container } = render(<InsightsContent {...base} resultSeriesCount={0} chartData={[]} />)
    expect(shows(container, EMPTY)).toBe(true)
    expect(shows(container, 'No data yet')).toBe(false)
  })

  it('keeps the placeholder until a result arrives', () => {
    const { container } = render(
      <InsightsContent {...base} resultCase={undefined} resultSeriesCount={0} chartData={[]} />,
    )
    expect(shows(container, 'No data yet')).toBe(true)
  })

  it.each([
    ['no series', { resultSeriesCount: 0, chartData: [] }],
    ['all zeros', { chartData: ZERO }],
  ])('adds the condition the caller queried under (%s)', (_, result) => {
    const { container } = render(<InsightsContent {...base} {...result} emptyQualifier="dashboard" />)
    expect(shows(container, `${EMPTY} under the dashboard filters`)).toBe(true)
  })
})

describe('InsightsContent tile placeholder', () => {
  const pending = { ...base, resultCase: undefined, resultSeriesCount: 0, chartData: [] }

  it('says it is loading on a tile, and keeps the Insights hint on the page', () => {
    expect(shows(render(<InsightsContent {...pending} compact />).container, 'Loading chart')).toBe(true)
    expect(shows(render(<InsightsContent {...pending} />).container, 'Pick an event above to start')).toBe(true)
  })

  it('asks for an event on a tile that has none, since it never sends a request', () => {
    const { container } = render(<InsightsContent {...pending} compact awaitingEvent />)
    expect(shows(container, 'Pick an event to start')).toBe(true)
    expect(shows(container, 'Loading chart')).toBe(false)
  })

  it('shows a retention result with no cohorts as empty, not as loading', () => {
    const { container } = render(
      <InsightsContent
        {...base}
        compact
        isTrends={false}
        isRetention
        resultCase="retention"
        retentionSeriesList={[create(RetentionSeriesSchema)]}
        chartData={[]}
      />,
    )
    expect(shows(container, EMPTY)).toBe(true)
    expect(shows(container, 'Loading chart')).toBe(false)
  })
})

describe('InsightsContent completed but empty', () => {
  it.each([
    ['funnel', { isTrends: false, resultCase: 'funnel' }],
    ['retention', { isTrends: false, isRetention: true, resultCase: 'retention' }],
  ])('gives a %s with no series the empty state, without a retry', (_, kind) => {
    const { container } = render(<InsightsContent {...base} {...kind} resultSeriesCount={0} chartData={[]} />)
    expect(shows(container, EMPTY)).toBe(true)
    expect(container.querySelector('button')).toBeNull()
  })

  // Only visitors who accepted tracking can be named, so the others may be all there were.
  it.each([
    ['a ranking of people on the page', { topKDimension: TopKQuery_Dimension.USER }, true],
    ['one in a tile', { topKDimension: TopKQuery_Dimension.USER, compact: true }, false],
    ['a ranking of events', { topKDimension: TopKQuery_Dimension.EVENT_KIND }, false],
  ])('explains an empty list for %s: %s', (_, props, explained) => {
    const ranking = {
      ...base,
      isTrends: false,
      isTopK: true,
      resultCase: 'topK',
      topKRows: [],
      chartData: [],
      ...props,
    }
    const { container, rerender } = render(<InsightsContent {...ranking} />)
    expect(shows(container, 'No people recorded in this period')).toBe(explained)
    expect(shows(container, "Visitors who haven't accepted tracking don't get a profile.")).toBe(explained)
    expect(shows(container, EMPTY)).toBe(!explained)

    // Another answer is on its way, and may hold some.
    rerender(<InsightsContent {...ranking} stale />)
    expect(container.textContent).toBe('Loading')
  })

  it('says that no hour is over about the range that was asked, and not about the next one', () => {
    const hours = {
      ...base,
      isTrends: false,
      isWeekdayHour: true,
      resultCase: 'weekdayHour',
      chartData: [],
      weekdayHour: create(
        WeekdayHourResultSchema,
        weekOf(() => undefined),
      ),
      resultSpec: create(InsightQuerySpecSchema, { insightType: InsightType.WEEKDAY_HOUR }),
    }
    const { container, rerender } = render(<InsightsContent {...hours} />)
    expect(container.textContent).toBe('No full hour in this time range yet')
    rerender(<InsightsContent {...hours} stale />)
    expect(container.textContent).toBe('Loading')
  })

  it('says the map has no data in this period, and under what condition when the caller has one', () => {
    const map = { ...base, isTrends: false, isMap: true, resultCase: 'topK', chartData: [] }
    expect(shows(render(<InsightsContent {...map} />).container, 'No location data in this period')).toBe(true)
    const { container } = render(<InsightsContent {...map} emptyQualifier="dashboard" />)
    expect(shows(container, 'No location data in this period under the dashboard filters')).toBe(true)
  })
})

// What paper leaves out of the table is all in the CSV, which only the page has a button for.
describe('InsightsContent line for a retention that is cut on paper', () => {
  const ON_PAGE = 'Not every column fits on the paper. Download the CSV to see them all.'
  const IN_TILE = 'Not every column fits on the paper.'
  const cohort = create(RetentionCohortSchema, {
    cohort: '2026-11-11T00:00:00Z',
    cohortSize: 10,
    points: [{ value: 1 }],
  })

  it.each([
    ['names the CSV on the page', false, [], ON_PAGE],
    ['names it for a split too', false, ['$browser'], ON_PAGE],
    ['names none in a tile', true, [], IN_TILE],
    ['names none for a split in a tile', true, ['$browser'], IN_TILE],
  ])('%s', (_, compact, breakdowns, line) => {
    render(
      <InsightsContent
        {...base}
        isTrends={false}
        isRetention
        resultCase="retention"
        compact={compact}
        breakdowns={breakdowns}
        retentionLabels={['Chrome']}
        retentionSeriesList={[create(RetentionSeriesSchema, { cohorts: [cohort] })]}
        retentionCohorts={[cohort]}
        chartData={[]}
      />,
    )
    expect(screen.getByText(/^Not every column fits/).textContent).toBe(line)
  })
})

describe('InsightsContent likely range of who came back', () => {
  const start = '2026-11-11T00:00:00Z'
  const points = [{ time: timestampFromDate(new Date(start)), value: 100 }]
  const cohort = create(RetentionCohortSchema, { cohort: start, cohortSize: 4, points })

  // The column's date would say its year in any other.
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T12:00:00Z') }))
  afterEach(() => void vi.useRealTimers())

  it.each([
    ['one table', []],
    ['a table for each value of a split', ['$browser']],
  ])('is at the start too in %s, but not where that is a return itself', (_, breakdowns) => {
    const titleOf = (...kinds: string[]) => {
      const events = kinds.map(kind => ({ event: { kind } }))
      const { container, unmount } = render(
        <InsightsContent
          {...base}
          isTrends={false}
          isRetention
          resultCase="retention"
          resultSpec={create(InsightQuerySpecSchema, { insightType: InsightType.RETENTION, events })}
          granularity={Granularity.DAY}
          timeZone="UTC"
          breakdowns={breakdowns}
          retentionLabels={['Chrome']}
          retentionSeriesList={[create(RetentionSeriesSchema, { cohorts: [cohort] })]}
          retentionCohorts={[cohort]}
          chartData={[]}
        />,
      )
      const title = container.querySelector('tbody [title]')?.getAttribute('title')
      unmount()
      return title
    }
    expect(titleOf('signup', 'visit')).toBe('Nov 11, 2026 · Nov 11 · 100.0% · likely 51.0–100.0%')
    expect(titleOf('visit')).toBe('Nov 11, 2026 · Nov 11 · 100.0%')
  })
})

// The Insights page passes no zone, so the content reads it off the active project.
describe('InsightsContent reporting zone', () => {
  it("labels the days in the active project's zone", () => {
    const store = createStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'ist', reportingTimezone: 'Asia/Kolkata' }))
    // Nov 11 and Nov 12 at IST midnight, 18:30 UTC the day before.
    const istDays = [4, 8].map((value, i) => ({ date: new Date(Date.UTC(2026, 10, 10 + i, 18, 30)), values: [value] }))
    // Not the project's zone, so reading the viewer's own zone can't pass for the project's.
    inZone('America/Los_Angeles', () => {
      const { container } = render(
        <Provider store={store}>
          <InsightsContent {...base} granularity={Granularity.DAY} chartData={istDays} />
        </Provider>,
      )
      expect(container.textContent).toContain('Nov 12')
    })
  })

  it('draws a table for each value of a retention split, under its name and on the days of them all', () => {
    const day = (d: number) => new Date(Date.UTC(2026, 10, d))
    const cohort = (d: number, ...back: [number, number][]) => ({
      cohort: day(d).toISOString(),
      cohortSize: 10,
      points: back.map(([on, value]) => ({ time: timestampFromDate(day(on)), value })),
    })
    const series = [[cohort(13, [13, 100])], [cohort(11, [11, 100], [13, 40])]]
    const { container } = render(
      <InsightsContent
        {...base}
        isTrends={false}
        isRetention
        resultCase="retention"
        granularity={Granularity.DAY}
        timeZone="UTC"
        breakdowns={['$browser']}
        retentionLabels={['Chrome', 'Safari']}
        retentionSeriesList={series.map(cohorts => create(RetentionSeriesSchema, { cohorts }))}
        coveredRange={{ from: day(11), to: day(15) }}
        chartData={[]}
      />,
    )
    const read = [...container.querySelectorAll('[translate=no], tbody [title]')].map(element => element.textContent)
    expect(read).toEqual(['Chrome', '100%', '0%', 'Safari', '100%', '0%', '40%', '0%'])
  })

  // A cohort is the instant its first day starts, so read in a western viewer's zone it names the day before.
  it("names a retention cohort by its day in the active project's zone", () => {
    const store = createStore()
    store.set(activeProjectAtom, create(ProjectSchema, { id: 'ist', reportingTimezone: 'Asia/Kolkata' }))
    const cohort = create(RetentionCohortSchema, {
      cohort: '2026-11-11T00:00:00+05:30',
      cohortSize: 10,
      points: [{ value: 1 }],
    })
    inZone('America/Los_Angeles', () => {
      const { container } = render(
        <Provider store={store}>
          <InsightsContent
            {...base}
            isTrends={false}
            isRetention
            resultCase="retention"
            retentionSeriesList={[create(RetentionSeriesSchema, { cohorts: [cohort] })]}
            retentionCohorts={[cohort]}
            chartData={[]}
          />
        </Provider>,
      )
      expect(container.textContent).toContain('Nov 11, 2026')
    })
  })
})
