import { t } from '@lingui/core/macro'
import { useCallback, useMemo } from 'react'
import { TooltipContent } from '@/components/charts/tooltip/tooltip-content'
import { TreemapCells, TreemapChart, TreemapLabels, TreemapTooltip } from '@/components/charts/treemap'
import { formatPercent } from '@/lib/intl'
import { formatValue, type ValueFormat } from '../value-format'
import type { RangeSeriesValue } from './range-series-values'

export default function InsightsTreemap({
  values,
  valueFormat,
}: {
  values: RangeSeriesValue[]
  valueFormat?: ValueFormat
}) {
  const name = t`Series`
  const data = useMemo(() => ({ name, children: values }), [name, values])
  const print = useCallback((value: number) => formatValue(value, valueFormat, 'full'), [valueFormat])

  return (
    <TreemapChart
      data={data}
      className="h-70 sm:h-88"
      aspectRatio="auto"
      animationDuration={350}
      accessibility={{
        label: t`Treemap chart`,
        summary: t`Cell size shows each value relative to the others.`,
        rowLabel: name,
        valueLabel: t`Value`,
        formatValue: print,
      }}
    >
      <TreemapCells />
      <TreemapLabels />
      <TreemapTooltip
        content={({ name, value, color, shareOfTotal }) => (
          <TooltipContent
            title={name}
            rows={[
              { label: t`Value`, color, value: print(value) },
              { label: t`Share of chart`, color, value: formatPercent(shareOfTotal * 100, 1) },
            ]}
          />
        )}
      />
    </TreemapChart>
  )
}
