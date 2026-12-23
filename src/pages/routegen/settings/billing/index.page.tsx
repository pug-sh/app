import type { Timestamp } from '@bufbuild/protobuf/wkt'
import { useAtomValue, useSetAtom } from 'jotai'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useLocation, useSearch } from 'wouter'
import { trackFeature } from '@/analytics/pug'
import {
  BillingStatus,
  CheckoutTheme,
  type GetBillingStatusResponse,
  type PlanOption,
} from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { billingRPCAtom, usageRPCAtom } from '@/api/rpc'
import { Can, useCan } from '@/auth/can'
import PendingFigure from '@/components/pending-figure'
import SectionHeader from '@/components/section-header'
import StatusLabel from '@/components/status-label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  confirmCheckoutAtom,
  expireBillingAtom,
  loadBillingAtom,
  pollBillingAfterCheckoutAtom,
} from '@/data/billing.atoms'
import { resolvedThemeAtom } from '@/data/theme.atoms'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { useBilling } from '@/hooks/use-billing'
import { affiliateReferral } from '@/lib/affiliate'
import {
  allowanceApplies,
  allowanceUsage,
  billingSignature,
  formatEvents,
  graceDeadline,
  hasLiveSubscription,
  isPastDue,
  retentionLabel,
  statusLabel,
  subStatusLabel,
  TONE_FILL,
} from '@/lib/billing'
import { useRouteParams } from '@/lib/route-params'
import { toastRPCError } from '@/lib/rpc-error'
import { formatDateTime, formatLocalDate, formatUTCDate, toProtoTimeRange, tsToDate, validDate } from '@/lib/timestamp'
import { cn } from '@/lib/utils'
import { billingWindow, formatPeriod, windowEvents } from '../usage/usage-helpers'
import BilledUsage from './billed-usage'
import {
  clearCheckoutPending,
  closeCheckoutOverlay,
  markCheckoutPending,
  openCheckoutOverlay,
  takeCheckoutPending,
} from './checkout'
import PlanList from './plan-list'

// Not muted: "we couldn't load this" must not read as "you have none".
const ListError = ({ message, onRetry }: { message: string; onRetry: () => void }) => (
  <p className="text-sm text-negative">
    {message}{' '}
    <button type="button" onClick={onRetry} className="text-link underline-offset-4 hover:underline">
      Try again
    </button>
  </p>
)

const PortalButton = ({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) => (
  <Can action="create" resource="billing">
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="mt-3 inline-flex items-center gap-1.5 text-sm text-link underline-offset-4 hover:underline disabled:opacity-50"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ExternalLink className="size-3.5" />}
      {label}
    </button>
  </Can>
)

// Absent is NO allowance, from a plan the server no longer knows, so it says nothing: "0 free
// events" is the one reading it must never get.
const AllowanceNote = ({ includedEvents }: { includedEvents: bigint | undefined }) => {
  if (includedEvents === undefined) return null
  return (
    <p className="mt-1 text-xs text-muted-foreground">{`${formatEvents(includedEvents)} free events each month`}</p>
  )
}

// Absent is NO BOUND, not zero. Nothing deletes on this number today, so it promises rather than
// warns.
const RetentionNote = ({ retentionDays }: { retentionDays: bigint | undefined }) => (
  <p className="mt-1 text-xs text-muted-foreground">
    {retentionDays === undefined ? 'Unlimited event history' : retentionLabel(retentionDays)}
  </p>
)

// `currentPeriodEnd` ends the provider's billing period, over which a subscriber's allowance is spent;
// `periodEnd` ends the usage period, the allowance's turnover only for an org with no subscription.
// Only the second is a UTC boundary, hence two formatters. Takes the status so the two cannot be passed
// the wrong way.
const periodLine = (status: GetBillingStatusResponse, now = new Date()) => {
  const at = (ts: Timestamp | undefined) => validDate(tsToDate(ts))
  const billingEnd = at(status.currentPeriodEnd)
  if (billingEnd) {
    // Neither is a renewal to promise: past its end the provider has not renewed yet (it renews about
    // an hour late, and holds a renewal that never got paid), and a failed card may not renew at all.
    if (billingEnd <= now) return `Billing period ended ${formatLocalDate(billingEnd)}`
    if (isPastDue(status)) return `Billing period ends ${formatLocalDate(billingEnd)}`
    return `Renews ${formatLocalDate(billingEnd)}`
  }
  const periodEnd = at(status.periodEnd)
  if (periodEnd && allowanceApplies(status)) return `Free allowance resets ${formatUTCDate(periodEnd)}`
  return ''
}

// Must date the days the figure counts: a live subscriber's billing period, anyone else's usage period.
const countedPeriodNote = (status: GetBillingStatusResponse) => {
  const billing = billingWindow(status)
  const start = billing ? billing.from : validDate(tsToDate(status.periodStart))
  const end = billing ? billing.to : validDate(tsToDate(status.periodEnd))
  if (!start || !end) return 'Across every project in this organization.'
  return `${formatPeriod(start, end)} (UTC), across every project in this organization.`
}

type Count = { usedEvents: number | null; meterError: boolean }

const periodKey = (orgId: string, period: { from: Date; to: Date }) =>
  `${orgId}:${period.from.getTime()}:${period.to.getTime()}`

// A live subscriber's figure is this page's own count of their billing period, null until it lands; keyed, so
// another org's or an older period's never stands in for it.
const shownCount = (
  status: GetBillingStatusResponse,
  orgId: string | undefined,
  own: (Count & { key: string }) | null,
  shared: Count,
) => {
  const period = billingWindow(status)
  if (!period || !orgId) return shared
  return own?.key === periodKey(orgId, period) ? own : null
}

const CountFigure = ({ count }: { count: Count | null }) => {
  if (!count) return <PendingFigure />
  if (count.usedEvents === null) {
    return <span className="text-muted-foreground">{count.meterError ? 'Count unavailable' : 'Not measured yet'}</span>
  }
  return <>{formatEvents(count.usedEvents)}</>
}

// A denylist: guessing wrong here toasts a failure at someone who just paid.
const FAILED_CHECKOUT_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'expired'])

// No rate reaches this page: they live on the provider's product, which the checkout shows. The note
// is for an org with no subscription, which nothing bills, so it says what a plan would do.
const PLANS_NOTE = 'With a plan, usage past the free allowance is billed by tier. Rates are shown at checkout.'

// Checkout and the portal are admin-only, so anyone else is told who can use them.
const plansNote = (subscribed: boolean, canBuy: boolean) => {
  if (subscribed && canBuy) return 'Change or cancel your plan in the billing portal.'
  if (subscribed) return 'An admin can change or cancel the plan in the billing portal.'
  if (canBuy) return PLANS_NOTE
  return `${PLANS_NOTE} Only an admin can subscribe.`
}

const Billing = () => {
  const org = useAtomValue(activeOrgAtom)
  const billingRPC = useAtomValue(billingRPCAtom)
  const usageRPC = useAtomValue(usageRPCAtom)
  // Resolved, because the stored preference can be 'system', which is not a theme to open in.
  const resolvedTheme = useAtomValue(resolvedThemeAtom)
  const { status, usedEvents, meterError, error, unsupported, loaded } = useBilling()
  const reloadBilling = useSetAtom(loadBillingAtom)
  const pollAfterCheckout = useSetAtom(pollBillingAfterCheckoutAtom)
  const confirmWithProvider = useSetAtom(confirmCheckoutAtom)
  const expireBilling = useSetAtom(expireBillingAtom)
  const can = useCan()
  const { projectId } = useRouteParams<{ projectId: string }>()
  const [, navigate] = useLocation()
  const search = useSearch()

  const [plans, setPlans] = useState<{ items: PlanOption[]; error: string | null } | null>(null)
  const [planAttempt, setPlanAttempt] = useState(0)
  const [checkingOut, setCheckingOut] = useState<string | null>(null)
  const [openingPortal, setOpeningPortal] = useState(false)
  const [periodCount, setPeriodCount] = useState<(Count & { key: string }) | null>(null)

  const orgId = org?.id
  const enabled = !!status?.billingEnabled
  const canReadBilling = can('read', 'billing')
  // The catalog goes stale the moment the poll lands a new plan.
  const planKey = billingSignature(status)
  // An unbuyable catalog has nothing to draw. The server lets every role that reads billing see the
  // catalog, and only an admin buy from it.
  const canBrowsePlans = !!status?.purchasable && canReadBilling
  const canBuy = can('create', 'billing')

  // Billing off, no billing service, or a role that cannot read it. Any other failure retries below.
  useEffect(() => {
    if (!loaded || !projectId || (error && !unsupported)) return
    if (!enabled || unsupported || !canReadBilling) navigate(`/p/${projectId}/settings/general`, { replace: true })
  }, [loaded, error, unsupported, enabled, canReadBilling, projectId, navigate])

  // An overlay open at unmount means they left mid-checkout, and a left-set record would toast
  // "still confirming" at someone who never paid.
  useEffect(() => {
    return () => {
      if (closeCheckoutOverlay()) clearCheckoutPending()
    }
  }, [])

  useEffect(() => {
    if (!orgId || !enabled || !canBrowsePlans) return
    let cancelled = false
    ;(async () => {
      try {
        const resp = await billingRPC.listPlans({ orgId })
        if (!cancelled) setPlans({ items: resp.plans, error: null })
      } catch (err) {
        console.error('listPlans failed:', err)
        if (!cancelled) setPlans({ items: [], error: 'Failed to load plans' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, enabled, canBrowsePlans, billingRPC, planAttempt, planKey])

  // Asked here, not in the shared billing load: only this page shows it, and there every page would wait on it.
  useEffect(() => {
    const period = billingWindow(status)
    if (!orgId || !period || !canReadBilling) return
    const key = periodKey(orgId, period)
    let cancelled = false
    ;(async () => {
      try {
        const usage = await usageRPC.getUsage({ orgId, range: toProtoTimeRange(period) })
        const counted = windowEvents(usage, period)
        if (counted.meterError) {
          console.error('getUsage returned days the billing period cannot be summed from:', {
            orgId,
            period,
            rows: usage.daily.length,
          })
        }
        if (!cancelled) setPeriodCount({ key, ...counted })
      } catch (err) {
        console.error('getUsage failed for the billing period:', err)
        if (!cancelled) setPeriodCount({ key, usedEvents: null, meterError: true })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, status, canReadBilling, usageRPC])

  const confirmCheckout = useCallback(
    async (org: string, before: string, sessionId: string) => {
      try {
        if (await confirmWithProvider(sessionId)) return
      } catch (err) {
        // Paid and unplaceable without a person, so "updating shortly" would be false.
        toastRPCError(err, "We couldn't confirm your payment. Please contact support.")
        return
      }
      if (!(await pollAfterCheckout({ orgId: org, before })))
        toast.info('Still confirming your payment. This page will update shortly.')
    },
    [confirmWithProvider, pollAfterCheckout],
  )

  // The provider states the outcome in the query it returns with; unread, a declined card polls for
  // 17.5s and is then told it is still confirming.
  useEffect(() => {
    // Both halves below are answered against the org, absent on the first render.
    if (!orgId) return
    const pending = takeCheckoutPending()
    if (pending === null) return
    // Another tab moved the org while this one was away, so confirming would send the wrong id. Put
    // it back and switching to the org that started it still confirms.
    if (pending.orgId && pending.orgId !== orgId) {
      markCheckoutPending(pending)
      return
    }
    const outcome = new URLSearchParams(search).get('status')?.toLowerCase()
    if (outcome && FAILED_CHECKOUT_STATUSES.has(outcome)) {
      toast.error('Your payment did not go through. Your plan is unchanged.')
      return
    }
    confirmCheckout(orgId, pending.signature, pending.sessionId)
  }, [confirmCheckout, search, orgId])

  const handleSelectPlan = async (plan: PlanOption) => {
    if (!orgId || planKey === null) return
    setCheckingOut(plan.slug)
    try {
      const theme = resolvedTheme === 'dark' ? CheckoutTheme.DARK : CheckoutTheme.LIGHT
      const resp = await billingRPC.createCheckoutSession({
        orgId,
        planSlug: plan.slug,
        theme,
        affiliateReferral: affiliateReferral(),
      })
      trackFeature({ featureId: 'billing.checkout_started', featureName: 'Start checkout' })
      markCheckoutPending({ orgId, signature: planKey, sessionId: resp.sessionId })
      const outcome = await openCheckoutOverlay(resp.checkoutUrl)
      if (outcome.status === 'failed') {
        clearCheckoutPending()
        toast.error(outcome.message)
      } else if (outcome.status === 'closed') {
        // A charge can settle before the overlay reports itself closed, so ask before discarding it.
        // Not the full confirm: polling would promise an update to someone who just dismissed it.
        try {
          await confirmWithProvider(resp.sessionId)
        } catch (err) {
          toastRPCError(err, "We couldn't confirm your payment. Please contact support.")
        }
        clearCheckoutPending()
      } else if (outcome.status === 'redirect') {
        await confirmCheckout(orgId, planKey, resp.sessionId)
        // Cleared after, so if the provider's navigation wins the race the record survives and the
        // return path confirms there instead.
        clearCheckoutPending()
      }
    } catch (err) {
      clearCheckoutPending()
      toastRPCError(err, 'Failed to start checkout')
    } finally {
      setCheckingOut(null)
    }
  }

  const handleOpenPortal = async () => {
    if (!orgId) return
    setOpeningPortal(true)
    try {
      const resp = await billingRPC.createPortalSession({ orgId })
      trackFeature({ featureId: 'billing.portal_opened', featureName: 'Open billing portal' })
      // The plan can change there, so the return to this tab asks again instead of reading the cache.
      expireBilling()
      // noopener/noreferrer return null even on success, which a blocked popup also does; sever the
      // opener by hand instead.
      const tab = window.open(resp.portalUrl, '_blank')
      if (tab) tab.opener = null
      else window.location.href = resp.portalUrl
    } catch (err) {
      toastRPCError(err, 'Failed to open the billing portal')
    } finally {
      setOpeningPortal(false)
    }
  }

  if (!loaded) {
    return (
      <div role="status" aria-label="Loading billing" className="max-w-2xl">
        <SectionHeader title="Plan" />
        <Skeleton className="mt-3 h-3 w-16 bg-muted-foreground/15" />
        <Skeleton className="mt-2.5 h-3 w-44 bg-muted-foreground/15" />
        <Skeleton className="mt-2 h-3 w-40 bg-muted-foreground/15" />
        <Skeleton className="mt-2 h-3 w-32 bg-muted-foreground/15" />
      </div>
    )
  }
  // Not reported: the effect above is already redirecting, and the retry could only fail the same.
  if (error && !unsupported) {
    return (
      <div className="max-w-2xl">
        <p className="text-sm text-negative">{error}</p>
        <button
          type="button"
          onClick={() => reloadBilling({ force: true })}
          className="mt-2 text-sm text-link underline-offset-4 hover:underline"
        >
          Try again
        </button>
      </div>
    )
  }
  // Not a placeholder, which would read as still loading; the effect above is already redirecting.
  if (!status?.billingEnabled || !canReadBilling) return null

  const usage = allowanceUsage(status, usedEvents)
  const count = shownCount(status, orgId, periodCount, { usedEvents, meterError })
  const period = periodLine(status)
  // The free plan is named after its own state, so the label would repeat the plan name.
  const planStatus = statusLabel(status.status)
  const stateLabel = planStatus === status.plan?.displayName ? '' : planStatus
  const stateTone = status.status === BillingStatus.ACTIVE ? 'positive' : 'neutral'
  const pastDue = isPastDue(status)
  const graceEndsAt = graceDeadline(status)
  const liveSubscription = hasLiveSubscription(status)
  // Nothing bills an org with no subscription. Tiers sent under a status this build cannot place show
  // anyway, since hiding a billed count is the worse mistake.
  const showBilledUsage = status.status === BillingStatus.ACTIVE || status.tierUsage.length > 0

  // Someone who can buy is here to pick a plan, so the list leads instead of trailing the usage.
  const upgradeFirst = canBuy && !liveSubscription
  const plansSection = canBrowsePlans && (
    <section>
      <SectionHeader title="Plans" description={plansNote(liveSubscription, canBuy)} />
      {plans === null ? (
        <div role="status" aria-label="Loading plans" className="py-3">
          <Skeleton className="mt-1 h-3 w-20 bg-muted-foreground/15" />
          <Skeleton className="mt-1.5 mb-0.5 h-3 w-64 bg-muted-foreground/15" />
        </div>
      ) : plans.error ? (
        <ListError
          message={plans.error}
          onRetry={() => {
            setPlans(null)
            setPlanAttempt(n => n + 1)
          }}
        />
      ) : (
        <>
          <PlanList
            plans={plans.items}
            currentSlug={status.plan?.slug}
            busySlug={checkingOut}
            readOnly={liveSubscription || !canBuy}
            onSelect={handleSelectPlan}
          />
          {liveSubscription && status.manageable && (
            <PortalButton label="Change plan in the billing portal" busy={openingPortal} onClick={handleOpenPortal} />
          )}
        </>
      )}
    </section>
  )

  return (
    <div className="max-w-2xl space-y-8">
      <section>
        <SectionHeader title="Plan" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-sm font-medium">{status.plan?.displayName}</span>
          {/* One state: a green Active beside the failed payment would contradict it. */}
          {pastDue && <StatusLabel tone="negative">{subStatusLabel(status.subscriptionStatus)}</StatusLabel>}
          {!pastDue && stateLabel && <StatusLabel tone={stateTone}>{stateLabel}</StatusLabel>}
        </div>
        {period && <p className="mt-1 text-xs text-muted-foreground">{period}</p>}
        <AllowanceNote includedEvents={status.includedEvents} />
        <RetentionNote retentionDays={status.retentionDays} />
        {pastDue && (
          <p className="mt-2 text-xs text-negative">
            We couldn't charge your card. Nothing has changed about your plan or your free allowance. Update your
            payment method{graceEndsAt && ` by ${formatDateTime(graceEndsAt)}`} to avoid an interruption.
          </p>
        )}

        {status.manageable && (
          <PortalButton label="Manage payment method and invoices" busy={openingPortal} onClick={handleOpenPortal} />
        )}
      </section>

      {upgradeFirst && plansSection}

      <section>
        <SectionHeader title="Events this period" description={countedPeriodNote(status)} />
        <div className="text-2xl tabular-nums">
          <CountFigure count={count} />
          {usage && <span className="text-muted-foreground"> / {formatEvents(usage.included)}</span>}
          {typeof count?.usedEvents === 'number' && <span className="ml-2 text-sm text-muted-foreground">events</span>}
        </div>
        {usage && (
          <div
            className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Free events used this period"
            aria-valuenow={usage.percent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={cn('h-full rounded-full', TONE_FILL[usage.tone])} style={{ width: `${usage.percent}%` }} />
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Counted in UTC and refreshed periodically, so this can lag the events page by up to an hour.
        </p>
        {usage?.tone === 'over' && (
          <p className="mt-1 text-xs text-negative">
            You're past this period's free allowance. Nothing is being dropped: every event is still collected.
          </p>
        )}
      </section>

      {showBilledUsage && <BilledUsage status={status} />}

      {!upgradeFirst && plansSection}
    </div>
  )
}

export default Billing
