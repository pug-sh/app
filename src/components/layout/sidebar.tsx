import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Check, ChevronsUpDown, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation } from 'wouter'
import { Can } from '@/auth/can'
import UsageMeter from '@/components/billing/usage-meter'
import BusyLabel from '@/components/busy-label'
import { WhatsNew } from '@/components/changelog/whats-new'
import { AccountMenu } from '@/components/layout/account-menu'
import { reopenPageAtom } from '@/components/layout/reopen-page.atoms'
import { SidebarNav } from '@/components/layout/sidebar-nav'
import { SupportChat } from '@/components/layout/support-chat'
import { ThemeModeSwitch } from '@/components/layout/theme-mode-switch'
import { NameChip } from '@/components/name-chip'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Sidebar,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import {
  activeOrgAtom,
  activeProjectAtom,
  createProjectAtom,
  orgsAtom,
  projectsAtom,
  projectsLoadedAtom,
  refreshOrgsAtom,
  selectOrgAtom,
} from '@/data/workspace.atoms'
import { isComposing } from '@/lib/composing'
import { useRouteProjectId } from '@/lib/project-path'
import { toastRPCError } from '@/lib/rpc-error'

const AppSidebar = () => {
  const [location, navigate] = useLocation()
  const projects = useAtomValue(projectsAtom)
  const projectsLoaded = useAtomValue(projectsLoadedAtom)
  const orgs = useAtomValue(orgsAtom)
  const activeOrg = useAtomValue(activeOrgAtom)
  const [activeProject, setActiveProject] = useAtom(activeProjectAtom)
  const createProject = useSetAtom(createProjectAtom)
  const selectOrg = useSetAtom(selectOrgAtom)
  const refreshOrgs = useSetAtom(refreshOrgsAtom)
  const reopenPage = useSetAtom(reopenPageAtom)
  const { setOpenMobile } = useSidebar()

  const routeProjectId = useRouteProjectId()
  const currentProjectId = routeProjectId ?? activeProject?.id ?? null
  const prefix = currentProjectId ? `/p/${currentProjectId}` : ''
  // An org with projects always gets one picked, a render or a request from now.
  const picking = !activeProject && !(projectsLoaded && projects.length === 0)
  const pagePath = location.match(/^\/p\/[^/]+\/(.*)$/)?.[1] ?? 'overview'

  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [saving, setSaving] = useState(false)

  // No default project pick here: WorkspaceBootstrap owns the only one. A copy flushes after it in
  // the same pass, still seeing activeProject null, and overwrites the restored pick with projects[0].

  // On mount, not on open: the count decides whether the Organizations section renders, and
  // resolving that late makes it appear under the cursor.
  useEffect(() => {
    refreshOrgs()
  }, [refreshOrgs])

  // On mobile the sidebar is a sheet over the page, so any click that commits a page dismisses it.
  // Unguarded by isMobile: desktop renders no sheet, and clearing the flag survives a rotation back.
  const closeMobileSidebar = () => setOpenMobile(false)

  const closeSwitcher = () => {
    setSwitcherOpen(false)
    setCreating(false)
    setNewProjectName('')
    setSaving(false)
  }

  const handleSelectProject = (projectId: string) => {
    const project = projects.find(proj => proj.id === projectId)
    if (project) {
      setActiveProject(project)
      // Choosing the project that is open leaves its page as it is.
      if (project.id !== routeProjectId) {
        const path = `/p/${project.id}/${pagePath.replace(/^(dashboards|replays)\/.*/, '$1')}`
        const page = reopenPage(path, 'project_switcher')
        navigate(page?.to ?? path, { state: page?.state })
      }
    }
    closeMobileSidebar()
    closeSwitcher()
  }

  // Hands the switch to the bootstrap rather than fetching projects and picking one here: '/' is the
  // route that names no project, so WorkspaceBootstrap runs its own restore-last-visit-then-first
  // rule and ProjectRedirect navigates once the pick lands. Picking here as well would be a second
  // copy of that rule (the one the settings page used to hold) racing the first.
  //
  // Unconditionally '/', unlike a project switch, which keeps you on the current page: deep routes
  // here are keyed by a dashboard or profile belonging to the org being left. Replace rather than
  // push for the same reason: that URL names a project of the org just left, and Back to it would
  // reopen that org.
  const handleSelectOrg = (orgId: string) => {
    const target = orgs.find(org => org.id === orgId)
    if (target && target.id !== activeOrg?.id) {
      selectOrg(target)
      navigate('/', { replace: true })
    }
    closeMobileSidebar()
    closeSwitcher()
  }

  const handleCreateProject = async () => {
    if (!newProjectName.trim() || saving) return
    setSaving(true)
    try {
      const project = await createProject(newProjectName.trim())
      closeSwitcher()
      if (project) {
        navigate(`/p/${project.id}/overview`)
        closeMobileSidebar()
      }
    } catch (err) {
      toastRPCError(err, t`Failed to create project`)
      setSaving(false)
    }
  }

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <Popover
              open={switcherOpen}
              onOpenChange={open => {
                if (open) setSwitcherOpen(true)
                else closeSwitcher()
              }}
            >
              {/* Outside <main>, and it shows the names of the organization and the project. */}
              <PopoverTrigger render={<SidebarMenuButton size="lg" />} data-pug-no-capture>
                {picking ? (
                  <Skeleton className="size-8 shrink-0 bg-muted-foreground/15" />
                ) : (
                  <NameChip name={activeProject?.displayName} fallback="P" className="size-8 text-sm" />
                )}
                <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                  <span
                    translate={activeOrg ? 'no' : undefined}
                    className="truncate text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground"
                  >
                    {activeOrg?.displayName ?? t`Workspace`}
                  </span>
                  {picking ? (
                    <Skeleton className="my-[2.75px] h-3 w-28 bg-muted-foreground/15" />
                  ) : (
                    <span translate={activeProject ? 'no' : undefined} className="truncate text-foreground">
                      {activeProject?.displayName ?? t`Select project`}
                    </span>
                  )}
                </div>
                <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground group-data-[collapsible=icon]:hidden" />
              </PopoverTrigger>
              <PopoverContent align="start" sideOffset={6} className="w-(--anchor-width) min-w-56 gap-0 p-1.5">
                {/* Signup auto-creates an org, so for most accounts this is one entry worth no space. */}
                {orgs.length > 1 && (
                  <>
                    <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
                      <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                        <Trans>Organizations</Trans>
                      </span>
                      <div className="h-px flex-1 bg-border" />
                      <span className="text-xs text-muted-foreground tabular-nums">{orgs.length}</span>
                    </div>
                    <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
                      {orgs.map(org => (
                        <button
                          key={org.id}
                          type="button"
                          onClick={() => handleSelectOrg(org.id)}
                          className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-accent"
                        >
                          <span translate="no" className="min-w-0 flex-1 truncate">
                            {org.displayName}
                          </span>
                          {org.id === activeOrg?.id ? <Check className="size-3.5 shrink-0 text-link" /> : null}
                        </button>
                      ))}
                    </div>
                    <div className="mx-1 my-1.5 h-px bg-border/70" />
                  </>
                )}
                <div className="flex items-center gap-2 px-2 pt-1.5 pb-2">
                  <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    <Trans>Projects</Trans>
                  </span>
                  <div className="h-px flex-1 bg-border" />
                  <span className="text-xs text-muted-foreground tabular-nums">{projects.length}</span>
                </div>
                <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                  {projects.map(proj => {
                    const selected = proj.id === currentProjectId
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => handleSelectProject(proj.id)}
                        className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-accent"
                      >
                        <NameChip name={proj.displayName} fallback="P" className="size-5 rounded text-xs" />
                        <span translate="no" className="min-w-0 flex-1 truncate">
                          {proj.displayName}
                        </span>
                        {selected ? <Check className="size-3.5 shrink-0 text-link" /> : null}
                      </button>
                    )
                  })}
                </div>
                <Can action="create" resource="project">
                  <div className="mx-1 my-1.5 h-px bg-border/70" />
                  {creating ? (
                    <div className="flex items-center gap-1.5 p-0.5">
                      <Input
                        autoFocus
                        value={newProjectName}
                        onChange={e => setNewProjectName(e.target.value)}
                        onKeyDown={e => {
                          if (isComposing(e)) return
                          if (e.key === 'Enter') handleCreateProject()
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setCreating(false)
                            setNewProjectName('')
                          }
                        }}
                        placeholder={t`Project name`}
                        disabled={saving}
                        className="h-8 flex-1 text-sm"
                      />
                      <button
                        type="button"
                        onClick={handleCreateProject}
                        disabled={saving || !newProjectName.trim()}
                        className="flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-link transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                      >
                        <BusyLabel busy={saving}>
                          <Trans>Create</Trans>
                        </BusyLabel>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCreating(true)}
                      disabled={!activeOrg}
                      className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-link transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                    >
                      <Plus className="size-4" />
                      <Trans>New project</Trans>
                    </button>
                  )}
                </Can>
              </PopoverContent>
            </Popover>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarNav />

      <SidebarFooter>
        <UsageMeter href={`${prefix}/settings/billing`} />
        <AccountMenu />
        <div className="flex items-center gap-1 group-data-[collapsible=icon]:flex-col">
          <WhatsNew />
          <div className="flex-1 group-data-[collapsible=icon]:hidden" />
          <SupportChat />
          <ThemeModeSwitch className="group-data-[collapsible=icon]:hidden" />
          {/* Desktop has no header, so this and Cmd/Ctrl+B are the toggle; on mobile the header keeps its own. */}
          <SidebarTrigger aria-label={t`Toggle Sidebar`} className="text-muted-foreground max-md:hidden" />
        </div>
      </SidebarFooter>

      <SidebarRail aria-label={t`Toggle Sidebar`} title={t`Toggle Sidebar`} />
    </Sidebar>
  )
}

export default AppSidebar
