import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { themeContrastAtom } from '@/data/theme.atoms'
import type { SeriesColor } from '@/lib/event-colors'
import { wearTheme } from '@/test/wear-theme'
import type { Goal } from '../analysis'
import type { Counted } from '../still-counting'
import { AreaChart } from './area-chart'
import { type ChartBand, useVendoredChartPrep } from './common'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

const parent = vi.hoisted(() => ({ width: 800 }))
const motion = vi.hoisted(() => ({ isReduced: false }))

// happy-dom reports the container as 0x0, and an unsized chart renders nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: parent.width, height: 400 }),
}))

vi.mock('motion/react', async original => ({
  ...(await original<typeof import('motion/react')>()),
  useReducedMotion: () => motion.isReduced,
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

const COLORS: SeriesColor[] = [
  { line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' },
  { line: '#ff8a4c', fill: '#ff8a4c1a', dot: '#ff8a4c' },
]

const NOW = new Date('2026-12-31T15:20:00Z')

beforeEach(() => {
  parent.width = 800
  motion.isReduced = false
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// Hours up to the running one, which starts at 15:00.
const hours = (...values: (number | number[])[]): ChartPoint[] =>
  values.map((value, i) => ({
    date: new Date(Date.UTC(2026, 11, 31, 16 - values.length + i)),
    values: [value].flat(),
  }))
const upToNow = (data: ChartPoint[], label?: string): Counted => ({
  range: { from: data[0].date, to: NOW, label },
  at: NOW,
})
const LAST_24_HOURS = 'Last 24 hours'

const settle = (ms = 1000) => act(() => new Promise(resolve => setTimeout(resolve, ms)))

const paths = (container: HTMLElement, paint: string) =>
  [...container.querySelectorAll('path[stroke^="url("]')].filter(path => path.getAttribute('stroke')?.includes(paint))
const strip = (container: HTMLElement) => container.querySelector('[data-open-end]')
const words = (container: HTMLElement) =>
  [...(strip(container)?.querySelectorAll('text') ?? [])].map(text => text.textContent)
const stops = (container: HTMLElement, paint: string) =>
  [...container.querySelectorAll(`linearGradient[id$="${paint}"] stop`)].map(stop => [
    Number(stop.getAttribute('offset')),
    Number(stop.getAttribute('stop-opacity') ?? 1),
  ])
// Up to the last bucket that is over, and from there on.
const opacities = (container: HTMLElement, paint: string) => stops(container, paint).map(([, opacity]) => opacity)
const plotOf = (container: HTMLElement) => container.querySelector('svg > g[transform^="translate("]') as SVGGElement

describe.each([
  ['area', AreaChart],
  ['line', LineChart],
])('the end of a chart that is still counting, as %s', (_, Chart) => {
  type Extra = {
    onEndCaption?: (caption: 'counting' | 'incomplete' | undefined) => void
    goals?: readonly Goal[]
  }
  // Static skips the reveal, which wipes the lines in.
  const chart = (data: ChartPoint[], counted?: Counted, extra: Extra = {}) => (
    <StaticChartPreviewProvider>
      <Chart
        data={data}
        seriesNames={data[0].values.map((_, i) => `Series ${i}`)}
        seriesColors={data[0].values.map((_, i) => COLORS[i % 2])}
        granularity={Granularity.HOUR}
        timeZone="UTC"
        counted={counted}
        {...extra}
      />
    </StaticChartPreviewProvider>
  )

  it('is dotted on a shaded strip, and solid up to the last hour that is over', () => {
    const data = hours(3, 5, 4, 2)
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))

    expect(paths(container, 'solid0')).toHaveLength(1)
    const [dots] = paths(container, 'dots0')
    expect(dots.getAttribute('stroke-dasharray')).toBeTruthy()
    // Four hours are three steps apart: the line is solid for two of them, and the strip starts halfway into the third.
    const [solid, dotted] = ['solid0', 'dots0'].map(paint => stops(container, paint))
    expect(solid.map(([offset]) => offset)).toEqual([expect.closeTo(2 / 3), expect.closeTo(2 / 3)])
    expect(solid.map(([, opacity]) => opacity)).toEqual([1, 0])
    expect(dotted.map(([, opacity]) => opacity)).toEqual([0, 1])
    const plot = Number(container.querySelector('linearGradient[id$="solid0"]')?.getAttribute('x2'))
    const shade = strip(container)?.querySelector('rect')
    expect(Number(shade?.getAttribute('width')) / plot).toBeCloseTo(1 / 6)
    expect(Number(shade?.getAttribute('x')) + Number(shade?.getAttribute('width'))).toBeCloseTo(plot)
  })

  it('is missing over dates that are over, and without knowing the dates', () => {
    const data = hours(3, 5, 4, 2)
    const over = { from: data[0].date, to: new Date('2026-12-31T15:59:59.999Z') }
    for (const counted of [undefined, { range: over, at: new Date('2027-01-02T00:00:00Z') }]) {
      const { container, unmount } = render(chart(data, counted))
      expect(strip(container)).toBeNull()
      expect(paths(container, '')).toHaveLength(0)
      expect(container.querySelectorAll(`path[stroke="${COLORS[0].line}"]`).length).toBeGreaterThan(0)
      unmount()
    }
  })

  // As a rolling average has none in an hour that isn't over: its line stops short of there.
  it('is missing where no line has a value in it', () => {
    const data = hours(3, 5, 4, Number.NaN)
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    expect(strip(container)).toBeNull()
  })

  it('has every line of a split in its own colour', () => {
    const data = hours([3, 9], [5, 8], [4, 7], [2, 1])
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    COLORS.forEach(({ line }, i) => {
      expect(paths(container, `dots${i}`)).toHaveLength(1)
      const paint = container.querySelectorAll(`linearGradient[id$="dots${i}"] stop`)
      expect([...paint].map(stop => stop.getAttribute('stop-color'))).toEqual([line, line])
    })
  })

  it('is all of a chart whose first bucket is still running', () => {
    const data = hours(3)
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    expect(Number(strip(container)?.querySelector('rect')?.getAttribute('x'))).toBe(0)
    expect(strip(container)?.querySelector('line')).toBeNull()
  })

  // Dots go along a line, so they would leave out a point that has none.
  it.each([
    ['the only bucket', hours(3)],
    ['after a gap', hours(3, 5, Number.NaN, 2)],
  ])('leaves a point on its own as it is, in %s', (_, data) => {
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    expect(strip(container)).not.toBeNull()
    expect(paths(container, '')).toHaveLength(0)
    expect(container.querySelectorAll(`path[stroke="${COLORS[0].line}"]`).length).toBeGreaterThan(0)
  })

  describe('its words', () => {
    const wide = hours(3, 5, 4, 4)
    // An hour of 24 is a strip of some 15 px.
    const narrow = hours(...Array.from({ length: 24 }, (_, i) => i + 1))

    it('stand in the strip where they fit', () => {
      const onEndCaption = vi.fn()
      const { container } = render(chart(wide, upToNow(wide, LAST_24_HOURS), { onEndCaption }))
      expect(words(container)).toEqual(['Still counting'])
      expect(onEndCaption).not.toHaveBeenCalledWith('counting')
    })

    it('stand on two lines where only those fit', () => {
      parent.width = 620
      const { container } = render(chart(wide, upToNow(wide, LAST_24_HOURS)))
      expect(words(container)).toEqual(['Still', 'counting'])
    })

    it('are left to the caller where they don’t, for as long as the strip is there', () => {
      const onEndCaption = vi.fn()
      const { container, rerender } = render(chart(narrow, upToNow(narrow, LAST_24_HOURS), { onEndCaption }))
      expect(words(container)).toEqual([])
      expect(onEndCaption).toHaveBeenLastCalledWith('counting')

      rerender(chart(narrow, undefined, { onEndCaption }))
      expect(onEndCaption).toHaveBeenLastCalledWith(undefined)
    })

    // Nobody asks again while a page is open, so what it shows stays as it was counted.
    it('no longer say so once the hour is over', () => {
      vi.setSystemTime(new Date('2026-12-31T16:05:00Z'))
      const onEndCaption = vi.fn()
      const counted = upToNow(wide, LAST_24_HOURS)
      const { container, rerender } = render(chart(wide, counted))
      expect(words(container)).toEqual(['Incomplete'])

      rerender(chart(narrow, upToNow(narrow, LAST_24_HOURS), { onEndCaption }))
      expect(onEndCaption).toHaveBeenLastCalledWith('incomplete')
    })

    describe('stand clear of the lines', () => {
      const level = (...values: number[]) => hours(...Array.from({ length: 4 }, () => values))
      const draw = (data: ChartPoint[], extra?: Extra) => {
        const { container } = render(chart(data, upToNow(data, LAST_24_HOURS), extra))
        const at = strip(container)?.querySelector('text')?.getAttribute('y')
        // Where each line comes into the strip, halfway through the last of its curves.
        const lines = data[0].values.map((_, i) => {
          const d = paths(container, `solid${i}`)[0].getAttribute('d') ?? ''
          const numbers = (d.match(/[\d.]+/g) ?? []).map(Number)
          const [y0, y1, y2, y3] = [-7, -5, -3, -1].map(end => numbers.at(end) ?? Number.NaN)
          return (y0 + 3 * y1 + 3 * y2 + y3) / 8
        })
        return { at: at ? Number(at) : undefined, lines }
      }

      it('under them, if there is room', () => {
        const { at, lines } = draw(level(9, 6))
        expect(at).toBeGreaterThan(lines[1] + 100)
      })

      it('between two, if the lower one leaves none', () => {
        const { at, lines } = draw(level(9, 0.4))
        expect(at).toBeGreaterThan(lines[0] + 100)
        expect(at).toBeLessThan(lines[1] - 5)
      })

      it('over one that falls to nothing', () => {
        const { at, lines } = draw(hours(5, 10, 10, 0))
        expect(at).toBeLessThan(lines[0] - 5)
        expect(at).toBeGreaterThan(lines[0] - 50)
      })

      it('over a goal', () => {
        const { lines } = draw(level(9, 0.4))
        const { at } = draw(level(9), { goals: [{ label: 'Least', value: 0.4 }] })
        expect(at).toBeLessThan(lines[1] - 5)
      })

      it('and go under the chart where the lines leave no room', () => {
        const onEndCaption = vi.fn()
        const { at } = draw(level(...Array.from({ length: 24 }, (_, i) => i)), { onEndCaption })
        expect(at).toBeUndefined()
        expect(onEndCaption).toHaveBeenLastCalledWith('counting')
      })
    })
  })

  it('keeps its dots apart in a theme with thin lines, and its edge as thin as those', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    const store = createStore()
    wearTheme(store, { line: 0.6 })
    const data = hours(3, 5, 4, 2)
    const { container } = render(<Provider store={store}>{chart(data, upToNow(data, LAST_24_HOURS))}</Provider>)
    expect(paths(container, 'solid0')[0].getAttribute('stroke-width')).toBe('0.6')
    expect(paths(container, 'dots0')[0].getAttribute('stroke-width')).toBe('1.2')
    expect(strip(container)?.querySelector('line')?.getAttribute('stroke-width')).toBe('0.6')
  })

  it('has a stronger edge in high contrast', () => {
    const edgeAt = (contrast: 'standard' | 'high') => {
      const store = createStore()
      store.set(themeContrastAtom, contrast)
      const data = hours(3, 5, 4, 2)
      const { container, unmount } = render(
        <Provider store={store}>{chart(data, upToNow(data, LAST_24_HOURS))}</Provider>,
      )
      const edge = strip(container)?.querySelector('line')?.getAttribute('class')
      unmount()
      return edge
    }
    expect(edgeAt('high')).toBe('stroke-foreground/70')
    expect(edgeAt('standard')).toBe('stroke-foreground/25')
  })

  // The chart's own line steps back but for the part around the pointer, and the dots are that part here.
  it('steps back with the line, and lights up when it is pointed at', async () => {
    const data = hours(3, 5, 4, 2, 3)
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    const opacity = () => {
      let all = 1
      for (let at = paths(container, 'dots0')[0].parentElement; at; at = at.parentElement) {
        all *= Number(at.getAttribute('opacity') ?? (at.style.opacity || 1))
      }
      return all
    }
    fireEvent.mouseMove(plotOf(container), { clientX: 60, clientY: 100 })
    await waitFor(() => expect(opacity()).toBeLessThan(0.7))
    fireEvent.mouseMove(plotOf(container), { clientX: 780, clientY: 100 })
    await waitFor(() => expect(opacity()).toBe(1))
  })

  it('keeps the dots on the line when new numbers come', async () => {
    const data = hours(3, 5, 4, 2)
    const { container, rerender } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    await settle(400)
    const next = hours(4, 2, 9, 7)
    rerender(chart(next, upToNow(next, LAST_24_HOURS)))
    for (const wait of [100, 1200]) {
      await settle(wait)
      expect(paths(container, 'dots0')[0].getAttribute('d')).toBe(paths(container, 'solid0')[0].getAttribute('d'))
    }
  })

  describe('of new dates, after some that were over', () => {
    const over = hours(3, 5, 4, 2)
    const shape = (container: HTMLElement, paint: string) => paths(container, paint)[0]?.getAttribute('d')
    const draw = async () => {
      const { container, rerender } = render(chart(over))
      await settle(400)
      return { container, take: (data: ChartPoint[]) => rerender(chart(data, upToNow(data, LAST_24_HOURS))) }
    }
    const expectDotted = (container: HTMLElement) => {
      expect(shape(container, 'dots0')).toBe(shape(container, 'solid0'))
      expect(opacities(container, 'solid0')).toEqual([1, 0])
      expect(opacities(container, 'dots0')).toEqual([0, 1])
    }

    // The line starts from its old shape. The second dates come before it has got to that of the first.
    it.each([
      ['the line', [hours(9, 2, 8, 6)]],
      ['a line that sets off again', [hours(9, 2, 8, 6), hours(1, 7, 2, 9)]],
    ])('turns into dots only once %s is there', async (_, shapes) => {
      const { container, take } = await draw()
      // act() waits until nothing moves any more, so what comes before is noted as it changes.
      const changes: unknown[][] = []
      const observer = new MutationObserver(() => {
        changes.push([shape(container, 'solid0'), opacities(container, 'solid0'), paths(container, 'dots0').length])
      })
      observer.observe(container, { subtree: true, childList: true, attributes: true })
      for (const data of shapes) take(data)
      await settle()
      observer.disconnect()

      const onItsWay = changes.filter(([line]) => line !== shape(container, 'solid0'))
      expect(onItsWay.length).toBeGreaterThan(0)
      for (const [, paint, dots] of onItsWay) expect([paint, dots]).toEqual([[1, 1], 0])
      expectDotted(container)
    })

    it('is dotted at once for someone who wants less motion', async () => {
      motion.isReduced = true
      const { container, take } = await draw()
      take(hours(9, 2, 8, 6))
      expectDotted(container)
    })
  })

  // Nothing else redraws the box while the pointer stays where it is.
  it('has a hover that goes with the clock', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(NOW)
    const data = hours(3, 5, 4, 2)
    const { container } = render(chart(data, upToNow(data, LAST_24_HOURS)))
    fireEvent.mouseMove(plotOf(container), { clientX: 780, clientY: 100 })
    await settle(300)
    expect(container.textContent).toContain('Still counting until 16:00')

    vi.setSystemTime(new Date('2026-12-31T16:00:00Z'))
    act(() => void vi.advanceTimersByTime(30_000))
    expect(container.textContent).toContain('Counted until 15:20')
    expect(container.textContent).not.toContain('until 16:00')
  })
})

describe('the hover of an hour that isn’t over', () => {
  const data = hours(3, 5, 4, 2)
  const rowsOf = (counted: Counted | undefined, extra: { band?: ChartBand } = {}) => {
    const { result } = renderHook(() =>
      useVendoredChartPrep(data, ['Visitors'], COLORS, Granularity.HOUR, 'UTC', { counted, ...extra }),
    )
    const { chartData, tooltipRows } = result.current
    return chartData.map(point => tooltipRows(point).map(row => row.label))
  }

  it('says until when it counts, below everything else, and says nothing of the hours before', () => {
    const band = { label: 'Usual', ranges: data.map(() => ({ low: 1, high: 9 })) }
    const usual = ['Visitors', 'Usual']
    expect(rowsOf(upToNow(data, LAST_24_HOURS), { band })).toEqual([
      usual,
      usual,
      usual,
      [...usual, 'Still counting until 16:00'],
    ])
  })

  it('says up to when it was counted once the hour is over', () => {
    const counted = upToNow(data, LAST_24_HOURS)
    vi.setSystemTime(new Date('2026-12-31T16:05:00Z'))
    expect(rowsOf(counted).at(-1)).toEqual(['Visitors', 'Counted until 15:20'])
  })

  it('says nothing over dates that are over', () => {
    expect(rowsOf(undefined).at(-1)).toEqual(['Visitors'])
  })
})
