import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useSearch } from 'wouter'
import { trackFeature } from '@/analytics/pug'
import { BillingStatus, CheckoutTheme, type PlanOption } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { billingRPCAtom } from '@/api/rpc'
import { Can, useCan } from '@/auth/can'
import BusyLabel from '@/components/busy-label'
import LoadError from '@/components/load-error'
import SectionHeader from '@/components/section-header'
import { Button } from '@/components/ui/button'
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
import { billingSignature, hasLiveSubscription, isPastDue } from '@/lib/billing'
import { toastRPCError } from '@/lib/rpc-error'
import BilledUsage from './billed-usage'
import {
  clearCheckoutPending,
  closeCheckoutOverlay,
  markCheckoutPending,
  openCheckoutOverlay,
  takeCheckoutPending,
} from './checkout'
import CurrentPlan, { CurrentPlanSkeleton } from './current-plan'
import PlanList from './plan-list'
import Usage from './usage'

const PortalButton = ({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) => (
  <Can action="create" resource="billing">
    <Button variant="outline" size="sm" onClick={onClick} disabled={busy} className="shrink-0">
      <BusyLabel busy={busy}>{label}</BusyLabel>
      <ExternalLink />
    </Button>
  </Can>
)

// A denylist: guessing wrong here toasts a failure at someone who just paid.
const FAILED_CHECKOUT_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'expired'])

// No rate reaches this page: they live on the provider's product, which the checkout shows. The note
// is for an org with no subscription, which nothing bills, so it says what a plan would do. A subscriber's
// way to change plan is said in the Plan section.
const plansNote = (subscribed: boolean, canBuy: boolean) => {
  if (subscribed) return undefined
  if (canBuy) return t`With a plan, usage past the free allowance is billed by tier. Rates are shown at checkout.`
  return t`With a plan, usage past the free allowance is billed by tier. Rates are shown at checkout. Only an admin can subscribe.`
}

const Billing = () => {
  const org = useAtomValue(activeOrgAtom)
  const billingRPC = useAtomValue(billingRPCAtom)
  // Resolved, because the stored preference can be 'system', which is not a theme to open in.
  const resolvedTheme = useAtomValue(resolvedThemeAtom)
  const { status, error, unsupported, loaded } = useBilling()
  const reloadBilling = useSetAtom(loadBillingAtom)
  const pollAfterCheckout = useSetAtom(pollBillingAfterCheckoutAtom)
  const confirmWithProvider = useSetAtom(confirmCheckoutAtom)
  const expireBilling = useSetAtom(expireBillingAtom)
  const can = useCan()
  const search = useSearch()

  const [plans, setPlans] = useState<{ items: PlanOption[]; error: string | null } | null>(null)
  const [planAttempt, setPlanAttempt] = useState(0)
  const [checkingOut, setCheckingOut] = useState<string | null>(null)
  const [openingPortal, setOpeningPortal] = useState(false)

  const orgId = org?.id
  // Off on most self-hosted servers, where the tab is the event counts alone.
  const enabled = !!status?.billingEnabled && can('read', 'billing')
  // The catalog goes stale the moment the poll lands a new plan.
  const planKey = billingSignature(status)
  // An unbuyable catalog has nothing to draw. The server lets every role that reads billing see the
  // catalog, and only an admin buy from it.
  const canBrowsePlans = enabled && !!status?.purchasable
  const canBuy = can('create', 'billing')

  // An overlay open at unmount means they left mid-checkout, and a left-set record would toast
  // "still confirming" at someone who never paid.
  useEffect(() => {
    return () => {
      if (closeCheckoutOverlay()) clearCheckoutPending()
    }
  }, [])

  useEffect(() => {
    if (!orgId || !canBrowsePlans) return
    let cancelled = false
    ;(async () => {
      try {
        const resp = await billingRPC.listPlans({ orgId })
        if (!cancelled) setPlans({ items: resp.plans, error: null })
      } catch (err) {
        console.error('listPlans failed:', err)
        if (!cancelled) setPlans({ items: [], error: t`Failed to load plans` })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [orgId, canBrowsePlans, billingRPC, planAttempt, planKey])

  const confirmCheckout = useCallback(
    async (org: string, before: string, sessionId: string) => {
      try {
        if (await confirmWithProvider(sessionId)) return
      } catch (err) {
        // Paid and unplaceable without a person, so "updating shortly" would be false.
        toastRPCError(err, t`We couldn't confirm your payment. Please contact support.`)
        return
      }
      if (!(await pollAfterCheckout({ orgId: org, before })))
        toast.info(t`Still confirming your payment. This page will update shortly.`)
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
      toast.error(t`Your payment did not go through. Your plan is unchanged.`)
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
          toastRPCError(err, t`We couldn't confirm your payment. Please contact support.`)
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
      toastRPCError(err, t`Failed to start checkout`)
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
      toastRPCError(err, t`Failed to open the billing portal`)
    } finally {
      setOpeningPortal(false)
    }
  }

  const subscribed = !!status && hasLiveSubscription(status)
  // Nothing bills an org with no subscription. Tiers sent under a status this build cannot place show
  // anyway, since hiding a billed count is the worse mistake.
  const billed = enabled && (status.status === BillingStatus.ACTIVE || status.tierUsage.length > 0)

  const failed = !!error && !unsupported
  const planSection = (!loaded || failed || enabled) && (
    <section>
      <SectionHeader title={t`Plan`} />
      {!loaded && <CurrentPlanSkeleton />}
      {failed && (
        <LoadError
          message={t`Couldn't load your plan`}
          retry={() => void reloadBilling({ force: true })}
          className={enabled ? 'mb-3' : undefined}
        />
      )}
      {enabled && (
        <CurrentPlan
          status={status}
          canBuy={canBuy}
          portal={
            status.manageable && (
              <PortalButton
                label={isPastDue(status) ? t`Update payment method` : t`Billing portal`}
                busy={openingPortal}
                onClick={handleOpenPortal}
              />
            )
          }
        />
      )}
    </section>
  )

  const planList = () => {
    if (plans === null) {
      return (
        <div role="status" aria-label={t`Loading plans`} className="py-3">
          <Skeleton className="mt-1 h-3 w-20 bg-muted-foreground/15" />
          <Skeleton className="mt-1.5 mb-0.5 h-3 w-64 bg-muted-foreground/15" />
        </div>
      )
    }
    if (plans.error) {
      return (
        <LoadError
          message={plans.error}
          retry={() => {
            setPlans(null)
            setPlanAttempt(n => n + 1)
          }}
        />
      )
    }
    return (
      <>
        <PlanList
          plans={plans.items}
          currentSlug={status?.plan?.slug}
          busySlug={checkingOut}
          readOnly={subscribed || !canBuy}
          onSelect={handleSelectPlan}
        />
        {subscribed && status.manageable && (
          <PortalButton label={t`Change plan in the billing portal`} busy={openingPortal} onClick={handleOpenPortal} />
        )}
      </>
    )
  }

  // Someone who can buy is here to pick a plan, so the list leads instead of trailing the usage.
  const upgradeFirst = canBuy && !subscribed
  // A subscriber's own plan is drawn above, so the list is for them only when it holds another, such as a deal, or
  // couldn't be read.
  const another = !!plans?.items.some(plan => plan.slug !== status?.plan?.slug)
  const unread = plans ? !!plans.error : planAttempt > 0
  const plansSection = canBrowsePlans && (!subscribed || another || unread) && (
    <section>
      <SectionHeader title={t`Plans`} description={plansNote(subscribed, canBuy)} />
      {planList()}
    </section>
  )

  // Usage keeps its place among these whatever billing answers, or it would mount again and ask twice. Another
  // org's starts over, so one's count never stands under the other's name.
  return (
    <div className="space-y-8">
      {planSection}
      {upgradeFirst && plansSection}
      {billed && <BilledUsage status={status} />}
      <Usage key={orgId} />
      {!upgradeFirst && plansSection}
    </div>
  )
}

export default Billing
