import { t } from '@lingui/core/macro'
import { Plural, Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { X } from 'lucide-react'
import type { ReactNode } from 'react'
import { trackFeature } from '@/analytics/pug'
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
  type BannerTone,
  graceDeadline,
  isPastDue,
  type Usage,
  usageBannerKey,
} from '@/lib/billing'
import { formatPercent } from '@/lib/intl'
import { formatDateTime } from '@/lib/timestamp'
import { cn } from '@/lib/utils'

const bannerAlert = (
  pastDue: boolean,
  graceEndsAt: Date | null,
  usage: Usage | null,
  orgName: string,
): { tone: BannerTone; message: ReactNode } | null => {
  if (pastDue) {
    const deadline = graceEndsAt && formatDateTime(graceEndsAt)
    const message = deadline
      ? t`Your last payment failed. Update your payment method by ${deadline} to keep your plan.`
      : t`Your last payment failed. Update your payment method to keep your plan.`
    return { tone: 'past_due', message }
  }
  if (!usage || usage.tone === 'normal') return null
  const { used, included } = usage
  const share = formatPercent(usage.percent)
  const org = <span translate="no">{orgName}</span>
  // Nothing is enforced, so the over message says nothing is dropped, or "past your free events" reads
  // as an outage. Both name the org, since the banner shows above every project's pages and the count
  // is the whole org's.
  if (usage.tone === 'over') {
    return {
      tone: 'over',
      message: (
        <Trans>
          You're past your <Plural value={included} one="# free event" other="# free events" /> (
          <Plural value={used} other="#" /> so far this period, across every project in {org}). Nothing is being
          dropped.
        </Trans>
      ),
    }
  }
  return {
    tone: 'caution',
    message: (
      <Trans>
        You've used {share} of your <Plural value={included} one="# free event" other="# free events" /> this period,
        across every project in {org}.
      </Trans>
    ),
  }
}

const UsageBanner = () => {
  const isDemo = useAtomValue(isDemoSessionAtom)
  const org = useAtomValue(activeOrgAtom)
  const { status, usedEvents } = useBilling()
  const dismissed = useAtomValue(dismissedUsageBannerAtom)
  const dismiss = useSetAtom(dismissedUsageBannerAtom)
  const can = useCan()

  const usage = allowanceUsage(status, usedEvents)
  // Gated on the same permission as the page it links to, or it links into a redirect.
  if (isDemo || !org || !status?.billingEnabled || !can('read', 'billing')) return null

  const pastDue = isPastDue(status)
  const alert = bannerAlert(pastDue, graceDeadline(status), usage, org.displayName)
  if (!alert) return null

  const key = usageBannerKey(status, alert.tone)
  if (dismissed[org.id] === key) return null

  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-center gap-x-2 border-b px-4 py-1.5 text-center text-xs',
        BANNER_BOX[alert.tone],
      )}
      // Arrives after the RPC, so without this a screen reader never learns a card was declined.
      role="status"
      // Autocapture would otherwise file every click under this org's own usage numbers.
      data-pug-no-capture
    >
      <span className={BANNER_TEXT[alert.tone]}>{alert.message}</span>
      <ProjectLink
        href="/settings/billing"
        onClick={() => trackFeature({ featureId: 'billing.banner', featureName: 'Usage banner' })}
        className="font-medium text-link underline-offset-4 hover:underline"
      >
        {pastDue ? t`Manage billing →` : t`View plans →`}
      </ProjectLink>
      <button
        type="button"
        onClick={() => dismiss({ orgId: org.id, key })}
        aria-label={t`Dismiss`}
        className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}

export default UsageBanner
