import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue } from 'jotai'
import { Link } from 'wouter'
import { trackFeature } from '@/analytics/pug'
import { useCan } from '@/auth/can'
import { isDemoSessionAtom } from '@/auth/demo'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar'
import { activeOrgAtom } from '@/data/workspace.atoms'
import { useBilling } from '@/hooks/use-billing'
import { allowanceUsage, TONE_FILL, TONE_TEXT } from '@/lib/billing'
import { compactNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

const UsageMeter = ({ href }: { href: string }) => {
  const { setOpenMobile } = useSidebar()
  const isDemo = useAtomValue(isDemoSessionAtom)
  const org = useAtomValue(activeOrgAtom)
  const { status, usedEvents } = useBilling()
  const can = useCan()
  const usage = allowanceUsage(status, usedEvents)

  // Gated on the same permission as the page it links to, or it links into a redirect.
  if (isDemo || !org || !status?.billingEnabled || !usage || !can('read', 'billing')) return null

  const { used, included } = usage
  const orgName = org.displayName
  // The count is the whole org's, but the meter sits under the open project's nav, where a bare
  // "Events" reads as that project's.
  const label = t`${plural(used, { other: '#' })} of ${plural(included, { one: '# free event', other: '# free events' })} this period, across every project in ${orgName}`

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          size="lg"
          render={<Link href={href} />}
          // Collapsed, the only span carrying text is display:none, so the link needs its own name.
          aria-label={label}
          // Portals to document.body, out of reach of the marker on the button below.
          tooltip={{ children: label, render: <div data-pug-no-capture /> }}
          className="group-data-[collapsible=icon]:justify-center"
          // Autocapture would otherwise file every click under this org's own usage numbers.
          data-pug-no-capture
          onClick={() => {
            // On mobile the sidebar is a sheet, so committing a page dismisses it.
            setOpenMobile(false)
            trackFeature({ featureId: 'billing.meter', featureName: 'Sidebar usage meter' })
          }}
        >
          <span className="flex size-4 shrink-0 items-center justify-center">
            <span className={cn('size-2 rounded-full', TONE_FILL[usage.tone])} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1.5 group-data-[collapsible=icon]:hidden">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Trans>Org events</Trans>
              </span>
              <span className={cn('text-xs tabular-nums', TONE_TEXT[usage.tone])}>
                {compactNumber(used)} / {compactNumber(included)}
              </span>
            </span>
            <span
              className="h-1 w-full overflow-hidden rounded-full bg-sidebar-accent"
              role="progressbar"
              aria-label={t`Free events used this period`}
              aria-valuenow={usage.percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <span
                className={cn('block h-full rounded-full', TONE_FILL[usage.tone])}
                style={{ width: `${usage.percent}%` }}
              />
            </span>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

export default UsageMeter
