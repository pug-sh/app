import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import { ChartStableContextProvider, useChartStable } from '@/components/charts/chart-context'
import { type SeriesBarProps, SeriesBar as VendoredSeriesBar } from '@/components/charts/series-bar'
import { compiledThemeAtom } from '@/data/theme.atoms'
import { composite } from '@/lib/color/contrast'
import { fromHex, toHex } from '@/lib/color/oklch'

// How wide bars side by side in a bucket are, and how far apart, all in px. Upstream keeps their gap and a width of 4 px
// however narrow the bucket is, so they ran into the next one. These leave a fifth of it free. As it gets narrower, first
// the 2 px between them go down to 1, then their width from 4 to 2, and then what is left between them.
const spaceBars = (count: number, bucket: number) => {
  const room = bucket * 0.8
  const gapAt = (width: number) => (room - count * width) / (count - 1)
  const gap = Math.min(2, Math.max(1, gapAt(4)))
  const width = Math.max(2, (room - (count - 1) * gap) / count)
  return { width, gap: Math.max(0, Math.min(gap, gapAt(width))) }
}

// The chart, with the bars of each bucket spaced as above. A lone bar and a stack stay as upstream has them. Whatever asks
// where a bar is goes by this too, or it looks where none is drawn.
export const useSpacedBars = () => {
  const chart = useChartStable()
  return useMemo(() => {
    const { composedBarDataKeys, composedStacked, columnWidth, innerWidth } = chart
    const count = composedBarDataKeys?.length ?? 0
    if (count < 2 || composedStacked) return chart
    // A chart of one bucket has no width for it.
    const { width, gap } = spaceBars(count, columnWidth || innerWidth)
    // As wide as the plot, or upstream makes bars that fill their bucket 4 px wide again.
    return { ...chart, composedBarSize: width, composedBarGap: gap, columnWidth: innerWidth }
  }, [chart])
}

// Of the bars that aren't over, to what they will be.
const OPEN_STRENGTH = 0.45

/**
 * A series' bars, and paler those that aren't over: the ones from `openFrom` on, by their place. Upstream paints a series
 * in one colour, so it draws such a series twice.
 */
export const SeriesBar = ({ openFrom, ...props }: SeriesBarProps & { openFrom?: number }) => {
  const chart = useSpacedBars()
  const { tokens, style } = useAtomValue(compiledThemeAtom)
  const { fill } = props
  const [over, open] = useMemo(() => {
    if (openFrom === undefined) return [chart]
    // With holes and not shorter, since upstream knows a bar by its place.
    const only = (isIn: (index: number) => boolean) => {
      const data: typeof chart.data = new Array(chart.data.length)
      for (const [index, row] of chart.data.entries()) if (isIn(index)) data[index] = row
      return { ...chart, data }
    }
    return [only(index => index < openFrom), only(index => index >= openFrom)]
  }, [chart, openFrom])
  const paler = useMemo(() => {
    if (openFrom === undefined || !fill) return fill
    const ground = style.tiles === 'card' ? tokens.card : tokens.background
    return toHex(composite(fromHex(fill), ground, OPEN_STRENGTH))
  }, [openFrom, fill, tokens, style])
  return (
    <>
      <ChartStableContextProvider value={over}>
        <VendoredSeriesBar {...props} />
      </ChartStableContextProvider>
      {open ? (
        <ChartStableContextProvider value={open}>
          <VendoredSeriesBar {...props} fill={paler} />
        </ChartStableContextProvider>
      ) : null}
    </>
  )
}

// The shell files it with its own by name, and minification mangles the function's.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
SeriesBar.displayName = 'SeriesBar'
