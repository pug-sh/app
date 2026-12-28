import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { GetBillingStatusResponse } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import HoverSwap from '@/components/hover-swap'
import SectionHeader from '@/components/section-header'
import { useRelativeTime } from '@/hooks/use-relative-time'
import { formatEvents } from '@/lib/billing'
import { formatMoney } from '@/lib/format'
import { formatDateTime, formatLocalDate, tsToDate, validDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { tierRows } from './tier-rows'

// pug sells in USD alone, and the server prices nothing else.
const formatCents = (cents: bigint) => formatMoney(Number(cents) / 100, 'USD')

// Live, since the billing pass states hourly and a tab left open would say "5m ago" for hours. Memoized
// on the message, so the hook's timer is not reset by every render's fresh Date.
const Reported = ({ at }: { at: Timestamp | undefined }) => {
  const asOf = useMemo(() => validDate(tsToDate(at)), [at])
  const relative = useRelativeTime(asOf)
  if (!asOf) return null
  const when = <HoverSwap primary={relative} secondary={formatDateTime(asOf)} />
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      <Trans>Reported {when}</Trans>
    </p>
  )
}

const LABEL = cn('text-xs font-medium text-muted-foreground uppercase tracking-wider')

const TierTable = ({ status }: { status: GetBillingStatusResponse }) => {
  const tiers = status.tierUsage
  // Empty until the period's first statement, which is not a tier at 0. Read off what the server sent:
  // a row can be dropped from what is drawn without anything having gone unreported.
  if (tiers.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <Trans>Nothing reported to the payment provider yet this billing period.</Trans>
      </p>
    )
  }

  const rows = tierRows(tiers)
  const total = rows.reduce((sum, row) => sum + row.events, 0n)
  // Absent when the server has no rates for this subscription: counts alone, never a $0 bill.
  const amount = status.currentPeriodAmountCents
  const fee = status.fixedFeeCents

  return (
    <>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-xs font-medium text-muted-foreground uppercase tracking-wider">
            <th className="pb-2 text-left font-medium">
              <Trans>Tier</Trans>
            </th>
            <th className="pb-2 text-left font-medium">
              <Trans>Range</Trans>
            </th>
            <th className="pb-2 text-right font-medium">
              <Trans>Events</Trans>
            </th>
            {amount !== undefined && (
              <th className="pb-2 text-right font-medium">
                <Trans>Amount</Trans>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr
              key={row.tier}
              className={cn(
                'border-b border-border/50 transition-colors hover:bg-muted/40',
                row.events === 0n && 'text-muted-foreground',
              )}
            >
              <td className="py-2 tabular-nums">{row.tier}</td>
              <td className="py-2 tabular-nums">{row.range}</td>
              <td className="py-2 text-right tabular-nums">{formatEvents(row.events)}</td>
              {amount !== undefined && (
                <td className="py-2 text-right tabular-nums">
                  {row.amountCents === undefined ? '–' : formatCents(row.amountCents)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          {amount !== undefined && fee !== undefined && (
            <tr>
              <td className="pt-2" />
              <td className={cn('pt-2', LABEL)}>
                <Trans>Fixed fee</Trans>
              </td>
              <td className="pt-2" />
              <td className="pt-2 text-right tabular-nums">{formatCents(fee)}</td>
            </tr>
          )}
          <tr>
            <td className="pt-2" />
            <td className={cn('pt-2', LABEL)}>
              <Trans>Total</Trans>
            </td>
            <td className="pt-2 text-right tabular-nums">{formatEvents(total)}</td>
            {amount !== undefined && <td className="pt-2 text-right tabular-nums">{formatCents(amount)}</td>}
          </tr>
        </tfoot>
      </table>
      <Reported at={status.tierUsageAsOf} />
    </>
  )
}

// Each tier's count carries the previous period's late days, so the total can exceed this period's own.
const billedUsageNote = (end: Date | null, ended: boolean) => {
  if (!end) {
    return t`Events past your free allowance in this billing period, as last reported to the payment provider: a running count, not an invoice. Includes any events from the previous period that were counted late.`
  }
  const date = formatLocalDate(end)
  if (ended) {
    return t`Events past your free allowance in the billing period that ended ${date}, as last reported to the payment provider, which has not started the next one yet. Includes any events from the previous period that were counted late.`
  }
  return t`Events past your free allowance in the billing period ending ${date}, as last reported to the payment provider: a running count, not an invoice. Includes any events from the previous period that were counted late.`
}

// What the billing pass last stated to the provider's per-tier meters, priced by the server where it holds the
// rates. The provider bills each tier the most it was told by the period's end, and the last statement may not be
// acknowledged yet, so this is a running count, never an invoice.
const BilledUsage = ({ status }: { status: GetBillingStatusResponse }) => {
  const end = validDate(tsToDate(status.currentPeriodEnd))
  // Nothing is stated past a period's end, so until the provider starts the next one this count is final.
  const ended = !!end && end <= new Date()
  const amount = status.currentPeriodAmountCents
  return (
    <section>
      <SectionHeader title={t`Billed usage`} description={billedUsageNote(end, ended)} />
      {amount !== undefined && (
        <div className="mb-4 text-2xl tabular-nums">
          <span>{formatCents(amount)}</span>
          <span className="ml-2 text-sm text-muted-foreground">{ended ? t`before tax` : t`so far, before tax`}</span>
        </div>
      )}
      <TierTable status={status} />
    </section>
  )
}

export default BilledUsage
