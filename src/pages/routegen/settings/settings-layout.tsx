import { useAtomValue, useSetAtom } from 'jotai'
import { Sparkles } from 'lucide-react'
import { type ReactNode, useEffect } from 'react'
import { useLocation } from 'wouter'
import { useCan } from '@/auth/can'
import { isDemoSessionAtom } from '@/auth/demo'
import Page from '@/components/layout/page'
import LoadingSpinner from '@/components/loading-spinner'
import ProjectLink from '@/components/project-link'
import { useBilling } from '@/hooks/use-billing'
import { useRouteParams } from '@/lib/route-params'
import { cn } from '@/lib/utils'
import { grantsAtom, loadGrantsAtom } from './ai-connections/grants.atoms'

// Grouped by scope: project, then organization, then you. Not every tab scopes to the project URL it
// is reached through, so each carries its own description. AI connections is last, so dropping it
// moves no other tab.
const SETTINGS_TABS = [
  { path: 'general', label: 'General', description: 'Name and timezone for this project' },
  { path: 'api-keys', label: 'API keys', description: 'SDK keys for this project' },
  { path: 'organization', label: 'Organization', description: 'Organizations you belong to' },
  { path: 'sso', label: 'SSO & domains', description: 'Verified domains and who joins this organization' },
  { path: 'usage', label: 'Usage', description: 'Event usage across this organization' },
  { path: 'billing', label: 'Billing', description: 'Plan and billed usage for this organization' },
  { path: 'account', label: 'Account', description: 'Your personal account settings' },
  { path: 'appearance', label: 'Appearance', description: 'Theme and colours for you and this project' },
  {
    path: 'ai-connections',
    label: 'AI connections',
    description: 'AI apps that read Pug and edit dashboards as you',
    icon: Sparkles,
  },
] as const

const SettingsLayout = ({ children }: { children: ReactNode }) => {
  const [location, navigate] = useLocation()
  const { projectId } = useRouteParams<{ projectId: string }>()
  const isDemo = useAtomValue(isDemoSessionAtom)
  const can = useCan()
  const billing = useBilling()
  // Kept while the answer is coming, so the bar doesn't reflow, and on a failed load, or the route
  // explaining it is unreachable. Not where there is no billing service: a retry cannot get past it.
  const showBilling = !billing.loaded || (!!billing.error && !billing.unsupported) || !!billing.status?.billingEnabled
  const grants = useAtomValue(grantsAtom)
  const loadGrants = useSetAtom(loadGrantsAtom)
  useEffect(() => {
    void loadGrants()
  }, [loadGrants])

  // Settings is hidden in the read-only demo: it exposes the shared demo account's email/password
  // and org config. The sidebar entry is dropped (DEMO_HIDDEN_PATHS in sidebar.tsx); this guards a
  // demo visitor who reaches a /settings URL directly (bookmark, typed, or back button).
  useEffect(() => {
    if (isDemo && projectId) navigate(`/p/${projectId}/overview`, { replace: true })
  }, [isDemo, projectId, navigate])

  if (isDemo) return <LoadingSpinner />

  // Active tab comes from the URL segment after /settings/ (source of truth, not state).
  const currentTab = location.match(/\/settings\/([^/]+)/)?.[1]
  const activeTab = SETTINGS_TABS.find(tab => tab.path === currentTab) ?? SETTINGS_TABS[0]

  // Dropped rather than shown empty where billing is off, but never while it is the tab being
  // viewed, or a fresh load draws the bar with nothing highlighted.
  const showBillingTab = activeTab.path === 'billing' || (showBilling && can('read', 'billing'))
  const showSsoTab = activeTab.path === 'sso' || can('read', 'domain')
  // Kept while its list loads and when it fails, like billing: only a server with OAuth off drops it.
  const showAiConnectionsTab = activeTab.path === 'ai-connections' || grants?.enabled !== false
  const tabs = SETTINGS_TABS.filter(
    tab =>
      (tab.path !== 'billing' || showBillingTab) &&
      (tab.path !== 'sso' || showSsoTab) &&
      (tab.path !== 'ai-connections' || showAiConnectionsTab),
  )

  return (
    <Page title="Settings" description={activeTab.description}>
      <div className="border-b border-border mb-8">
        <nav className="-mb-px flex gap-6 overflow-x-auto">
          {tabs.map(tab => {
            const isActive = tab.path === activeTab.path
            return (
              <ProjectLink
                key={tab.path}
                href={`/settings/${tab.path}`}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 border-b-2 pb-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'border-foreground text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {'icon' in tab ? <tab.icon className="size-3.5" /> : null}
                {tab.label}
              </ProjectLink>
            )
          })}
        </nav>
      </div>
      {children}
    </Page>
  )
}

export default SettingsLayout
