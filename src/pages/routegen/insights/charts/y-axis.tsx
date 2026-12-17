import { useMemo } from 'react'
import ChartStableContext, { useChartStable, useSettledYScale } from '@/components/charts/chart-context'
import { Grid as VendoredGrid } from '@/components/charts/grid'
import { YAxis as VendoredYAxis, type YAxisProps } from '@/components/charts/y-axis'
import { Y_AXIS_GAP, Y_TICK_COUNT } from './common'

// In px, from one 12 px label to the next.
const MIN_LABEL_STEP = 14

// The most labels with room between them. Measured on the scale the axis picks them from, since d3 draws up to half as
// many again as it is asked for.
const useTickCount = () => {
  const scale = useSettledYScale()
  for (let count = Y_TICK_COUNT; count > 1; count--) {
    const [first, second] = scale.ticks(count)
    if (second === undefined || scale(first) - scale(second) >= MIN_LABEL_STEP) return count
  }
  return 1
}

// A row for each of the axis's labels.
export const Grid = () => <VendoredGrid horizontal numTicksRows={useTickCount()} />

// The vendored axis right-aligns its labels in a column as wide as margin.left. Handing it a narrower one
// leaves the labels where they were and opens the gap between them and the plot.
export function YAxis(props: YAxisProps) {
  const numTicks = useTickCount()
  const stable = useChartStable()
  const value = useMemo(
    () => ({ ...stable, margin: { ...stable.margin, left: stable.margin.left - Y_AXIS_GAP } }),
    [stable],
  )

  return (
    <ChartStableContext.Provider value={value}>
      <VendoredYAxis numTicks={numTicks} {...props} />
    </ChartStableContext.Provider>
  )
}

// The shell files both with its own by name, and minification mangles the functions'.
Grid.displayName = 'Grid'
YAxis.displayName = 'YAxis'
