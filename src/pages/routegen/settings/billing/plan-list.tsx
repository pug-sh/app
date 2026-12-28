import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Loader2 } from 'lucide-react'
import type { PlanOption } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { Button } from '@/components/ui/button'
import { retentionLabel } from '@/lib/billing'

// Absent is a deal, whose terms are its own once bought, never an allowance of 0.
const allowanceLabel = (plan: PlanOption) => {
  if (plan.includedEvents === undefined) return t`Terms agreed with us`
  return plural(Number(plan.includedEvents), { one: '# free event / month', other: '# free events / month' })
}

// Absent is a deal's, never 0 days, so the row ends at the allowance label.
const detailLabel = (plan: PlanOption) => {
  if (plan.retentionDays === undefined) return allowanceLabel(plan)
  return `${allowanceLabel(plan)} · ${retentionLabel(plan.retentionDays)}`
}

const subscribeLabel = ({ displayName: name }: PlanOption) => t`Subscribe to ${name}`

const PlanList = ({
  plans,
  currentSlug,
  busySlug,
  readOnly,
  onSelect,
}: {
  plans: PlanOption[]
  currentSlug: string | undefined
  busySlug: string | null
  readOnly: boolean
  onSelect: (plan: PlanOption) => void
}) => {
  // `purchasable` is the server's "would a checkout open"; the rest is this page's.
  const isSelectable = (plan: PlanOption) => !readOnly && plan.slug !== currentSlug && plan.purchasable
  // Reserved only when some row can fill it, or every row ends in a blank gutter.
  const anySelectable = plans.some(isSelectable)

  return (
    <div>
      {plans.map(plan => (
        <div key={plan.slug} className="flex items-center gap-4 border-b border-border/50 py-3 last:border-b-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{plan.displayName}</span>
              {plan.slug === currentSlug && (
                <>
                  <Check className="size-3.5 text-positive" />
                  <span className="sr-only">
                    <Trans>Current</Trans>
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{detailLabel(plan)}</p>
          </div>
          {anySelectable && (
            <div className="w-24 shrink-0 text-right">
              {isSelectable(plan) && (
                // The spinner replaces the only text and is aria-hidden, so the name goes with it.
                <Button
                  size="sm"
                  className="min-w-20"
                  aria-label={subscribeLabel(plan)}
                  aria-busy={busySlug === plan.slug}
                  disabled={!!busySlug}
                  onClick={() => onSelect(plan)}
                >
                  {busySlug === plan.slug ? <Loader2 className="size-3.5 animate-spin" /> : t`Subscribe`}
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

export default PlanList
