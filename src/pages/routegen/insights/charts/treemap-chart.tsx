import { t } from '@lingui/core/macro'
import { useAtomValue } from 'jotai'
import { useCallback, useMemo } from 'react'
import { TooltipContent, TooltipHeader } from '@/components/charts/tooltip/tooltip-content'
import { TreemapCells, TreemapChart, TreemapLabels, TreemapTooltip } from '@/components/charts/treemap'
import { themeFontsAtom } from '@/data/theme.atoms'
import { formatPercent } from '@/lib/intl'
import { formatValue, type ValueFormat } from '../value-format'
import type { RangeSeriesValue } from './range-series-values'

export default function InsightsTreemap({
  values,
  addsUp,
  valueFormat,
  className,
}: {
  values: RangeSeriesValue[]
  addsUp: boolean
  valueFormat?: ValueFormat
  className: string
}) {
  const { text: font } = useAtomValue(themeFontsAtom)
  const name = t`Series`
  const data = useMemo(() => ({ name, children: values }), [name, values])
  const print = useCallback((value: number) => formatValue(value, valueFormat, 'full'), [valueFormat])
  const total = values.reduce((sum, { value }) => sum + value, 0)
  const shareOf = (value: number) => formatPercent((value / total) * 100, 1)
  // In the words of the pie's slices.
  const speak = ({ name, value }: RangeSeriesValue) => {
    const spoken = addsUp ? `${print(value)} (${shareOf(value)})` : print(value)
    return `${name}: ${spoken}`
  }

  return (
    // Its cells are placed in pixels.
    <div data-keeps-width>
      <TreemapChart
        // Upstream keeps the font it first measured names in, and the words for a cell whose shape stays.
        key={`${font} ${addsUp}`}
        data={data}
        className={className}
        aspectRatio="auto"
        animationDuration={350}
        accessibility={{
          label: t`Treemap chart`,
          summary: t`Cell size shows each value relative to the others.`,
          rowLabel: name,
          // Upstream leaves out what is past 100, and says so in English.
          maxRows: values.length,
          valueLabel: t`Value`,
          formatValue: print,
          // Names a cell, by a patch in vite.config.ts.
          formatRow: cell => speak(cell as RangeSeriesValue),
        }}
      >
        <TreemapCells />
        <TreemapLabels minSize={12} />
        <TreemapTooltip
          content={({ name, value, color }) => (
            <>
              <TooltipHeader>
                <span translate="no">{name}</span>
              </TooltipHeader>
              <TooltipContent
                rows={[
                  { label: t`Value`, color, value: print(value) },
                  ...(addsUp ? [{ label: t`Share of chart`, color, value: shareOf(value) }] : []),
                ]}
              />
            </>
          )}
        />
      </TreemapChart>
    </div>
  )
}
