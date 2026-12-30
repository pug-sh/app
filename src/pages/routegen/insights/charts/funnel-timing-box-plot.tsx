import { Bar } from '@/components/charts/bar'
import { BarChart } from '@/components/charts/bar-chart'
import { BarTick, BarWhisker } from '@/components/charts/bar-whisker'
import { chartCssVars } from '@/components/charts/chart-context'
import { ChartTooltip } from '@/components/charts/tooltip'
import { type TimingRow, timingNumbers } from '../funnel-timing'
import { CardRows } from './card-rows'
import { placeOfTime, TimingAxes, useTimingMargin } from './funnel-timing-axes'

export const BoxPlot = ({ rows }: { rows: TimingRow[] }) => {
  const margin = useTimingMargin()
  const boxes = rows.flatMap(row => (row.times ? [{ ...row, times: row.times }] : []))
  const data = boxes.map(({ label, color, times: { min, q1, median, q3, max } }) => ({
    label,
    color,
    min: placeOfTime(min),
    q1: placeOfTime(q1),
    median: placeOfTime(median),
    q3: placeOfTime(q3),
    max: placeOfTime(max),
  }))
  return (
    <div aria-hidden="true" style={{ height: Math.max(100, 40 * boxes.length + 36) }}>
      <BarChart
        aspectRatio="auto"
        barGap={0.45}
        className="h-full"
        data={data}
        margin={margin}
        orientation="horizontal"
        xDataKey="label"
      >
        <TimingAxes longest={Math.max(...boxes.map(({ times }) => times.max))} />
        <BarWhisker colorKey="color" lowKey="min" highKey="max" />
        <Bar baseKey="q1" colorKey="color" dataKey="q3" lineCap={3} />
        {/* Apart from the box on either side, whatever its colour. */}
        <BarTick valueKey="median" strokeWidth={6} />
        <BarTick valueKey="median" stroke={chartCssVars.foreground} />
        <ChartTooltip
          content={({ index }) => {
            const box = boxes[index]
            if (!box) return null
            return (
              <CardRows
                title={<span translate="no">{box.label}</span>}
                rows={timingNumbers(box, { saysEstimated: true })}
              />
            )
          }}
          showDatePill={false}
          showDots={false}
        />
      </BarChart>
    </div>
  )
}
