import { msg } from '@lingui/core/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  BookOpen,
  ContactRound,
  Flag,
  LayoutDashboard,
  Lightbulb,
  PanelsTopLeft,
  Radio,
  Settings,
  StickyNote,
  TrendingUp,
  Users,
} from 'lucide-react'
import type { MouseEvent } from 'react'
import { Link, useLocation } from 'wouter'
import { isDemoSessionAtom } from '@/auth/demo'
import { reopenPageAtom } from '@/components/layout/reopen-page.atoms'
import { SECTION_LABELS, sectionOf } from '@/components/layout/sections'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { i18n } from '@/lib/language'
import { useRouteProjectId } from '@/lib/project-path'

const navGroups = [
  {
    label: null,
    items: [
      { path: 'overview', label: SECTION_LABELS.overview, icon: LayoutDashboard },
      { path: 'live', label: SECTION_LABELS.live, icon: Radio },
      { path: 'dashboards', label: SECTION_LABELS.dashboards, icon: PanelsTopLeft },
      { path: 'notes', label: SECTION_LABELS.notes, icon: StickyNote },
    ],
  },
  {
    label: msg`Research`,
    items: [
      { path: 'insights', label: SECTION_LABELS.insights, icon: TrendingUp },
      { path: 'events', label: SECTION_LABELS.events, icon: BookOpen },
      { path: 'profiles', label: SECTION_LABELS.profiles, icon: ContactRound },
      { path: 'ideas', label: SECTION_LABELS.ideas, icon: Lightbulb },
      { path: 'goals', label: SECTION_LABELS.goals, icon: Flag },
    ],
  },
  {
    label: msg`Workspace`,
    items: [
      { path: 'members', label: SECTION_LABELS.members, icon: Users },
      { path: 'settings', label: SECTION_LABELS.settings, icon: Settings },
    ],
  },
]

// Nav paths hidden during the read-only demo. Settings exposes the shared demo account's
// email/password + org config; its /settings route is guarded in SettingsLayout as well. The demo
// has no ideas and no goals, and nobody in it can write one down.
const DEMO_HIDDEN_PATHS = ['ideas', 'goals', 'settings']

export const SidebarNav = () => {
  const [location, navigate] = useLocation()
  const activeProject = useAtomValue(activeProjectAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const reopenPage = useSetAtom(reopenPageAtom)
  const { isMobile, setOpenMobile } = useSidebar()

  const projectId = useRouteProjectId() ?? activeProject?.id
  const prefix = projectId ? `/p/${projectId}` : ''
  const section = sectionOf(location)?.section ?? 'overview'

  const open = (event: MouseEvent, path: string) => {
    setOpenMobile(false)
    const isOpen = location === path
    // On a phone the menu lies over the page, so a tap on the page's own entry is only the way back to it.
    if (isOpen && isMobile) {
      event.preventDefault()
      return
    }
    const page = reopenPage(path, 'menu', isOpen)
    // Any other page opens where its link leads.
    if (!page) return
    event.preventDefault()
    navigate(page.to, { state: page.state })
  }

  return (
    <SidebarContent>
      {navGroups.map((group, groupIndex) => {
        const items = isDemo ? group.items.filter(item => !DEMO_HIDDEN_PATHS.includes(item.path)) : group.items
        if (items.length === 0) return null
        return (
          <SidebarGroup key={groupIndex} className="py-1 first:pt-2">
            {group.label ? (
              <SidebarGroupLabel className="h-7 text-xs font-medium uppercase tracking-wider text-faint">
                {i18n._(group.label)}
              </SidebarGroupLabel>
            ) : null}
            <SidebarMenu className="gap-1">
              {items.map(item => {
                // Settings opens on its first tab, so pointing at the link downloads that tab's code, not the redirect's.
                const href = `${prefix}/${item.path === 'settings' ? 'settings/project' : item.path}`
                const label = i18n._(item.label)
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton
                      render={<Link href={href} />}
                      isActive={item.path === section}
                      tooltip={label}
                      onClick={event => open(event, href)}
                      className="data-active:shadow-[0_0_0_1px_var(--sidebar-border),0_1px_2px_0_rgb(0_0_0/0.05)]"
                    >
                      <item.icon />
                      {/* The theme's font and weight, the open page a step bolder: in Pug, 500 over 400. */}
                      <span className="font-(family-name:--nav-font) font-(--nav-weight) group-data-active/menu-button:font-[calc(var(--nav-weight)+100)]">
                        {label}
                      </span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroup>
        )
      })}
    </SidebarContent>
  )
}

// The sidebar until its code and the workspace are here: the menu itself, and grey where the project's name goes.
export const SidebarSkeleton = () => (
  <Sidebar collapsible="icon" variant="inset">
    <SidebarHeader>
      <div className="flex h-12 items-center gap-2 p-2 group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:p-0">
        <Skeleton className="size-8 shrink-0 bg-muted-foreground/15" />
        <div className="space-y-1.5 group-data-[collapsible=icon]:hidden">
          <Skeleton className="h-2.5 w-20 bg-muted-foreground/15" />
          <Skeleton className="h-3 w-28 bg-muted-foreground/15" />
        </div>
      </div>
    </SidebarHeader>
    <SidebarNav />
  </Sidebar>
)
