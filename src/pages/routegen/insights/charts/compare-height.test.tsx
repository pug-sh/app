import { act, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { AreaChart } from './area-chart'
import { LineChart } from './line-chart'
import type { ChartPoint } from './types'

type Size = { width: number; height: number }

const box = vi.hoisted(() => ({ resize: null as null | ((size: Size) => void) }))

// The height has to move from *inside* ParentSize. Driving it with `rerender` instead hands the
// shell a new `children` ref, which rebuilds `renderData` (a dep a dash tail does re-measure on),
// so a stale dash never appears.
vi.mock('@/components/charts/chart-parent-size', async () => {
  const { useState } = await import('react')
  return {
    ParentSize: ({ children }: { children: (size: Size) => ReactNode }) => {
      const [size, setSize] = useState<Size>({ width: 800, height: 400 })
      box.resize = setSize
      return children(size)
    },
  }
})

// happy-dom reports getTotalLength() as 0, which would leave a dash tail drawing nothing at all.
// `restoreMocks` clears this before every test, so it cannot be a beforeAll.
beforeEach(() => {
  vi.spyOn(SVGPathElement.prototype, 'getTotalLength').mockImplementation(function (this: SVGPathElement) {
    return this.getAttribute('d')?.length ?? 0
  })
})

const COLORS: SeriesColor[] = [{ line: '#4c8dff', fill: '#4c8dff1a', dot: '#4c8dff' }]

const DATA: ChartPoint[] = [
  { date: new Date('2026-07-19T00:00:00Z'), values: [1] },
  { date: new Date('2026-07-19T01:00:00Z'), values: [2] },
  { date: new Date('2026-07-19T02:00:00Z'), values: [3] },
]

const COMPARISON = {
  label: 'vs prior day',
  values: [40, 50, 60],
  color: { line: '#4c8dff99', fill: '#4c8dff1a', dot: '#4c8dff99' },
}

const settle = async (steps = 40) => {
  for (let i = 0; i < steps; i++) {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25))
    })
  }
}

const dashedPathD = (container: HTMLElement) => container.querySelector('path[stroke-dasharray]')?.getAttribute('d')

// The curve's live series, drawn solid on the same scales.
const livePathD = (container: HTMLElement) =>
  container.querySelector(`path[stroke="${COLORS[0].line}"]:not([stroke-dasharray])`)?.getAttribute('d')

// A dash tail (dashFromIndex) is drawn by upstream's overlay, which measures the path only on its own deps, and the
// height isn't one: after a height-only resize its dashes kept the old plot. The dashes are the stroke's own now.
describe('compare series on a height-only resize', () => {
  for (const [name, Chart] of [
    ['area', AreaChart],
    ['line', LineChart],
  ] as const) {
    it(`${name} chart redraws the dashes for the new height`, async () => {
      const { container } = render(
        <Chart
          data={DATA}
          seriesNames={['page_view']}
          seriesColors={COLORS}
          granularity={Granularity.HOUR}
          timeZone="UTC"
          comparison={COMPARISON}
        />,
      )
      await settle()

      const tall = dashedPathD(container)
      expect(tall).toBeTruthy()
      const live = livePathD(container)

      await act(async () => {
        box.resize?.({ width: 800, height: 240 })
      })
      await settle()

      // Non-vacuous: the shorter plot has to have moved the live curve, or the dashes are free to stay.
      expect(livePathD(container)).not.toBe(live)
      expect(dashedPathD(container)).toBeTruthy()
      expect(dashedPathD(container)).not.toBe(tall)
    }, 30_000)
  }
})
