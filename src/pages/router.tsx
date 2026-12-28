import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, FolderPlus } from 'lucide-react'
import { Component, Fragment, type ReactNode, Suspense, useEffect, useLayoutEffect } from 'react'
import { Route, Switch, useLocation, useSearch } from 'wouter'
import { isDemoSessionAtom } from '@/auth/demo'
import LoadingSpinner from '@/components/loading-spinner'
import { Button } from '@/components/ui/button'
import { pageRetryAtom } from '@/data/page-retry.atoms'
import {
  activeOrgAtom,
  activeProjectAtom,
  commitProjectsAtom,
  findProjectOrgAtom,
  missingProjectAtom,
  projectsAtom,
  projectsLoadedAtom,
  refreshOrgsAtom,
  selectOrgAtom,
} from '@/data/workspace.atoms'
import { PerEntry } from '@/lib/page-entry'
import { useRouteParams } from '@/lib/route-params'
import { PageFallback } from './page-fallback'
import ProfileShell from './routegen/profiles/[profileId]/_shell'
import SettingsLayout from './routegen/settings/settings-layout'
import { routes } from './routes'

// Layout groups keep a shell (tab bar + header) mounted across its tab routes. The shell is
// imported eagerly (only the inner page is lazy), so switching tabs suspends just the body
// (inner Suspense, loader below the tabs) instead of blanking the whole page. `base` selects
// member routes by path prefix; `outer` is the wouter pattern that stays matched across them
// (`/*?` = optional trailing segments, so the prefix route also matches the tab-less base URL).
const LAYOUT_GROUPS = [
  {
    base: '/p/:projectId/profiles/:profileId',
    outer: '/p/:projectId/profiles/:profileId/*?',
    Layout: ProfileShell,
  },
  {
    base: '/p/:projectId/settings',
    outer: '/p/:projectId/settings/*?',
    Layout: SettingsLayout,
  },
] as const

class RouteErrorBoundary extends Component<{ onClear: () => void; children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('Route error:', error, info)
  }

  // Another page was opened over the error: the next visit asks again, like Try again.
  componentWillUnmount() {
    if (this.state.hasError) this.props.onClear()
  }

  retry = () => {
    this.props.onClear()
    this.setState({ hasError: false })
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center py-24">
          <AlertCircle className="w-10 h-10 mb-4 text-muted-foreground opacity-30" />
          <p className="text-sm font-medium mb-1">
            <Trans>Something went wrong on this page</Trans>
          </p>
          <Button variant="outline" size="sm" className="mt-2" onClick={this.retry}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}

// Exported for tests: it adopts whatever project the URL names, so it's what turns a wrong redirect
// into a wrong active project. Pinning ProjectRedirect without it would miss that entirely.
export const ProjectSync = ({ children }: { children: React.ReactNode }) => {
  const { projectId } = useRouteParams<{ projectId: string }>()
  const [activeProject, setActiveProject] = useAtom(activeProjectAtom)
  const projects = useAtomValue(projectsAtom)
  const projectsLoaded = useAtomValue(projectsLoadedAtom)
  const activeOrgId = useAtomValue(activeOrgAtom)?.id
  const [missingProject, setMissingProject] = useAtom(missingProjectAtom)
  const refreshOrgs = useSetAtom(refreshOrgsAtom)
  const findProjectOrg = useSetAtom(findProjectOrgAtom)
  const selectOrg = useSetAtom(selectOrgAtom)
  const commitProjects = useSetAtom(commitProjectsAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)
  const [location, navigate] = useLocation()
  const search = useSearch()
  const matchedProject = projectId ? projects.find(p => p.id === projectId) : null
  const missing = !!projectId && projectsLoaded && !matchedProject
  const verdict = missingProject?.projectId === projectId ? missingProject : null
  const demoId = missing && isDemo ? projects[0]?.id : undefined

  // The server has built the demo anew since this address was made, as another project: go to the same page there. What
  // an id names is only in the old one, so an address with one goes to the list it was opened from.
  useEffect(() => {
    if (!demoId) return
    const path = location.replace(/^\/p\/[^/]+/, '').replace(/\/$/, '')
    const page = PROJECT_LESS_PATHS.has(path) ? `${path}${search ? `?${search}` : ''}` : `/${path.split('/')[1]}`
    navigate(`/p/${demoId}${page}`, { replace: true })
  }, [demoId, location, search, navigate])

  useEffect(() => {
    if (!projectId || projects.length === 0 || !matchedProject) return
    if (activeProject?.id === projectId) return

    setActiveProject(matchedProject)
  }, [projectId, projects.length, matchedProject, activeProject, setActiveProject])

  // A link can name a project in another of the account's orgs: open that org before calling the project missing.
  useEffect(() => {
    if (!missing || verdict || demoId) return
    let cancelled = false
    void (async () => {
      const others = (await refreshOrgs())?.filter(org => org.id !== activeOrgId)
      const found = others ? await findProjectOrg({ projectId, orgs: others }) : undefined
      if (cancelled) return
      if (found) {
        selectOrg(found.org)
        commitProjects({ orgId: found.org.id, projects: found.projects })
      } else {
        setMissingProject({ projectId, unchecked: found === undefined })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    missing,
    verdict,
    demoId,
    projectId,
    activeOrgId,
    refreshOrgs,
    findProjectOrg,
    selectOrg,
    commitProjects,
    setMissingProject,
  ])

  if (demoId || (missing && !verdict)) return <PageFallback />

  if (missing && verdict?.unchecked) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
        <p className="text-sm font-medium mb-1">
          <Trans>Couldn't open this project</Trans>
        </p>
        <p className="text-xs mb-3">
          <Trans>Some of your organizations didn't answer in time.</Trans>
        </p>
        <div className="flex items-center gap-4">
          <button
            onClick={() => setMissingProject(null)}
            className="text-xs text-link hover:underline underline-offset-4"
          >
            <Trans>Try again</Trans>
          </button>
          <button
            onClick={() => navigate('/', { replace: true })}
            className="text-xs text-link hover:underline underline-offset-4"
          >
            <Trans>Go to overview</Trans>
          </button>
        </div>
      </div>
    )
  }

  if (missing) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
        <p className="text-sm font-medium mb-1">
          <Trans>Project not found</Trans>
        </p>
        <p className="text-xs mb-3">
          <Trans>This project may have been removed or you don't have access.</Trans>
        </p>
        <button
          onClick={() => navigate('/', { replace: true })}
          className="text-xs text-link hover:underline underline-offset-4"
        >
          <Trans>Go to overview</Trans>
        </button>
      </div>
    )
  }

  // Its list is still loading, or the first effect adopts it a commit later. A page drawn now would ask for a project.
  if (projectId && activeProject?.id !== projectId) return <PageFallback />

  // Keyed on the route's project so switching projects remounts the page rather than re-rendering
  // it with new data underneath its old state. Every generated route is `/p/:projectId/...` (see
  // routes.ts), so this covers all of them. Without it the two switch paths disagree: back/forward
  // changes the URL before `activeProject` catches up, so the gate above unmounts the subtree, but
  // the sidebar batches setActiveProject + navigate into one render, so the gate never trips and a
  // page's local state survives, now describing the wrong project. Each page fetching its own
  // project-scoped data would otherwise have to notice that for itself.
  return <Fragment key={projectId}>{children}</Fragment>
}

const PROJECT_LESS_PATHS = new Set(Object.keys(routes).map(path => path.replace('/p/:projectId', '')))

// Exported for the test that pins it against WorkspaceBootstrap: the two race for the first
// navigation off '/', and the bug only appears when they run together.
export const ProjectRedirect = () => {
  const [location, navigate] = useLocation()
  const search = useSearch()
  // Waits for activeProjectAtom rather than falling back to projects[0] itself. This route is the
  // one place the URL names no project, so App's bootstrap always has a pick coming. A second pick
  // here doesn't just duplicate that one, it beats it: both run off the render where the list
  // arrives, and this effect's captured projects[0] would navigate before the bootstrap's restored
  // project could land, putting the wrong id in the URL for ProjectSync to then adopt back.
  const project = useAtomValue(activeProjectAtom)
  const projects = useAtomValue(projectsAtom)
  const projectsLoaded = useAtomValue(projectsLoadedAtom)

  useEffect(() => {
    if (project) {
      // The post-checkout return carries no project, so '/settings/billing?status=failed' survives
      // whole. Only a real route does: anything else prefixed draws a layout shell with no body.
      const keep = PROJECT_LESS_PATHS.has(location)
      const rest = keep ? `${location}${search ? `?${search}` : ''}` : '/overview'
      navigate(`/p/${project.id}${rest}`, { replace: true })
    }
  }, [location, search, project, navigate])

  // A brand-new org, or one whose last project was deleted, has no pick coming: waiting on one
  // spins forever. Only say so once the list has actually landed, or the wait itself reads as empty.
  if (!project && projectsLoaded && projects.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
        <FolderPlus className="w-10 h-10 mb-4 opacity-30" />
        <p className="text-sm font-medium mb-1">
          <Trans>No projects yet</Trans>
        </p>
        <p className="text-xs">
          <Trans>Create one from the project switcher to get started.</Trans>
        </p>
      </div>
    )
  }
  return <PageFallback />
}

// A page opens at its top. The panel it scrolls in outlives it, still where the last page left it.
const StartAtTop = () => {
  useLayoutEffect(() => {
    document.querySelector('[data-slot="sidebar-inset"]')?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }, [])
  return null
}

// Group member routes (sorted by routes.ts) by which layout owns them; the rest stay flat.
const groupedRoutes = LAYOUT_GROUPS.map(group => ({
  ...group,
  members: Object.entries(routes).filter(([path]) => path === group.base || path.startsWith(group.base + '/')),
}))
const groupedPaths = new Set(groupedRoutes.flatMap(g => g.members.map(([path]) => path)))
const flatRoutes = Object.entries(routes).filter(([path]) => !groupedPaths.has(path))

const Router = () => {
  const setPageRetry = useSetAtom(pageRetryAtom)
  const forgetFailures = () => setPageRetry(n => n + 1)

  return (
    <Switch>
      {groupedRoutes.map(({ outer, Layout, members }) => (
        <Route key={outer} path={outer}>
          <ProjectSync>
            <RouteErrorBoundary onClear={forgetFailures}>
              {/* Outer Suspense covers a shell that waits for its own data (a visitor's or a crawler's summary).
                  Inner Suspense covers per-tab body chunks, keeping the shell + tabs mounted. */}
              <Suspense fallback={<PageFallback />}>
                <Layout>
                  <Suspense fallback={<LoadingSpinner />}>
                    <Switch>
                      {members.map(([path, { component: Component }]) => (
                        <Route key={path} path={path}>
                          <StartAtTop />
                          <Component />
                        </Route>
                      ))}
                    </Switch>
                  </Suspense>
                </Layout>
              </Suspense>
            </RouteErrorBoundary>
          </ProjectSync>
        </Route>
      ))}
      {flatRoutes.map(([path, { component: Component }]) => (
        <Route key={path} path={path}>
          <ProjectSync>
            <PerEntry>
              <StartAtTop />
              <RouteErrorBoundary onClear={forgetFailures}>
                <Suspense fallback={<PageFallback />}>
                  <Component />
                </Suspense>
              </RouteErrorBoundary>
            </PerEntry>
          </ProjectSync>
        </Route>
      ))}
      <Route>
        <ProjectRedirect />
      </Route>
    </Switch>
  )
}

export default Router
