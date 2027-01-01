import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Category } from '@/api/genproto/common/annotations/v1/annotations_pb'
import type { Annotation } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolvedThemeAtom, themeContrastAtom, themeModeAtom } from '@/data/theme.atoms'
import { categoryColor } from '@/lib/note-categories'
import { size } from '@/test/annotations-rpc'
import {
  COLORS,
  daily,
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
import { LineChart } from './line-chart'
import { MARKER_Y } from './rail-layout'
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
const tintOf = (band: Element) => band.querySelector('path[fill-opacity]') as SVGPathElement
const outlineOf = (band: Element) => band.querySelector('path[fill="none"]') as SVGPathElement
// The points one of them goes through, in px from the plot's corner.
const pointsOf = (path: SVGPathElement) =>
  [...(path.getAttribute('d') ?? '').matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => ({
    x: Number(x),
    y: Number(y),
  }))
const endsOf = (values: number[]) => [Math.min(...values), Math.max(...values)]
const plotFoot = (container: HTMLElement) => Number(plotOf(container).querySelector('rect')?.getAttribute('height'))
// Where the first band starts and ends, as parts of the plot's width.
const extent = (container: HTMLElement) =>
  endsOf(pointsOf(tintOf(bands(container)[0])).map(({ x }) => x / plotBox(container).width))
// Where its outline comes down to the foot of the plot, the same way.
const sides = (container: HTMLElement) =>
  pointsOf(outlineOf(bands(container)[0]))
    .filter(({ y }) => y === plotFoot(container))
    .map(({ x }) => x / plotBox(container).width)
// What paints a band's outline: its color at the top, and how strong it is down the sides.
const strokeOf = (band: Element) => {
  const [top, side] = [...band.querySelectorAll('linearGradient')]
    .filter(({ id }) => outlineOf(band).getAttribute('stroke') === `url(#${id})`)
    .flatMap(gradient => [...gradient.querySelectorAll('stop')])
  return { color: top?.getAttribute('stop-color'), side: Number(side?.getAttribute('stop-opacity')) }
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
    const line = container.querySelector('path[stroke="#4c8dff"]') as Element
    expect(band.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('goes from the foot of the plot up to the middle of its marker, tint and outline alike', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      rangeNote('Sale', '2026-05-01T12:00:00Z', '2026-05-02T18:00:00Z'),
    ])
    await findChips()

    const [band] = bands(container)
    for (const path of [tintOf(band), outlineOf(band)]) {
      expect(endsOf(pointsOf(path).map(({ y }) => y))).toEqual([MARKER_Y, plotFoot(container)])
    }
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
    const colors = () => {
      const [band] = bands(container)
      return [tintOf(band).getAttribute('fill'), tintOf(band).getAttribute('fill-opacity'), strokeOf(band).color]
    }

    act(() => store.set(themeModeAtom, 'light'))
    expect(store.get(resolvedThemeAtom)).toBe('light')
    const light = categoryColor(Category.CAMPAIGN)
    expect(colors()).toEqual([light, '0.08', light])

    act(() => store.set(themeModeAtom, 'dark'))
    const dark = categoryColor(Category.CAMPAIGN)
    expect(colors()).toEqual([dark, '0.12', dark])
  })

  // A side drawn where the window cuts a range would say that it starts or ends there.
  it.each([
    ['both ends', '2026-05-01T06:00:00Z', '2026-05-02T18:00:00Z', [0.125, 0.875]],
    ['its end alone, when it started before the window', '2026-04-20T00:00:00Z', '2026-05-02T18:00:00Z', [0.875]],
    ['its start alone, when it goes on after it', '2026-05-02T06:00:00Z', '2026-05-20T00:00:00Z', [0.625]],
  ])('has a side at %s, and its line over all of it', async (_name, start, end, at) => {
    const { container } = await renderChart(OrgRole.VIEWER, [rangeNote('Sale', start, end)])
    await findChips()

    expect(sides(container)).toEqual(at.map(x => expect.closeTo(x)))
    const [band] = bands(container)
    const [tint, outline] = [tintOf(band), outlineOf(band)].map(path => endsOf(pointsOf(path).map(({ x }) => x)))
    expect(outline).toEqual(tint)
  })

  // On a line chart the last day starts at the plot's right edge, so this one is under 3 px wide.
  it('keeps its corners inside a range narrower than they are', async () => {
    const { container } = await renderChart(OrgRole.VIEWER, [
      rangeNote('Sale', '2026-05-02T23:50:00Z', '2026-05-04T00:00:00Z'),
    ])
    await findChips()

    expect(sides(container)).toHaveLength(2)
    const across = pointsOf(outlineOf(bands(container)[0])).map(({ x }) => x)
    expect(across).toEqual(across.toSorted((a, b) => a - b))
  })

  it('has fainter sides, but not while it is pointed at, nor in high contrast', async () => {
    const { container, store } = await renderChart(OrgRole.VIEWER, [
      rangeNote('Sale', '2026-05-01T00:00:00Z', '2026-05-02T18:00:00Z'),
    ])
    await findChips()
    const side = () => strokeOf(bands(container)[0]).side
    expect(side()).toBe(0.5)

    hover(container, 1)
    await waitFor(() => expect(side()).toBe(1))
    hover(container, 3)
    await waitFor(() => expect(side()).toBe(0.5))

    act(() => void store.set(themeContrastAtom, 'high'))
    expect(side()).toBe(1)
  })

  it('runs to now while its note is ongoing, and fades out there in place of a side', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-05-02T12:00:00Z'))
    const { container } = await renderChart(OrgRole.VIEWER, [
      personNote('Sale', '2026-05-01T06:00:00Z', { ongoing: true }),
    ])
    await findChips()

    const [from, to] = extent(container)
    expect(from).toBeCloseTo(0.125)
    expect(to).toBeCloseTo(0.75)
    expect(sides(container)).toEqual([expect.closeTo(0.125)])
    const [band] = bands(container)
    const mask = band.querySelector('mask')
    const faded = band.querySelector(`[mask="url(#${mask?.id})"]`)
    expect([tintOf(band), outlineOf(band)].map(path => faded?.contains(path))).toEqual([true, true])
    const fade = mask?.querySelector('linearGradient')
    expect(mask?.querySelector('rect')?.getAttribute('fill')).toBe(`url(#${fade?.id})`)
    expect(Number(fade?.getAttribute('x2')) / plotBox(container).width).toBeCloseTo(0.75)
    const stops = [...(fade?.querySelectorAll('stop') ?? [])]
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
    const [start] = endsOf(pointsOf(tintOf(band)).map(({ x }) => x))
    expect(Number(band.querySelector('mask linearGradient')?.getAttribute('x1'))).toBe(start)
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

// The last of four days isn't over, and the chart says so at the foot of the plot, from noon on day 3. Each of these
// notes has a line at 18:00 that day, right where the words are.
describe.each([
  ['a line chart', LineChart],
  ['an area chart', AreaChart],
])('the line of a note that comes down on the words "Still counting", on %s', (_, Chart) => {
  const NOW = new Date('2026-05-04T12:00:00Z')
  const LEVEL = daily([5], [5], [5], [5])
  const SALE = rangeNote('Sale', '2026-05-01T12:00:00Z', '2026-05-03T18:00:00Z')
  const unfinished = (data: ChartPoint[]) => (
    <Chart {...series(data)} counted={{ range: { from: data[0].date, to: NOW }, at: NOW }} />
  )
  const draw = async (note: Annotation, data = LEVEL) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const view = await renderChart(OrgRole.VIEWER, [note], unfinished(data), may(1, 5))
    await findChips()
    return view
  }

  // Whether the clips around an element leave it to be seen at a place in the plot. They are made of rectangles, all
  // drawn the same way round, so one inside another is a hole only by the even-odd rule.
  const isShown = (element: Element, x: number, y: number) => {
    for (let at: Element | null = element; at; at = at.parentElement) {
      const [, id] = at.getAttribute('clip-path')?.match(/^url\(#(.+)\)$/) ?? []
      if (!id) continue
      const path = document.getElementById(id)?.querySelector('path')
      const d = path?.getAttribute('d') ?? ''
      const around = (d.match(/M[^M]+/g) ?? []).filter(rectangle => {
        const [left, top, right, foot] = (rectangle.match(/-?[\d.]+/g) ?? []).map(Number)
        return left <= x && x < right && top <= y && y < foot
      })
      const isHole = path?.getAttribute('clip-rule') === 'evenodd' && around.length % 2 === 0
      if (around.length === 0 || isHole) return false
    }
    return true
  }
  // The part of it that isn't, at 18:00 on day 3, by its first and last px from the marker down to the foot.
  const gapIn = (container: HTMLElement, element: Element) => {
    const x = (2.75 / 3) * plotBox(container).width
    const down = Array.from({ length: plotFoot(container) - MARKER_Y }, (_px, i) => MARKER_Y + i)
    const hidden = down.filter(y => !isShown(element, x, y))
    return hidden.length > 0 ? endsOf(hidden) : undefined
  }
  const baseline = (container: HTMLElement) =>
    Number(container.querySelector('[data-open-end] text')?.getAttribute('y') ?? Number.NaN)

  it.each([
    ['the end of a range', SALE, '[data-note-band] path[fill="none"]'],
    [
      'the start of one',
      rangeNote('Sale', '2026-05-03T18:00:00Z', '2026-05-06T00:00:00Z'),
      '[data-note-band] path[fill="none"]',
    ],
    ['a moment', personNote('Launch', '2026-05-03T18:00:00Z'), '[data-note-marker] line'],
  ])('stops above them, at %s', async (_note, note, selector) => {
    const { container } = await draw(note)
    const line = container.querySelector(selector)
    expect(line).not.toBeNull()
    const [from, to] = gapIn(container, line as Element) ?? []

    // Letters this size reach 9 px over their baseline.
    expect(from).toBeLessThan(baseline(container) - 9)
    expect(from).toBeGreaterThan(baseline(container) - 20)
    expect(to).toBe(plotFoot(container) - 1)
  })

  it('goes on below the line that the words stand on', async () => {
    const { container } = await draw(SALE, daily([9, 0.4], [9, 0.4], [9, 0.4], [9, 0.4]))
    const [from, to] = gapIn(container, outlineOf(bands(container)[0])) ?? []

    expect(from).toBeLessThan(baseline(container) - 9)
    expect(to).toBeGreaterThan(baseline(container))
    expect(to).toBeLessThan(plotFoot(container) - 5)
  })

  it('leaves the tint of its range as it is', async () => {
    const { container } = await draw(SALE)
    const [band] = bands(container)

    expect(gapIn(container, outlineOf(band))).toBeDefined()
    expect(gapIn(container, tintOf(band))).toBeUndefined()
  })

  it('goes all the way down once the strip has no room for them', async () => {
    const { container, redraw } = await draw(SALE)
    const gap = () => gapIn(container, outlineOf(bands(container)[0]))
    expect(gap()).toBeDefined()

    size.width = 300
    await redraw(unfinished(LEVEL))
    expect(container.querySelector('[data-open-end]')).not.toBeNull()
    expect(baseline(container)).toBeNaN()
    expect(gap()).toBeUndefined()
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
