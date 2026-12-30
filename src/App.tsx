import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { AlertCircle } from 'lucide-react'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Route, useLocation, useRoute, useRouter } from 'wouter'
import ChatIdentity from '@/analytics/chat-identity'
import AnalyticsIdentity from '@/analytics/identity'
import { isAuthenticatedAtom } from '@/auth/auth.atoms'
import { AuthSplit } from '@/auth/auth-split'
import { AuthPending, AuthStatus } from '@/auth/auth-status'
import { demoHandoffUrl, isDemoHost, isDemoSessionAtom } from '@/auth/demo'
import { customerIdAtom } from '@/auth/jwt.atoms'
import UsageBanner from '@/components/billing/usage-banner'
import { ChangelogUnreadMark } from '@/components/changelog/whats-new'
import { DemoBanner } from '@/components/demo-banner'
import { DocumentTitle } from '@/components/layout/document-title'
import { SidebarSkeleton } from '@/components/layout/sidebar-nav'
import { ThemedIcons } from '@/components/themed-icons'
import { Button } from '@/components/ui/button'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import {
  activeThemeUrlsAtom,
  compiledThemeAtom,
  refreshFetchedThemeAtom,
  resolvableLibraryAtom,
  themeChoiceAtom,
  themeContrastAtom,
  themeSelectionAtom,
  themeVisionAtom,
} from '@/data/theme.atoms'
import {
  activeOrgAtom,
  activeProjectAtom,
  bootstrapStatusAtom,
  commitProjectsAtom,
  fetchOrgsAtom,
  fetchProjectsAtom,
  findProjectOrgAtom,
  joinedOrgIdsAtom,
  lastOrgIdAtom,
  lastProjectByOrgAtom,
  loadOrgAtom,
  missingProjectAtom,
  openRememberedAtom,
  orgsAtom,
  PREFETCH_DEADLINE_MS,
  prefetchProjectsAtom,
  projectsAtom,
  projectsLoadedAtom,
  recallWorkspaceAtom,
  refreshOrgsAtom,
  rememberLastProjectAtom,
  rememberWorkspaceAtom,
  resetWorkspaceAtom,
  selectOrgAtom,
  workspaceErrorAtom,
  workspaceSettledAtom,
} from '@/data/workspace.atoms'
import { setSeriesPalette } from '@/lib/event-colors'
import { lazyWithRetry } from '@/lib/lazy'
import { projectIdOf, useRouteProjectId } from '@/lib/project-path'
import { cn } from '@/lib/utils'
import { LinkPrefetch } from '@/pages/link-prefetch'
import { PageFallback } from '@/pages/page-fallback'
import { prefetchOverviewSchemaAtom } from '@/pages/routegen/overview/overview.atoms'
import { LIVE_ROUTE, landingRoute, OVERVIEW_ROUTE, routes } from '@/pages/routes'
import { SharedDashboardSkeleton } from '@/pages/shared-dashboard-skeleton'
import { applyCompiledTheme } from '@/theme/apply'
import { buildPaintCache, readPaintCache, writePaintCache } from '@/theme/paint-cache'

const AppSidebar = lazyWithRetry(
  () => import('@/components/layout/sidebar'),
  // Where its message goes when it can't load: a phone has no room for that beside the page.
  'max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-10 max-md:min-h-0 max-md:border-t max-md:bg-background max-md:py-3 print:hidden',
)
const Router = lazyWithRetry(() => import('@/pages/router'))
const SignIn = lazyWithRetry(() => import('@/pages/sign-in'))
const SelectOrg = lazyWithRetry(() => import('@/pages/select-org'))
const MagicLink = lazyWithRetry(() => import('@/pages/magic-link'))
const OAuthCallback = lazyWithRetry(() => import('@/pages/oauth-callback'))
const OAuthAuthorize = lazyWithRetry(() => import('@/pages/oauth-authorize'))
const SharedDashboard = lazyWithRetry(() => import('@/pages/shared-dashboard'))
const Demo = lazyWithRetry(() => import('@/pages/demo'))

// Puts the active theme on <html>. A layout effect, so the CSS variables land in the same frame as
// the series palette App pushes during render. System-mode and contrast changes arrive through the
// atoms' matchMedia subscriptions.
//
// Held while a workspace picks its project, or the member's own theme flashes over index.html's paint.
// awaitWorkspace says whether one is coming (App's mountsWorkspace).
const ThemeApplier = ({ awaitWorkspace }: { awaitWorkspace: boolean }) => {
  const compiled = useAtomValue(compiledThemeAtom)
  const choice = useAtomValue(themeChoiceAtom)
  const selection = useAtomValue(themeSelectionAtom)
  const contrast = useAtomValue(themeContrastAtom)
  const vision = useAtomValue(themeVisionAtom)
  const library = useAtomValue(resolvableLibraryAtom)
  const projectId = useAtomValue(activeProjectAtom)?.id ?? null
  const authenticated = useAtomValue(isAuthenticatedAtom)
  const settled = useAtomValue(workspaceSettledAtom)
  const waiting = awaitWorkspace && authenticated && !settled
  useLayoutEffect(() => {
    if (!waiting) applyCompiledTheme(compiled)
  }, [compiled, waiting])
  // What index.html paints on the next load, before React: this project's theme and the member's own,
  // both modes and both contrast levels each, since the OS can flip either.
  useEffect(
    () =>
      writePaintCache(
        buildPaintCache({
          previous: readPaintCache(),
          projectId,
          choice,
          personal: selection,
          contrast,
          vision,
          library,
        }),
      ),
    [projectId, choice, selection, contrast, vision, library],
  )
  return null
}

// Fetches the theme files activeThemeUrlsAtom names, the active project's and the member's own, whenever
// that list changes, saving the same one again included; a cached copy paints meanwhile, so it asks quietly.
const FetchedThemeSync = () => {
  const urls = useAtomValue(activeThemeUrlsAtom)
  const refresh = useSetAtom(refreshFetchedThemeAtom)
  useEffect(() => {
    for (const url of urls) void refresh(url, { quiet: true })
  }, [urls, refresh])
  return null
}

// The code for what a signed-in load shows first. Settles even when some of it fails: what draws it then says so.
const preloadLanding = (landing: string) =>
  Promise.allSettled([AppSidebar.prefetch(), Router.prefetch(), routes[landing].component.prefetch()])

// Preloads what a signed-in load shows first while the workspace boots, not after it. Reads the address
// bar rather than the router's location, which would rerun this on every navigation.
const LandingPreload = () => {
  const authenticated = useAtomValue(isAuthenticatedAtom)
  const { parser } = useRouter()
  const prefetchOverviewSchema = useSetAtom(prefetchOverviewSchemaAtom)
  const store = useStore()
  useEffect(() => {
    if (!authenticated) return
    const { pathname } = window.location
    const landing = landingRoute(parser, pathname)
    void preloadLanding(landing)
    if (landing === OVERVIEW_ROUTE) prefetchOverviewSchema(projectIdOf(pathname))
    // Imported here, or every page's first download would carry Live's helpers. If it can't load, the page asks.
    if (landing === LIVE_ROUTE) {
      import('@/pages/routegen/live/live.atoms').then(
        ({ prefetchLiveEventsAtom }) => store.set(prefetchLiveEventsAtom, projectIdOf(pathname)),
        () => {},
      )
    }
  }, [authenticated, parser, prefetchOverviewSchema, store])
  return null
}

// Exported for its tests: a session that ends leaves the address bar naming the project it ended
// in, and the next account to sign in on this browser inherits it: "Project not found" if they
// can't see it, someone else's project if they can, and silently, since WorkspaceBootstrap declines
// to default-pick over a route that names a project the new account *can* see.
//
// Owned here rather than by each sign-out button because not every path has a button. The
// transport's clearSession() (the sole authority on session death, fired when the server rejects
// the refresh token) reaches no component and cannot navigate for itself, and on a shared machine
// that expiry ends more sessions than anyone clicking Sign out.
//
// Keyed on the true-to-false transition, NOT on !authenticated: arriving already signed out is how a
// shared /p/ link works, and that URL has to survive the sign-in that follows it. Replace rather than
// push, or Back steps into the URL this just dropped.
export const SessionUrlGuard = () => {
  const authenticated = useAtomValue(isAuthenticatedAtom)
  const routeProjectId = useRouteProjectId()
  const [, navigate] = useLocation()

  const wasAuthenticated = useRef(authenticated)
  useEffect(() => {
    const sessionEnded = wasAuthenticated.current && !authenticated
    wasAuthenticated.current = authenticated
    if (sessionEnded && routeProjectId) navigate('/', { replace: true })
  }, [authenticated, routeProjectId, navigate])

  return null
}

const joinedMessage = (name: string | undefined, others: number) => {
  if (others === 0) return name === undefined ? t`You joined a new organization.` : t`You joined ${name}.`
  if (name === undefined) {
    return plural(others, {
      one: 'You joined a new organization and # more organization.',
      other: 'You joined a new organization and # more organizations.',
    })
  }
  return plural(others, {
    one: `You joined ${name} and # more organization.`,
    other: `You joined ${name} and # more organizations.`,
  })
}

const sayOrgGone = () => toast.message(t`Your previous organization is no longer available`)

// Exported for its tests: this owns the only default project pick in the app, and the rules it
// follows (defer to the route, restore the last visit, then fall back to the first) are each a
// separate bug when dropped.
export const WorkspaceBootstrap = () => {
  const authenticated = useAtomValue(isAuthenticatedAtom)
  const customerId = useAtomValue(customerIdAtom)
  const [status, setStatus] = useAtom(bootstrapStatusAtom)
  const projects = useAtomValue(projectsAtom)
  const orgs = useAtomValue(orgsAtom)
  const [activeOrg, setActiveOrg] = useAtom(activeOrgAtom)
  const [activeProject, setActiveProject] = useAtom(activeProjectAtom)
  const routeProjectId = useRouteProjectId()
  const [lastOrgId, setLastOrgId] = useAtom(lastOrgIdAtom)
  const [joinedOrgIds, setJoinedOrgIds] = useAtom(joinedOrgIdsAtom)
  const [, navigate] = useLocation()
  const { parser } = useRouter()
  const recallWorkspace = useSetAtom(recallWorkspaceAtom)
  const openRemembered = useSetAtom(openRememberedAtom)
  const rememberWorkspace = useSetAtom(rememberWorkspaceAtom)
  const loadOrg = useSetAtom(loadOrgAtom)
  const fetchOrgs = useSetAtom(fetchOrgsAtom)
  const fetchProjects = useSetAtom(fetchProjectsAtom)
  const prefetchProjects = useSetAtom(prefetchProjectsAtom)
  const commitProjects = useSetAtom(commitProjectsAtom)
  const refreshOrgs = useSetAtom(refreshOrgsAtom)
  const findProjectOrg = useSetAtom(findProjectOrgAtom)
  const setMissingProject = useSetAtom(missingProjectAtom)
  const projectsLoaded = useAtomValue(projectsLoadedAtom)
  const selectOrg = useSetAtom(selectOrgAtom)
  const resetWorkspace = useSetAtom(resetWorkspaceAtom)
  const lastProjectByOrg = useAtomValue(lastProjectByOrgAtom)
  const rememberLastProject = useSetAtom(rememberLastProjectAtom)
  const isDemo = useAtomValue(isDemoSessionAtom)

  useEffect(() => {
    if (!authenticated) {
      resetWorkspace()
      setJoinedOrgIds([])
    } else if (status === 'idle') {
      setStatus('loading-org')
    }
  }, [authenticated, status, setStatus, resetWorkspace, setJoinedOrgIds])

  // Another tab's sign-in syncs the JWT here but not the workspace, so rebuild it. Skips an idle workspace:
  // applySessionAtom has just reset it, and a second reset would cancel the restart.
  const knownCustomer = useRef(customerId)
  useEffect(() => {
    const switched = knownCustomer.current && customerId && knownCustomer.current !== customerId
    knownCustomer.current = customerId
    if (switched && status !== 'idle') resetWorkspace()
  }, [customerId, status, resetWorkspace])

  useEffect(() => {
    if (status !== 'loading-org') return
    let cancelled = false
    ;(async () => {
      const joinedOrgId = joinedOrgIds[0]
      // An address with a page but no project waits for the server: opened early, it would take on the remembered
      // project, and lose its page if that project or the session is gone.
      const namesOnlyPage = !routeProjectId && window.location.pathname !== '/'
      const remembered = joinedOrgId || namesOnlyPage ? null : recallWorkspace(routeProjectId)
      if (remembered) {
        // Opened before its code is in, the page suspends, and React then keeps a loading screen up for 300 ms: most of
        // what this saves. A download that hangs doesn't hold up the rest.
        const deadline = new Promise(resolve => setTimeout(resolve, PREFETCH_DEADLINE_MS))
        await Promise.race([preloadLanding(landingRoute(parser, window.location.pathname)), deadline])
        if (cancelled) return
        const gone = await openRemembered(remembered)
        if (gone === 'org') sayOrgGone()
        // An address that named no project moves on to another, on the page now open. One that did says it isn't found.
        if (gone && !routeProjectId) {
          navigate(window.location.pathname.replace(/^\/p\/[^/]+/, '') || '/', { replace: true })
        }
        return
      }
      const restoreOrgId = joinedOrgId || lastOrgId
      if (restoreOrgId) {
        // Both calls need only the org id, so they go out together rather than the list waiting on
        // the org. prefetchProjects resolves null on a miss; the org-keyed effect below then fetches.
        const prefetched = prefetchProjects(restoreOrgId)
        const org = await loadOrg(restoreOrgId)
        if (cancelled) return
        if (org) {
          setActiveOrg(org)
          // Committed before 'ready': the org-keyed effect runs off 'ready' and skips a landed list.
          const projects = await prefetched
          if (cancelled) return
          // A link to a project in another of the account's orgs opens that org before 'ready', or this one
          // would settle first and paint its project's theme. The demo has no other org.
          if (!isDemo && routeProjectId && !projects?.some(project => project.id === routeProjectId)) {
            const others = (await refreshOrgs())?.filter(other => other.id !== org.id)
            const found = others ? await findProjectOrg({ projectId: routeProjectId, orgs: others }) : undefined
            if (cancelled) return
            if (found) {
              selectOrg(found.org)
              commitProjects({ orgId: found.org.id, projects: found.projects })
              setStatus('ready')
              return
            }
            setMissingProject({ projectId: routeProjectId, unchecked: found === undefined })
          }
          // Keyed to the org the list was fetched for, not the one that came back: if they differ
          // the commit is dropped and the effect below refetches, rather than mis-filing the list.
          if (projects) commitProjects({ orgId: restoreOrgId, projects })
          setStatus('ready')
          // After 'ready': lastOrgId is a dependency, and changing it mid-flight restarts the load.
          if (org.id !== lastOrgId) setLastOrgId(org.id)
          return
        }
        if (org === null && !joinedOrgId) sayOrgGone()
      }
      const list = await fetchOrgs()
      if (cancelled) return
      if (!list) {
        setStatus('error')
        return
      }
      if (list.length === 0) {
        setStatus('needs-selection')
        return
      }
      if (list.length === 1) {
        selectOrg(list[0])
        setStatus('ready')
        return
      }
      // A link that names its project, as an MCP client's dashboard links do, opens that project's org
      // rather than asking which org to open.
      if (routeProjectId) {
        const found = await findProjectOrg({ projectId: routeProjectId, orgs: list })
        if (cancelled) return
        if (found) {
          selectOrg(found.org)
          commitProjects({ orgId: found.org.id, projects: found.projects })
          setStatus('ready')
          return
        }
        setMissingProject({ projectId: routeProjectId, unchecked: found === undefined })
      }
      setStatus('needs-selection')
    })()
    return () => {
      cancelled = true
    }
  }, [
    status,
    joinedOrgIds,
    lastOrgId,
    isDemo,
    setLastOrgId,
    setActiveOrg,
    recallWorkspace,
    openRemembered,
    navigate,
    parser,
    loadOrg,
    prefetchProjects,
    commitProjects,
    fetchOrgs,
    refreshOrgs,
    routeProjectId,
    findProjectOrg,
    setMissingProject,
    selectOrg,
    setStatus,
  ])

  useEffect(() => {
    if (status !== 'ready' || joinedOrgIds.length === 0 || !activeOrg) return
    const name = [activeOrg, ...orgs].find(org => org.id === joinedOrgIds[0])?.displayName
    toast.success(joinedMessage(name, joinedOrgIds.length - 1))
    setJoinedOrgIds([])
  }, [status, joinedOrgIds, activeOrg, orgs, setJoinedOrgIds])

  // Keyed on the org id, not the org object: renameOrgAtom writes a fresh object for the same org,
  // and this effect blanks the active project and refetches the list, so a rename would clear the
  // sidebar's project list and chip for a round-trip it didn't need. fetchProjects reads the org
  // from the store itself, so the id is all this needs.
  const activeOrgId = activeOrg?.id
  useEffect(() => {
    if (status !== 'ready' || !activeOrgId) return
    // Already committed by the restore path's prefetch. A switch or a project delete still falls
    // through: each clears the key alongside the list.
    if (projectsLoaded) return
    setActiveProject(null)
    fetchProjects()
  }, [status, activeOrgId, projectsLoaded, fetchProjects, setActiveProject])

  useEffect(() => {
    if (projects.length === 0) {
      if (activeProject) setActiveProject(null)
      return
    }
    if (activeProject && projects.some(project => project.id === activeProject.id)) return
    // A /p/:projectId route already names the project it wants, and ProjectSync sets it from there.
    // Defaulting to projects[0] here would win that race and make a project the user never asked for
    // briefly active for everything watching activeProjectAtom. The page itself is shielded by
    // ProjectSync's gate, but workspaceSettledAtom isn't, and reports a settled workspace around the
    // wrong project. Only default when the URL has no opinion, or names a project this org doesn't have:
    // unless one of the account's other orgs has it, ProjectSync renders "Project not found" and needs a
    // sane fallback behind it.
    if (routeProjectId && projects.some(project => project.id === routeProjectId)) return
    // The URL has no opinion, so restore the last project visited in this org before falling back to
    // the first: landing on the bare app URL should return you where you left off, the way lastOrgId
    // already restores the org around it. A sidebar org switch lands on '/' too, so this is also what
    // restores that org's last project.
    const lastProjectId = activeOrg ? lastProjectByOrg[activeOrg.id] : undefined
    setActiveProject(projects.find(project => project.id === lastProjectId) ?? projects[0])
  }, [projects, activeProject, routeProjectId, activeOrg, lastProjectByOrg, setActiveProject])

  useEffect(() => {
    if (status !== 'needs-selection' || !activeOrg) return
    setStatus('ready')
  }, [activeOrg, status, setStatus])

  useEffect(() => rememberWorkspace(), [activeOrg, projects, projectsLoaded, rememberWorkspace])

  // Remember the last project visited per org, to restore when switching orgs. Stamped with the
  // signed-in customer inside the atom, so one account can't be handed the other's project when two
  // share an org. Only one account's visits are kept: the second's write replaces the first's.
  useEffect(() => {
    if (!activeOrg || !activeProject) return
    rememberLastProject({ orgId: activeOrg.id, projectId: activeProject.id })
  }, [activeOrg, activeProject, rememberLastProject])

  return null
}

// Holds the app's frame while the workspace boots, so nothing moves once it's ready.
const AuthenticatedApp = ({ ready }: { ready: boolean }) => {
  const [fullBleed] = useRoute('/p/:projectId/live')
  return (
    <SidebarProvider className="md:h-svh has-data-fills-screen:invisible print:h-auto! print:bg-background!">
      <DocumentTitle />
      <LinkPrefetch />
      <Suspense fallback={<SidebarSkeleton />}>{ready ? <AppSidebar /> : <SidebarSkeleton />}</Suspense>
      {/* The scrollbar's room is always kept, or a page that outgrows the panel shifts sideways. */}
      <SidebarInset
        className={cn(
          'min-h-0 md:overflow-y-auto md:border md:peer-data-[variant=inset]:shadow-xs print:m-0! print:overflow-visible! print:rounded-none! print:border-0! print:shadow-none!',
          // Edge to edge, with a hairline kept between the sidebar and the page.
          'md:full-page:m-0! md:full-page:rounded-none! md:full-page:border-y-0 md:full-page:border-r-0 md:full-page:border-l-sidebar-border md:full-page:shadow-none!',
          !fullBleed && 'md:[scrollbar-gutter:stable]',
        )}
      >
        <div className="contents print:hidden">
          <DemoBanner />
          {ready && <UsageBanner />}
        </div>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-page-gutter md:hidden print:hidden">
          <span className="relative -ml-1">
            <SidebarTrigger aria-label={t`Toggle Sidebar`} />
            {ready && <ChangelogUnreadMark on="page" className="absolute top-1 right-1" />}
          </span>
        </header>
        {/* The panel scrolls inside itself, so content would be sliced at its edges; the two fades soften
            the cut. A full-bleed page has no edge to soften. */}
        {!fullBleed && (
          <div
            aria-hidden
            className="pointer-events-none sticky top-0 z-10 -mb-6 hidden h-6 shrink-0 bg-gradient-to-b from-background to-transparent md:block print:hidden!"
          />
        )}
        {/*
          data-pug-no-capture blanks the text our own click/dead-click capture would otherwise read
          out of this subtree. Everything a page renders here belongs to a customer (their
          end-users' emails and distinct IDs, their property values, their event names), and that
          text has no business in our analytics. Clicks still count; only the free text and a link's
          address are dropped, and structural fields (tag/id/class/coords) still ride along.

          It sits on <main> rather than on each table or detail pane by design: the SDK resolves the
          marker with closest(), so one boundary covers every page that will ever mount here,
          including ones not written yet. Per-region markers would have to be remembered forever,
          and forgetting one puts a third party's PII in our project permanently. The cost is that
          button labels in here are blanked too; trackFeature() names those explicitly instead.

          A popup is drawn outside <main>, so each shared one (components/ui) has a marker of its own.
        */}
        <main className="relative flex flex-1 flex-col overflow-x-clip" data-fits-paper data-pug-no-capture>
          <Suspense fallback={<PageFallback />}>{ready ? <Router /> : <PageFallback />}</Suspense>
        </main>
        {!fullBleed && (
          <div
            aria-hidden
            className="pointer-events-none sticky bottom-0 z-10 -mt-6 hidden h-6 shrink-0 bg-gradient-to-t from-background to-transparent md:block print:hidden!"
          />
        )}
      </SidebarInset>
    </SidebarProvider>
  )
}

const WorkspaceError = ({ message }: { message: string }) => (
  <AuthStatus icon={AlertCircle} tone="negative" title={t`Unable to load workspace`} description={message}>
    <Button variant="outline" className="mt-6 h-10" onClick={() => window.location.reload()}>
      <Trans>Retry</Trans>
    </Button>
  </AuthStatus>
)

const App = () => {
  const [location] = useLocation()
  const authenticated = useAtomValue(isAuthenticatedAtom)
  const status = useAtomValue(bootstrapStatusAtom)
  const workspaceError = useAtomValue(workspaceErrorAtom)

  // Event-series colours are JS-computed (badge inline styles + chart SVG fills), so unlike CSS
  // variables they can't follow the theme on their own. Push the active theme's compiled palette
  // into the colour module during render: App is the tree root, so everything rendered later this
  // pass reads it. Inline getSeriesColor() callers pick it up for free; consumers that memoize a
  // palette key their memo on themeRevisionAtom, which changes with any theme change.
  const compiledTheme = useAtomValue(compiledThemeAtom)
  setSeriesPalette(compiledTheme.data)

  // The public shared-dashboard route renders standalone and must not touch the
  // authenticated workspace: skip bootstrap so a logged-in viewer's org/project
  // RPCs never fire on a public page.
  const isSharedRoute = location.startsWith('/shared/')
  const isMagicLink = location === '/magic-link'
  const isOAuthCallback = location === '/oauth/callback' || location.startsWith('/oauth/callback/')
  // An MCP client's consent page, drawn on the auth canvas: in the router, ProjectRedirect would drop the
  // client's query. It lists every project itself, so it mounts no workspace.
  const isOAuthAuthorize = location === '/oauth/authorize'
  const isDemoHandoff = location === '/demo' && demoHandoffUrl() !== null
  const failed = !!workspaceError || status === 'error'
  const mountsWorkspace = !isSharedRoute && !isOAuthAuthorize

  // A screen always drawn on the auth canvas: the signed-out flow, and the consent page. Bootstrap is
  // excluded: it is the one state that straddles, running both between sign-in and the picker and on
  // the way from a restored session into the dashboard.
  const onAuthScreen =
    !isSharedRoute &&
    (isMagicLink ||
      isOAuthCallback ||
      isOAuthAuthorize ||
      isDemoHandoff ||
      !authenticated ||
      failed ||
      status === 'needs-selection')

  // Which of the two bootstraps this is, latched from whether an auth screen came first. A
  // restored session never shows one, so it boots in the app's own frame and never flashes the wall.
  const [afterAuthScreen, setAfterAuthScreen] = useState(onAuthScreen)
  useEffect(() => {
    if (onAuthScreen) setAfterAuthScreen(true)
    // Cleared once the app is up, or a cross-tab account switch (which resets bootstrap while the
    // session stays live) would put the wall back over the dashboard.
    else if (status === 'ready') setAfterAuthScreen(false)
  }, [onAuthScreen, status])

  // With onAuthScreen false and the shared route excluded, status can only be 'ready' or a
  // bootstrap step, so this needs no further narrowing.
  const onAuthCanvas = onAuthScreen || (!isSharedRoute && status !== 'ready' && afterAuthScreen)

  // Only reached under onAuthCanvas, so the final fallthrough is the bootstrap step.
  const authScreen = () => {
    if (isMagicLink) return <MagicLink />
    if (isOAuthCallback) return <OAuthCallback />
    if (isDemoHandoff) return <Demo />
    // The demo's own origin has no sign-in: everyone there is the demo viewer.
    if (!authenticated) return isDemoHost() ? <Demo /> : <SignIn />
    if (isOAuthAuthorize) return <OAuthAuthorize />
    if (failed) return <WorkspaceError message={workspaceError ?? t`Please try again.`} />
    if (status === 'needs-selection') return <SelectOrg />
    return <AuthPending label={t`Loading your workspace…`} />
  }

  const content = () => {
    if (isSharedRoute) {
      return (
        <Suspense fallback={<SharedDashboardSkeleton />}>
          <Route path="/shared/:shareId" component={SharedDashboard} />
        </Suspense>
      )
    }
    // One AuthSplit for every signed-out screen, held at a fixed position so a change of screen
    // swaps only its children. The pages used to bring their own, which meant React tore the
    // canvas down between them: the ground changed twice and the wall's drift restarted.
    // The Suspense sits inside it for the same reason: a page's chunk loads on the canvas.
    // A magic link and a provider's answer work once, so a reload there would lose the sign-in.
    if (onAuthCanvas) {
      return (
        <AuthSplit canReload={!isMagicLink && !isOAuthCallback}>
          <Suspense fallback={<AuthPending />}>{authScreen()}</Suspense>
        </AuthSplit>
      )
    }
    return <AuthenticatedApp ready={status === 'ready'} />
  }

  return (
    <ThemedIcons>
      <ThemeApplier awaitWorkspace={mountsWorkspace} />
      <FetchedThemeSync />
      <SessionUrlGuard />
      {/*
        Unconditional, including on the shared route: it issues no workspace RPCs, so it doesn't
        break that route's rule above, and a signed-in user reading a shared dashboard is a
        session worth seeing. Traits are just thinner there, since bootstrap hasn't run, which is
        also why it's told: waiting for a workspace that is never coming would mean never
        identifying. Kept near the line that decides it so the two can't drift apart.
      */}
      <AnalyticsIdentity awaitWorkspace={mountsWorkspace} />
      <ChatIdentity />
      {content()}
      {mountsWorkspace ? <WorkspaceBootstrap /> : null}
      {mountsWorkspace ? <LandingPreload /> : null}
      {/* Outside <main>, and a toast can name a dashboard, project or domain. */}
      <div data-pug-no-capture>
        <Toaster
          position="bottom-right"
          containerAriaLabel={t`Notifications`}
          // Sonner's own grey for the second line is made for a light ground, in every mode.
          toastOptions={{ classNames: { description: 'text-muted-foreground!' } }}
        />
      </div>
    </ThemedIcons>
  )
}

export default App
