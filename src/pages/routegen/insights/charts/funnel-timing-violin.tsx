import { useMemo } from 'react'
import { BarChart } from '@/components/charts/bar-chart'
import { Violin } from '@/components/charts/violin'
import { violinData } from '@/components/charts/violin-data'
import type { TimingRow } from '../funnel-timing'
import { placeOfTime, TimingAxes, useTimingMargin } from './funnel-timing-axes'

/** With fewer times than this a row is drawn as dots, since a shape would make up what isn't there. */
export const MIN_VIOLIN_SAMPLES = 20

// The chart learns a violin's range from the props that a bar would have.
const violinSeries = Violin.__barSeries({})
const TimingViolin = ({ stroke }: typeof violinSeries) => (
  <Violin colorKey="color" stroke={stroke} medianDot animate={false} />
)

export const ViolinPlot = ({ rows }: { rows: TimingRow[] }) => {
  const margin = useTimingMargin()
  const { data, longest } = useMemo(() => {
    const drawn = rows.flatMap(({ label, color, sample, times }) =>
      times ? [{ label, color, values: sample.map(placeOfTime), times }] : [],
    )
    // No tails beyond the times there are.
    const options = { bounds: [0, Infinity], cut: 0, minSamples: MIN_VIOLIN_SAMPLES } as const
    return {
      data: violinData(drawn, options).map(row => ({ ...row, boxMedian: placeOfTime(row.times.median) })),
      longest: Math.max(...drawn.map(({ times }) => times.max)),
    }
  }, [rows])
  return (
    <div aria-hidden="true" style={{ height: Math.max(132, 42 * data.length + 36) }}>
      <BarChart
        aspectRatio="auto"
        barGap={0.45}
        className="h-full"
        data={data}
        margin={margin}
        orientation="horizontal"
        xDataKey="label"
        yDomainTween={false}
      >
        <TimingAxes longest={longest} />
        <TimingViolin {...violinSeries} />
      </BarChart>
    </div>
  )
}
