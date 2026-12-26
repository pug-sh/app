import { Trans } from '@lingui/react/macro'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SeriesColor } from '@/lib/event-colors'
import { cn } from '@/lib/utils'
import { formatValues, type ValueFormat } from '../value-format'
import { formatTooltipDate } from './helpers'
import type { ChartPoint } from './types'

export const DataTable = ({
  data,
  seriesNames,
  seriesColors,
  granularity,
  timeZone,
  valueFormat,
  compact = false,
}: {
  data: ChartPoint[]
  seriesNames: string[]
  seriesColors: SeriesColor[]
  granularity: Granularity
  timeZone: string
  valueFormat?: ValueFormat
  // Scrolls within its tile, whatever height that has.
  compact?: boolean
}) => {
  if (data.length === 0) return null
  const columns = data[0].values.map((_, si) =>
    formatValues(
      data.map(point => point.values[si]),
      valueFormat,
      'full',
    ),
  )
  return (
    <div className={cn('overflow-y-auto', compact ? 'mt-4 max-h-[calc(100%-1rem)]' : 'mt-4 max-h-64')}>
      <table className="w-full">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="py-2 pr-2 text-left font-medium sticky top-0 bg-background">
              <Trans>Date</Trans>
            </th>
            {seriesNames.map((name, i) => (
              <th key={i} className="py-2 pr-2 text-right font-medium sticky top-0 bg-background">
                <span className="flex items-center gap-1.5 justify-end">
                  <span className="w-2 h-2 rounded-full" style={{ background: seriesColors[i]?.dot }} />
                  <span translate="no">{name}</span>
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((d, i) => (
            <tr key={i} className="border-b border-border/50 transition-colors hover:bg-muted/40">
              <td className="whitespace-nowrap py-2 pr-2 text-xs text-muted-foreground">
                {formatTooltipDate(d.date, granularity, timeZone)}
              </td>
              {columns.map((column, si) => (
                <td key={si} className="py-2 pr-2 text-right text-sm tabular-nums">
                  {column[i]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
