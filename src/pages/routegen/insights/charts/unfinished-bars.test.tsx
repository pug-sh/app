import { fireEvent, render, waitFor } from '@testing-library/react'
import { createStore, getDefaultStore, Provider } from 'jotai'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { StaticChartPreviewProvider } from '@/components/charts/static-chart-preview-context'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { contrast } from '@/lib/color/contrast'
import { fromHex } from '@/lib/color/oklch'
import { wearTheme } from '@/test/wear-theme'
import { BarChart } from './bar-chart'

// happy-dom reports the container as 0x0, at which a chart draws nothing.
vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 600, height: 300 }),
}))

// The vendored localPoint needs SVG geometry happy-dom lacks: with no screen CTM it falls back to the bounding rect,
// and without a border width to take off that, every pointer would resolve to the last bucket.
Object.defineProperty(window.SVGSVGElement.prototype, 'getScreenCTM', { value: () => null, configurable: true })
Object.defineProperty(window.SVGElement.prototype, 'clientLeft', { value: 0, configurable: true })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-12T14:20:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

const NAMES = ['Web', 'iOS']
const COLORS = ['#4c8dff', '#d0478f']
// From the 17th to the 16th. The last two aren't over: one that the meter stopped in, and the running one.
const STARTS = [8, 9, 10, 11].map(month => new Date(Date.UTC(2026, month, 17)))
const END = {
  dates: STARTS,
  from: 2,
  to: new Date('2026-12-10T00:00:00Z'),
  endOf: (index: number) => new Date(Date.UTC(2026, 9 + index, 17)),
}

const draw = (props: Partial<ComponentProps<typeof BarChart>> = {}, store = getDefaultStore()) =>
  render(
    <Provider store={store}>
      <StaticChartPreviewProvider>
        <BarChart
          data={STARTS.map((date, i) => ({ date, values: [30 + i, 20 + i] }))}
          seriesNames={NAMES}
          seriesColors={COLORS.map(line => ({ line, fill: `${line}1a`, dot: line }))}
          granularity={Granularity.MONTH}
          timeZone="UTC"
          stacked
          {...props}
        />
      </StaticChartPreviewProvider>
    </Provider>,
  ).container

// Every piece of every bar, from left to right and from the ground up.
const piecesIn = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('.series-bar rect'), rect => {
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(name =>
      Number.parseFloat(rect.getAttribute(name) ?? ''),
    )
    return { box: { x, y, width, height }, fill: rect.getAttribute('fill') ?? '' }
  }).sort((a, b) => a.box.x - b.box.x || b.box.y - a.box.y)

const hover = async (container: HTMLElement, clientX: number) => {
  const plot = container.querySelector('svg > g[transform^="translate("]') as SVGGElement
  fireEvent.mouseMove(plot, { clientX, clientY: 150 })
  const box = () => document.querySelector('[data-slot="tooltip-panel"]')?.textContent?.replaceAll('\u00a0', ' ')
  await waitFor(() => expect(box()).toBeTruthy())
  return box()
}
const LAST = 580
const FIRST = 110

describe('a bar chart whose last bars are not over', () => {
  it('draws those paler, each piece in its own colour', () => {
    const ground = getDefaultStore().get(compiledThemeAtom).tokens.background
    const strength = (fill: string) => contrast(fromHex(fill), ground)
    const fills = piecesIn(draw({ end: END })).map(({ fill }) => fill)
    expect(fills).toHaveLength(8)
    expect(fills.slice(0, 4)).toEqual([...COLORS, ...COLORS])
    for (const [i, fill] of fills.slice(4).entries()) {
      expect(strength(fill)).toBeLessThan(strength(COLORS[i % 2]))
      expect(strength(fill)).toBeGreaterThan(1.05)
    }
    expect(new Set(fills).size).toBe(4)
  })

  it("mixes those with what they are drawn on, which is a card's colour where a theme's tiles are cards", () => {
    const fillsOn = (colors: object, style: Parameters<typeof wearTheme>[1]) => {
      const store = createStore()
      wearTheme(store, style, { colors })
      return piecesIn(draw({ end: END }, store)).map(({ fill }) => fill)
    }
    const onCard = fillsOn({ background: '#ffffff', card: '#d5e4ff' }, { tiles: 'card' })
    const onPage = fillsOn({ background: '#d5e4ff', card: '#ffffff' }, {})
    expect(onCard).toEqual(onPage)
  })

  it('leaves every bar where it is', () => {
    const boxes = (container: HTMLElement) => piecesIn(container).map(({ box }) => box)
    expect(boxes(draw({ end: END }))).toEqual(boxes(draw()))
  })

  it('draws all in full without an end', () => {
    expect(piecesIn(draw()).map(({ fill }) => fill)).toEqual([...COLORS, ...COLORS, ...COLORS, ...COLORS])
  })

  it('says in the box until when a bar counts, and nothing of it over one that is done', async () => {
    const container = draw({ end: END })
    expect(await hover(container, LAST)).toContain('Still counting until Jan 16')
    await waitFor(async () => expect(await hover(container, FIRST)).toMatch(/^September/))
    expect(await hover(container, FIRST)).not.toContain('ounti')
  })

  it('has the rows it is given below its own', async () => {
    const rows = (bucket: number) => [{ label: 'Both', value: `${bucket} in all` }]
    expect(await hover(draw({ end: END, hover: { rows } }), LAST)).toMatch(
      /Web33iOS23Both3 in allStill counting until Jan 16$/,
    )
  })

  it('says nothing of counting over one that has no number', async () => {
    const data = STARTS.map((date, i) => ({ date, values: [30, 20], pending: i === 3 }))
    expect(await hover(draw({ data, end: END }), LAST)).toMatch(/Web–iOS–$/)
  })
})

describe('a bar chart whose buckets have names of their own', () => {
  it('has them on the axis, in the pill and over the box', async () => {
    const named = (where: string) => (start: Date) => `${where}${start.getUTCMonth() + 1}`
    const container = draw({
      dateLabels: { axis: named('axis'), tooltip: named('pill'), title: named('box') },
    })
    expect(await hover(container, LAST)).toMatch(/^box12/)
    expect(container.textContent).toContain('axis9')
    expect(container.textContent).toContain('pill12')
    expect(container.textContent).not.toMatch(/Sep|December/)
  })
})
