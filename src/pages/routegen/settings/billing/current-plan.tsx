import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import type { ReactNode } from 'react'
import { BillingStatus, type GetBillingStatusResponse } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import StatusLabel from '@/components/status-label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  allowanceApplies,
  graceDeadline,
  hasLiveSubscription,
  isPastDue,
  retentionLabel,
  statusLabel,
  subStatusLabel,
} from '@/lib/billing'
import { formatDateTime, formatLocalDate, formatUTCDate, tsToDate, validDate } from '@/lib/timestamp'

// `currentPeriodEnd` ends the provider's billing period, over which a subscriber's allowance is spent;
// `periodEnd` ends the usage period, the allowance's turnover only for an org with no subscription.
// Only the second is a UTC boundary, hence two formatters. Takes the status so the two cannot be passed
// the wrong way.
const periodLine = (status: GetBillingStatusResponse, now = new Date()) => {
  const at = (ts: Timestamp | undefined) => validDate(tsToDate(ts))
  const billingEnd = at(status.currentPeriodEnd)
  if (billingEnd) {
    const date = formatLocalDate(billingEnd)
    // Neither is a renewal to promise: past its end the provider has not renewed yet (it renews about
    // an hour late, and holds a renewal that never got paid), and a failed card may not renew at all.
    if (billingEnd <= now) return t`Billing period ended ${date}`
    if (isPastDue(status)) return t`Billing period ends ${date}`
    return t`Renews ${date}`
  }
  const periodEnd = at(status.periodEnd)
  if (!periodEnd || !allowanceApplies(status)) return ''
  const date = formatUTCDate(periodEnd)
  return t`Free allowance resets ${date}`
}

export const CurrentPlanSkeleton = () => (
  <div role="status" aria-label={t`Loading your plan`}>
    <Skeleton className="mt-3 h-3 w-16 bg-muted-foreground/15" />
    <Skeleton className="mt-2.5 h-3 w-44 bg-muted-foreground/15" />
    <Skeleton className="mt-2 h-3 w-64 bg-muted-foreground/15" />
  </div>
)

// Checkout and the portal are admin-only, so anyone else is told who can use them.
const portalNote = (status: GetBillingStatusResponse, canBuy: boolean) => {
  const subscribed = hasLiveSubscription(status)
  if (subscribed && !canBuy) return t`An admin can change or cancel the plan in the billing portal.`
  if (!status.manageable || !canBuy) return ''
  if (subscribed) return t`Change or cancel your plan, update your card and get invoices in the billing portal.`
  return t`Get past invoices and update your card in the billing portal.`
}

const pastDueNote = (graceEndsAt: Date | null) => {
  if (!graceEndsAt) {
    return t`We couldn't charge your card. Nothing has changed about your plan or your free allowance. Update your payment method to avoid an interruption.`
  }
  const deadline = formatDateTime(graceEndsAt)
  return t`We couldn't charge your card. Nothing has changed about your plan or your free allowance. Update your payment method by ${deadline} to avoid an interruption.`
}

const CurrentPlan = ({
  status,
  canBuy,
  portal,
}: {
  status: GetBillingStatusResponse
  canBuy: boolean
  portal: ReactNode
}) => {
  const period = periodLine(status)
  const note = portalNote(status, canBuy)
  // The free plan is named after its own state, so the label would repeat the plan name.
  const stateLabel = status.status === BillingStatus.FREE ? '' : statusLabel(status.status)
  const stateTone = status.status === BillingStatus.ACTIVE ? 'positive' : 'neutral'
  const pastDue = isPastDue(status)

  return (
    <>
      <div className="flex flex-col items-start justify-between gap-x-8 gap-y-3 sm:flex-row">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-medium">{status.plan?.displayName}</span>
            {/* One state: a green Active beside the failed payment would contradict it. */}
            {pastDue && <StatusLabel tone="negative">{subStatusLabel(status.subscriptionStatus)}</StatusLabel>}
            {!pastDue && stateLabel && <StatusLabel tone={stateTone}>{stateLabel}</StatusLabel>}
          </div>
          {period && <p className="mt-1 text-xs text-muted-foreground">{period}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            {/* Absent is NO allowance, from a plan the server no longer knows, so it says nothing: "0 free
                events" is the one reading it must never get. */}
            {status.includedEvents !== undefined && (
              <>
                <span>
                  {plural(Number(status.includedEvents), {
                    one: '# free event each month',
                    other: '# free events each month',
                  })}
                </span>
                {' · '}
              </>
            )}
            {/* Absent is NO BOUND, not zero. Nothing deletes on this number today, so it promises rather
                than warns. */}
            <span>
              {status.retentionDays === undefined ? t`Unlimited event history` : retentionLabel(status.retentionDays)}
            </span>
          </p>
          {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
        </div>
        {portal}
      </div>
      {pastDue && <p className="mt-3 text-xs text-negative">{pastDueNote(graceDeadline(status))}</p>}
    </>
  )
}

export default CurrentPlan
