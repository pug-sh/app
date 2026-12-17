import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolvedThemeAtom, themeModeAtom } from '@/data/theme.atoms'
import { categoryColor } from '@/lib/note-categories'
import { size } from '@/test/annotations-rpc'
import {
  COLORS,
  findChips,
  hover,
  lineChart,
  marker,
  may,
  NAMES,
  personNote,
  plotBox,
  plotOf,
  RISING,
  rangeNote,
  renderChart,
} from '@/test/note-charts'
import { AreaChart } from './area-chart'
import { BarChart } from './bar-chart'
import type { ChartPoint } from './types'

vi.mock('@/api/rpc', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/rpc')>()
  const { atom } = await import('jotai')
  const { rpc } = await import('@/test/annotations-rpc')
  return { ...actual, annotationsRPCAtom: atom(rpc) }
})

// happy-dom reports a chart's size as 0x0, at which it draws nothing.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { size } = await import('@/test/annotations-rpc')
  return { ParentSize: ({ children }: { children: (s: typeof size) => ReactNode }) => children(size) }
})

beforeEach(() => {
  vi.resetAllMocks()
  Object.assign(size, { width: 800, height: 400 })
})

afterEach(() => {
  vi.useRealTimers()
})

const series = (data: ChartPoint[]) => ({
  data,
  seriesNames: NAMES.slice(0, data[0].values.length),
  seriesColors: COLORS,
  granularity: Granularity.DAY,
  timeZone: 'UTC',
})

const bands = (container: HTMLElement) => [...container.querySelectorAll<SVGGElement>('[data-note-band]')]
const bandsOf = (container: HTMLElement) => bands(container).map(band => band.dataset.noteBand)
// Where a band starts and ends, as parts of the plot's width.
const extent = (container: HTMLElement) => {
  const [fill] = bands(container).map(band => band.querySelector('rect'))
  const { width } = plotBox(container)
  const [x, w] = ['x', 'width'].map(name => Number(fill?.getAttribute(name)) / width)
  return [x, x + w]
}
const isDim = (band: Element) => Number(band.getAttribute('opacity') ?? 1) < 1

describe('a band', () => {
  it('runs behind the series, for as long as its range', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      rangeNote('Sale', '2026-05-01T12:00:00Z', '2026-05-02T18:00:00Z'),
    ])
    await findChips()

    const [from, to] = extent(container)
    expect(from).toBeCloseTo(0.25)
    expect(to).toBeCloseTo(0.875)
    const [band] = bands(container)
    expect(band.querySelector('rect')?.getAttribute('height')).toBe(
      plotOf(container).querySelector('rect')?.getAttribute('height'),
    )
    const line = container.querySelector('path[stroke="#4c8dff"]') as Element
    expect(band.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // The end of a person's range is when it is over, so one to midnight leaves the next day's bar alone.
  it.each([
    ['from the bar it starts in to the one it ends in', '2026-05-02T09:00:00Z', '2026-05-03T09:00:00Z', [1 / 3, 1]],
    ['but not the bar it ends before', '2026-05-01T00:00:00Z', '2026-05-03T00:00:00Z', [0, 2 / 3]],
  ])('covers whole bars on a bar chart, %s', async (_name, start, end, [from, to]) => {
    const { container } = await renderChart(
      OrgRole.VIEWER,
      [rangeNote('Sale', start, end)],
      <BarChart {...series(RISING)} />,
    )
    await findChips()

    const [left, right] = extent(container)
    expect(left).toBeCloseTo(from)
    expect(right).toBeCloseTo(to)
  })

  it("is in its category's color, stronger in dark", async () => {
    const { container, store } = await renderChart(
      OrgRole.VIEWER,
      [rangeNote('Sale', '2026-05-01T12:00:00Z', '2026-05-03T00:00:00Z', { category: Category.CAMPAIGN })],
      <AreaChart {...series(RISING)} />,
    )
    await findChips()
    const fill = () => {
      const rect = bands(container)[0].querySelector('rect')
      return [rect?.getAttribute('fill'), rect?.getAttribute('fill-opacity')]
    }

    act(() => store.set(themeModeAtom, 'light'))
    expect(store.get(resolvedThemeAtom)).toBe('light')
    expect(fill()).toEqual([categoryColor(Category.CAMPAIGN), '0.08'])

    act(() => store.set(themeModeAtom, 'dark'))
    expect(fill()).toEqual([categoryColor(Category.CAMPAIGN), '0.12'])
  })

  // An edge drawn where the window cuts a range would say that it starts or ends there.
  it.each([
    ['both ends', '2026-05-01T06:00:00Z', '2026-05-02T18:00:00Z', 2],
    ['its end alone, when it started before the window', '2026-04-20T00:00:00Z', '2026-05-02T18:00:00Z', 1],
    ['its start alone, when it goes on after it', '2026-05-02T06:00:00Z', '2026-05-20T00:00:00Z', 1],
  ])('has an edge at %s', async (_name, start, end, edges) => {
    const { container } = await renderChart(OrgRole.VIEWER, [rangeNote('Sale', start, end)])
    await findChips()

    expect(bands(container)[0].querySelectorAll('line')).toHaveLength(edges)
  })

  it('runs to now while its note is ongoing, and fades out there in place of an edge', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-02T12:00:00Z'))
    const { container } = await renderChart(OrgRole.VIEWER, [
      personNote('Sale', '2026-05-01T06:00:00Z', { ongoing: true }),
    ])
    await findChips()

    const [from, to] = extent(container)
    expect(from).toBeCloseTo(0.125)
    expect(to).toBeCloseTo(0.75)
    const [band] = bands(container)
    expect(band.querySelectorAll('line')).toHaveLength(1)
    const stops = [...band.querySelectorAll('stop')]
    const fade = stops[0].parentElement
    expect(band.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${fade?.id})`)
    expect(Number(fade?.getAttribute('x2')) / plotBox(container).width).toBeCloseTo(0.75)
    expect(stops.map(stop => stop.getAttribute('stop-opacity') ?? '1')).toEqual(['1', '0'])
  })

  // On a line chart the last day starts at the plot's right edge, so this one has an hour's width.
  it('starts to fade no earlier than it starts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-03T23:30:00Z'))
    const { container } = await renderChart(OrgRole.VIEWER, [
      personNote('Sale', '2026-05-02T23:00:00Z', { ongoing: true }),
    ])
    await findChips()

    const [band] = bands(container)
    expect(band.querySelector('linearGradient')?.getAttribute('x1')).toBe(band.querySelector('rect')?.getAttribute('x'))
  })

  it('is not drawn for a point, for a range shorter than a bucket, or without a provider', async () => {
    const notes = [
      personNote('Launch', '2026-05-02T09:00:00Z'),
      rangeNote('Outage', '2026-05-01T09:00:00Z', '2026-05-01T12:00:00Z'),
    ]
    const { container, unmount } = await renderChart(OrgRole.VIEWER, notes)
    await marker(/^Launch/)
    expect(bandsOf(container)).toEqual([])
    unmount()

    const bare = await renderChart(OrgRole.VIEWER, undefined)
    expect(bandsOf(bare.container)).toEqual([])
  })

  // On a line chart the last day starts at the plot's right edge.
  it('is not drawn where the plot has no room for it', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      rangeNote('Sale', '2026-05-03T00:00:00Z', '2026-05-20T00:00:00Z'),
    ])
    await findChips()

    expect(bandsOf(container)).toEqual([])
  })
})

describe('ranges that overlap', () => {
  const SALE = rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T12:00:00Z')
  const TRIAL = rangeNote('Trial', '2026-05-02T00:00:00Z', '2026-05-03T12:00:00Z')

  it('have no band until one of them is pointed at', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL])
    const trial = await marker(/^Trial/)
    expect(bandsOf(container)).toEqual([])

    // Where they overlap, on the plot, neither is the one pointed at.
    hover(container, 2)
    await screen.findByText('Sat, May 2')
    expect(bandsOf(container)).toEqual([])

    fireEvent.mouseEnter(trial)
    await waitFor(() => expect(bandsOf(container)).toEqual(['id-Trial']))

    fireEvent.mouseLeave(trial, { relatedTarget: plotOf(container) })
    await waitFor(() => expect(bandsOf(container)).toEqual([]))
  })
})

describe('ranges apart from each other', () => {
  const SALE = rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T00:00:00Z')
  const TRIAL = rangeNote('Trial', '2026-05-02T06:00:00Z', '2026-05-03T12:00:00Z')

  it('each have a band, which dims while another is pointed at', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL])
    const chip = await marker(/^Trial/)
    expect(bandsOf(container)).toEqual(['id-Sale', 'id-Trial'])
    expect(bands(container).map(isDim)).toEqual([false, false])

    fireEvent.mouseEnter(chip)
    await waitFor(() => expect(bands(container).map(isDim)).toEqual([true, false]))

    fireEvent.mouseLeave(chip, { relatedTarget: plotOf(container) })
    await waitFor(() => expect(bands(container).map(isDim)).toEqual([false, false]))
  })

  it('are pointed at on the plot too', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL])
    await marker(/^Trial/)

    hover(container, 1)
    await waitFor(() => expect(bands(container).map(isDim)).toEqual([false, true]))

    // One is over as that day starts, and the other has yet to.
    hover(container, 2)
    await waitFor(() => expect(bands(container).map(isDim)).toEqual([false, false]))

    hover(container, 3)
    await waitFor(() => expect(bands(container).map(isDim)).toEqual([true, false]))
  })

  it('are pointed at by a stack one of them is in, whichever note is on top', async () => {
    const launch = personNote('Launch', '2026-05-02T06:10:00Z')
    const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL, launch])

    fireEvent.mouseEnter(await marker(/^2 notes/))

    await waitFor(() => expect(bands(container).map(isDim)).toEqual([true, false]))
  })

  // The chart hovers the point's bucket too, which is in the range.
  it('keep their bands as they are while a point in one is pointed at', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [SALE, TRIAL, personNote('Launch', '2026-05-03T00:00:00Z')])
    const launch = await marker(/^Launch/)

    act(() => launch.focus())
    await screen.findByText('Sun, May 3')

    expect(bands(container).map(isDim)).toEqual([false, false])
  })
})

// A page keeps its last result on screen while the next one loads, so for a moment the notes can be another window's.
it("draws no band on a chart of another window's buckets", async () => {
  const { container } = await renderChart(
    OrgRole.VIEWER,
    [rangeNote('Sale', '2026-04-20T00:00:00Z', '2026-06-20T00:00:00Z')],
    lineChart(RISING),
    may(10, 13),
  )

  expect(bandsOf(container)).toEqual([])
})
