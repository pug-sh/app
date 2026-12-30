import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { breakable } from '@/components/breakable'
import { type TimingRow, timingNumbers } from '../funnel-timing'
import { WORD_BREAKS } from './name-lines'

export const FunnelTimingTable = ({
  rows,
  caption,
  hasBreakdown,
  short,
}: {
  rows: TimingRow[]
  caption: ReactNode
  hasBreakdown: boolean
  short: boolean
}) => (
  <div className="overflow-x-auto">
    <table className="w-full text-left text-xs">
      <caption className="pb-2 text-left font-medium">{caption}</caption>
      <thead className="text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 pr-2 font-medium">
            {hasBreakdown ? <Trans>Group</Trans> : <Trans>Transition</Trans>}
          </th>
          {timingNumbers(rows[0], { short }).map(({ label }) => (
            // Without break-keep, Chinese would break between two letters.
            <th key={label} scope="col" className="px-2 py-1 text-right font-medium break-keep last:pr-0">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(row => (
          <tr key={row.label} className="border-t border-border/50">
            <th scope="row" translate="no" className="min-w-28 py-1.5 pr-2 font-normal [overflow-wrap:anywhere]">
              {breakable(row.label, WORD_BREAKS)}
            </th>
            {timingNumbers(row, { short }).map(({ label, value }) => (
              <td key={label} className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums last:pr-0">
                {value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)
