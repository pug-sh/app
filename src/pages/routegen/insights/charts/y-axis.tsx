import { useSettledYScale } from '@/components/charts/chart-context'
import { Grid as VendoredGrid } from '@/components/charts/grid'
import { YAxis as VendoredYAxis, type YAxisProps } from '@/components/charts/y-axis'
import { Y_LABEL_GAP, Y_TICK_COUNT } from './common'

// In px, from one 12 px label to the next.
const MIN_LABEL_STEP = 14

const ZERO = [0]

// The most labels with room between them, and in `whole` numbers for what has no halves, such as people. Measured on
// the scale the axis picks them from, since d3 draws up to half as many again as it is asked for.
const useTickCount = (whole = false) => {
  const scale = useSettledYScale()
  for (let count = Y_TICK_COUNT; count > 1; count--) {
    const [first, second] = scale.ticks(count)
    if (second === undefined) return count
    if (scale(first) - scale(second) >= MIN_LABEL_STEP && (!whole || second - first >= 1)) return count
  }
  return 1
}

// A row for each of the axis's labels. The one at 0 is `strongZero` where a chart goes down from it as well as up.
export const Grid = ({ whole, strongZero = false }: { whole?: boolean; strongZero?: boolean }) => (
  <VendoredGrid
    horizontal
    numTicksRows={useTickCount(whole)}
    highlightRowValues={strongZero ? ZERO : undefined}
    highlightRowStroke="color-mix(in oklab, var(--foreground) 45%, transparent)"
  />
)

export const YAxis = ({ whole, ...props }: YAxisProps & { whole?: boolean }) => (
  <VendoredYAxis labelGap={Y_LABEL_GAP} numTicks={useTickCount(whole)} {...props} />
)

// The shell files both with its own by name, and minification mangles the functions'.
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
Grid.displayName = 'Grid'
// oxlint-disable-next-line lingui/no-unlocalized-strings -- a component's name
YAxis.displayName = 'YAxis'
