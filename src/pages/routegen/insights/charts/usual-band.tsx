import { useAtomValue } from 'jotai'
import { type ReactNode, useMemo, useState } from 'react'
import { Band } from '@/components/charts/band'
import { ChartStableContextProvider, useChartStable, useSettledYScale } from '@/components/charts/chart-context'
import { accessModeAtom, resolvedThemeAtom } from '@/data/theme.atoms'
import { BAND_FLAT_KEY, BAND_HIGH_KEY, BAND_LOW_KEY, type ChartBand, SERIES_CURVE } from './common'

const BAND_OPACITY = { light: 0.15, dark: 0.24 } as const

// Draws the bands in it where they end up from their first frame: on the scale the axis is on its way to, and with no
// tween of their own. A new width alone, as when the sidebar folds, glides the line, and them in step with it.
function StillBands({ children }: { children: ReactNode }) {
  const chart = useChartStable()
  const yScale = useSettledYScale()
  const { data, innerWidth } = chart
  const [last, setLast] = useState({ data, innerWidth, resized: false })
  if (last.data !== data || last.innerWidth !== innerWidth) {
    setLast({ data, innerWidth, resized: last.data === data })
  }
  const yDomainTweenDuration = last.resized ? chart.yDomainTweenDuration : 0
  const still = useMemo(
    () => ({ ...chart, yScale, yScales: {}, yDomainTweenDuration }),
    [chart, yScale, yDomainTweenDuration],
  )
  return <ChartStableContextProvider value={still}>{children}</ChartStableContextProvider>
}

// The shell goes by name: it draws a child with this one under the series, outside the reveal that wipes them in.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
StillBands.displayName = 'Weekends'

/**
 * What draws `band` in the color of its line, as a child of a line or area chart. It hands back the elements, since the
 * shell looks through a chart's children for bands to stretch the y axis to, and can't see into a component of ours.
 */
export const useUsualBand = (band: ChartBand | undefined, color: string | undefined) => {
  const polarity = useAtomValue(resolvedThemeAtom)
  const { contrast } = useAtomValue(accessModeAtom)
  if (!band) return null

  // The band's faint fill is under 3:1 against the page, so high contrast outlines it.
  const outlined = contrast === 'high'
  const props = {
    className: 'chart-band',
    curve: SERIES_CURVE,
    fill: color,
    showInTooltip: false,
    strokeOpacity: 0.6,
  }
  return (
    <StillBands>
      <Band
        {...props}
        fillOpacity={BAND_OPACITY[polarity]}
        lowerKey={BAND_LOW_KEY}
        lowerStroke={outlined ? undefined : false}
        upperKey={BAND_HIGH_KEY}
        upperStroke={outlined ? undefined : false}
      />
      {/* A fill has no height where only one value is usual, so a line stands in for it there. */}
      {!outlined && (
        <Band {...props} fillOpacity={0} lowerKey={BAND_FLAT_KEY} lowerStroke={false} upperKey={BAND_FLAT_KEY} />
      )}
    </StillBands>
  )
}
