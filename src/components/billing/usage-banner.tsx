import { t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { trackFeature } from '@/analytics/pug'
import type { GetBillingStatusResponse } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { useCan } from '@/auth/can'
import { isDemoSessionAtom } from '@/auth/demo'
import ProjectLink from '@/components/project-link'
import { dismissedUsageBannerAtom } from '@/data/billing.atoms'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { useBilling } from '@/hooks/use-billing'
import {
  allowanceUsage,
  BANNER_BOX,
  BANNER_TEXT,
  type BannerKind,
  graceDeadline,
  isPastDue,
  type Usage,
  usageBannerKey,
} from '@/lib/billing'
import { formatPercent } from '@/lib/intl'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'

type Alert = { kind: BannerKind; message: ReactNode }

const countClick = (kind: BannerKind) => {
  if (kind === 'names') trackFeature({ featureId: 'billing.own_domain_banner', featureName: 'Own domain banner' })
  else trackFeature({ featureId: 'billing.banner', featureName: 'Usage banner' })
}

// All there is to say, the most pressing first.
const bannerAlerts = (status: GetBillingStatusResponse, usage: Usage | null, orgName: string) => {
  const alerts: Alert[] = []
  if (isPastDue(status)) {
    const graceEndsAt = graceDeadline(status)
    const deadline = graceEndsAt && formatDateTime(graceEndsAt)
    const message = deadline
      ? t`Your last payment failed. Update your payment method by ${deadline} to keep your plan.`
      : t`Your last payment failed. Update your payment method to keep your plan.`
    alerts.push({ kind: 'past_due', message })
  }

  // The others name the org, since the banner shows above every project's pages and they are about the
  // whole org. Nothing is enforced, so the over message says nothing is dropped, or "past your free
  // events" reads as an outage.
  const org = <span translate="no">{orgName}</span>
  if (usage?.tone === 'over') {
    const { used, included } = usage
    alerts.push({
      kind: 'over',
      message: (
        <Trans>
          You're past your <Plural value={included} one="# free event" other="# free events" /> (
          <Plural value={used} other="#" /> so far this period, across every project in {org}). Nothing is being
          dropped.
        </Trans>
      ),
    })
  }
  // Also true of an org that never paid and had its names before they took a plan, so it can't say that one ended.
  if (status.namesWithoutPlan) {
    alerts.push({
      kind: 'names',
      message: (
        <Trans>
          Names on your own domain come with a paid plan, which {org} doesn't have. Yours keep working for now.
        </Trans>
      ),
    })
  }
  if (usage?.tone === 'caution') {
    const { included } = usage
    const share = formatPercent(usage.percent)
    alerts.push({
      kind: 'caution',
      message: (
        <Trans>
          You've used {share} of your <Plural value={included} one="# free event" other="# free events" /> this period,
          across every project in {org}.
        </Trans>
      ),
    })
  }
  return alerts
}

const UsageBanner = () => {
  const isDemo = useAtomValue(isDemoSessionAtom)
  const org = useAtomValue(activeOrgAtom)
  const { status, usedEvents } = useBilling()
  const dismissed = useAtomValue(dismissedUsageBannerAtom)
  const dismiss = useSetAtom(dismissedUsageBannerAtom)
  const can = useCan()

  // Gated on the same permission as the page it links to, or it links into a redirect.
  if (isDemo || !org || !status?.billingEnabled || !can('read', 'billing')) return null

  // One at a time: closing it shows the next.
  const alert = bannerAlerts(status, allowanceUsage(status, usedEvents), org.displayName).find(
    ({ kind }) => !dismissed[org.id]?.includes(usageBannerKey(status, kind)),
  )
  if (!alert) return null

  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-center gap-x-2 border-b px-4 py-1.5 text-center text-xs',
        BANNER_BOX[alert.kind],
      )}
      // Arrives after the RPC, so without this a screen reader never learns a card was declined.
      role="status"
      // Autocapture would otherwise file every click under this org's own usage numbers.
      data-pug-no-capture
    >
      {/* A new one for each, or a page that a browser has translated keeps the words of the one before. */}
      <span key={alert.kind} className={BANNER_TEXT[alert.kind]}>
        {alert.message}
      </span>
      {/* Kept together, or the button drops to a line of its own where the link just fits. */}
      <span className="flex items-center gap-x-2">
        <ProjectLink
          href="/settings/billing"
          onClick={() => countClick(alert.kind)}
          className="font-medium text-link underline-offset-4 hover:underline"
        >
          {alert.kind === 'past_due' ? t`Manage billing →` : t`View plans →`}
        </ProjectLink>
        <button
          type="button"
          onClick={() => dismiss({ orgId: org.id, key: usageBannerKey(status, alert.kind) })}
          aria-label={t`Dismiss`}
          className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </span>
    </div>
  )
}

export default UsageBanner
