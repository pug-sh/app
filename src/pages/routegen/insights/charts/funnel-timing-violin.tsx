import { useMemo } from 'react'
import { BarChart } from '@/components/charts/bar-chart'
import { Violin } from '@/components/charts/violin'
import { violinData } from '@/components/charts/violin-data'
import type { TimingRow } from '../funnel-timing'
import { placeOfTime, TimingAxes, useTimingLayout } from './funnel-timing-axes'

/** With fewer times than this a row is drawn as dots, since a shape would make up what isn't there. */
export const MIN_VIOLIN_SAMPLES = 20

// The chart learns a violin's range from the props that a bar would have.
const violinSeries = Violin.__barSeries({})
const TimingViolin = ({ stroke }: typeof violinSeries) => (
  <Violin colorKey="color" stroke={stroke} medianDot animate={false} />
)

export const ViolinPlot = ({ rows }: { rows: TimingRow[] }) => {
  const { drawn, names, longest, barGap, margin, height } = useTimingLayout(rows)
  const data = useMemo(() => {
    const values = drawn.map(row => ({ ...row, values: row.sample.map(placeOfTime) }))
    // No tails beyond the times there are.
    const options = { bounds: [0, Infinity], cut: 0, minSamples: MIN_VIOLIN_SAMPLES } as const
    return violinData(values, options).map(row => ({ ...row, boxMedian: placeOfTime(row.times.median) }))
  }, [drawn])
  return (
    <div aria-hidden="true" style={{ height }}>
      <BarChart
        aspectRatio="auto"
        barGap={barGap}
        className="h-full"
        data={data}
        margin={margin}
        orientation="horizontal"
        xDataKey="label"
        yDomainTween={false}
      >
        <TimingAxes longest={longest} names={names} />
        <TimingViolin {...violinSeries} />
      </BarChart>
    </div>
  )
}
