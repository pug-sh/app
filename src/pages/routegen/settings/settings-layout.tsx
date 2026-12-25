import { t } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import { type ReactNode, useEffect } from 'react'
import { useLocation } from 'wouter'
import { useCan } from '@/auth/can'
import { isDemoSessionAtom } from '@/auth/demo'
import Page from '@/components/layout/page'
import ProjectLink from '@/components/project-link'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { useBilling } from '@/hooks/use-billing'
import { useRouteParams } from '@/lib/route-params'
import { cn } from '@/lib/utils'
import { alertSubscriptionAtom, loadAlertSubscriptionAtom } from './notifications/alerts.atoms'

// A phone shows about three of the tabs, so the open one can be past the edge.
const intoView = (tab: HTMLAnchorElement | null) => tab?.scrollIntoView({ block: 'nearest', inline: 'center' })

const SettingsLayout = ({ children }: { children: ReactNode }) => {
  const [location, navigate] = useLocation()
  const { projectId } = useRouteParams<{ projectId: string }>()
  const isDemo = useAtomValue(isDemoSessionAtom)
  const can = useCan()
  const billing = useBilling()
  const activeProjectId = useAtomValue(activeProjectAtom)?.id
  const alerts = useAtomValue(alertSubscriptionAtom)
  const loadAlerts = useSetAtom(loadAlertSubscriptionAtom)

  // Settings is hidden in the read-only demo: it exposes the shared demo account's email/password
  // and org config. The sidebar entry is dropped (DEMO_HIDDEN_PATHS in sidebar-nav.tsx); this guards a
  // demo visitor who reaches a /settings URL directly (bookmark, typed, or back button).
  useEffect(() => {
    if (isDemo && projectId) navigate(`/p/${projectId}/overview`, { replace: true })
  }, [isDemo, projectId, navigate])

  // On every visit, since the link in an alert email changes the choice too.
  useEffect(() => {
    if (activeProjectId) void loadAlerts()
  }, [activeProjectId, loadAlerts])

  if (isDemo) return null

  // Named while the answer is coming and when it fails, so the label changes only where billing is really off.
  const hasBilling =
    can('read', 'billing') &&
    (!billing.loaded || (!!billing.error && !billing.unsupported) || !!billing.status?.billingEnabled)

  // Active tab comes from the URL segment after /settings/ (source of truth, not state).
  const currentTab = location.match(/\/settings\/([^/]+)/)?.[1]
  // Only where the server sends alert emails, or the tab would offer a choice about nothing. The page that an email's
  // unsubscribe link opens links here, so the tab is there while it is the open one, whatever the answer.
  const hasNotifications = !!alerts?.deliveryEnabled || currentTab === 'notifications'

  // From the project outward: it, the events it sends, its organization, that organization's bill, then you. Tracking
  // health sets nothing, but as a section of Project, where Settings opens, it would run its checks on every visit.
  const tabs = [
    { path: 'project', label: t`Project`, description: t`Name, timezone, goals and API keys for this project` },
    { path: 'tracking-health', label: t`Tracking health`, description: t`Problems in the events this project sends` },
    {
      path: 'organization',
      label: t`Organization`,
      description: can('read', 'domain')
        ? t`Name, domains and SSO for this organization`
        : t`The organization this project belongs to`,
    },
    {
      path: 'billing',
      label: hasBilling ? t`Usage & billing` : t`Usage`,
      description: hasBilling
        ? t`Plan, bill and event usage for this organization`
        : t`Event usage across this organization`,
    },
    { path: 'account', label: t`Account`, description: t`Your account, the same in every organization` },
    { path: 'appearance', label: t`Appearance`, description: t`Theme and colours for you and this project` },
  ]
  // Last, so nothing moves when the answer adds it.
  if (hasNotifications) {
    tabs.push({
      path: 'notifications',
      label: t`Notifications`,
      description: t`Which emails you get about this project`,
    })
  }

  const activeTab = tabs.find(tab => tab.path === currentTab) ?? tabs[0]

  return (
    <Page title={t`Settings`} description={activeTab.description}>
      <div className="max-w-3xl">
        <div className="border-b border-border mb-8">
          <nav className="-mb-px flex gap-6 overflow-x-auto">
            {tabs.map(tab => {
              const isActive = tab.path === activeTab.path
              return (
                <ProjectLink
                  key={tab.path}
                  href={`/settings/${tab.path}`}
                  ref={isActive ? intoView : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'shrink-0 border-b-2 pb-2 text-sm font-medium transition-colors',
                    isActive
                      ? 'border-foreground text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {tab.label}
                </ProjectLink>
              )
            })}
          </nav>
        </div>
        {children}
      </div>
    </Page>
  )
}

export default SettingsLayout
