import { useAtomValue } from 'jotai'
import { type ReactNode, useEffect } from 'react'
import { useLocation } from 'wouter'
import { useCan } from '@/auth/can'
import { isDemoSessionAtom } from '@/auth/demo'
import Page from '@/components/layout/page'
import ProjectLink from '@/components/project-link'
import { useBilling } from '@/hooks/use-billing'
import { useRouteParams } from '@/lib/route-params'
import { cn } from '@/lib/utils'

// A phone shows about three of the tabs, so the open one can be past the edge.
const intoView = (tab: HTMLAnchorElement | null) => tab?.scrollIntoView({ block: 'nearest', inline: 'center' })

const SettingsLayout = ({ children }: { children: ReactNode }) => {
  const [location, navigate] = useLocation()
  const { projectId } = useRouteParams<{ projectId: string }>()
  const isDemo = useAtomValue(isDemoSessionAtom)
  const can = useCan()
  const billing = useBilling()

  // Settings is hidden in the read-only demo: it exposes the shared demo account's email/password
  // and org config. The sidebar entry is dropped (DEMO_HIDDEN_PATHS in sidebar-nav.tsx); this guards a
  // demo visitor who reaches a /settings URL directly (bookmark, typed, or back button).
  useEffect(() => {
    if (isDemo && projectId) navigate(`/p/${projectId}/overview`, { replace: true })
  }, [isDemo, projectId, navigate])

  if (isDemo) return null

  // Named while the answer is coming and when it fails, so the label changes only where billing is really off.
  const hasBilling =
    can('read', 'billing') &&
    (!billing.loaded || (!!billing.error && !billing.unsupported) || !!billing.status?.billingEnabled)

  // From the project outward: it, the events it sends, its organization, that organization's bill, then you. Tracking
  // health sets nothing, but as a section of Project, where Settings opens, it would run its checks on every visit.
  const tabs = [
    { path: 'project', label: 'Project', description: 'Name, timezone and API keys for this project' },
    { path: 'tracking-health', label: 'Tracking health', description: 'Problems in the events this project sends' },
    {
      path: 'organization',
      label: 'Organization',
      description: can('read', 'domain')
        ? 'Name, domains and SSO for this organization'
        : 'The organization this project belongs to',
    },
    {
      path: 'billing',
      label: hasBilling ? 'Usage & billing' : 'Usage',
      description: hasBilling
        ? 'Plan, bill and event usage for this organization'
        : 'Event usage across this organization',
    },
    { path: 'account', label: 'Account', description: 'Your account, the same in every organization' },
    { path: 'appearance', label: 'Appearance', description: 'Theme and colours for you and this project' },
  ]

  // Active tab comes from the URL segment after /settings/ (source of truth, not state).
  const currentTab = location.match(/\/settings\/([^/]+)/)?.[1]
  const activeTab = tabs.find(tab => tab.path === currentTab) ?? tabs[0]

  return (
    <Page title="Settings" description={activeTab.description}>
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
