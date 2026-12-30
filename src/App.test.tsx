import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Route, Router, Switch } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { DescribeAuthorizationResponseSchema } from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { GetAuthConfigResponseSchema } from '@/api/genproto/public/auth/v1/auth_pb'
import { rememberRequestedLink } from '@/auth/requested-link'
import { routes } from '@/pages/routes'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const {
  batchGet,
  orgsList,
  orgsGet,
  orgsUpdateDisplayName,
  demoSignIn,
  completeMagicLink,
  describeMagicLink,
  signOut,
  getAuthConfig,
  describeAuthorization,
  getEventExplorer,
} = vi.hoisted(() => ({
  batchGet: vi.fn(),
  orgsList: vi.fn(),
  orgsGet: vi.fn(),
  orgsUpdateDisplayName: vi.fn(),
  demoSignIn: vi.fn(),
  completeMagicLink: vi.fn(),
  describeMagicLink: vi.fn(),
  signOut: vi.fn(),
  getAuthConfig: vi.fn(() => new Promise(() => {})),
  describeAuthorization: vi.fn(),
  getEventExplorer: vi.fn(() => new Promise(() => {})),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet }),
    orgsRPCAtom: atom({ list: orgsList, get: orgsGet, updateDisplayName: orgsUpdateDisplayName }),
    // Signing out lands on sign-in, which reads its config; unresolved, it stays pending.
    authRPCAtom: atom({ demoSignIn, completeMagicLink, describeMagicLink, signOut, getAuthConfig }),
    // The over-quota banner reads both; unresolved, it stays unrendered.
    billingRPCAtom: atom({ getBillingStatus: vi.fn(() => new Promise(() => {})) }),
    usageRPCAtom: atom({ getUsage: vi.fn(() => new Promise(() => {})) }),
    // The account menu's GetMe; unresolved, its trigger stays grey.
    customersRPCAtom: atom({ getMe: vi.fn(() => new Promise(() => {})) }),
    // A signed-in App prefetches the overview schema at boot.
    insightsRPCAtom: atom({ getFilterSchema: vi.fn(() => new Promise(() => {})) }),
    // And Live's events, when that is the page it opens on.
    activityRPCAtom: atom({ getEventExplorer }),
    mcpGrantsRPCAtom: atom({ describeAuthorization }),
  }
})

// A signed-in App preloads its landing page, and the real overview's ~2s import times these out under load.
vi.mock('@/pages/routegen/overview/index.page', () => ({ default: () => null }))
vi.mock('@/pages/routegen/live/index.page', () => ({ default: () => <div>live page</div> }))
vi.mock('@/pages/routegen/members/index.page', () => ({ default: () => null }))

// Identity reports the settled workspace to Pug. It's mounted by App, not by the component under
// test, but auth.atoms pulls the analytics module in regardless. Stub the ingest so no test ever
// reaches for the network.
vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { default: App, SessionUrlGuard, WorkspaceBootstrap } = await import('./App')
const { ProjectRedirect, ProjectSync } = await import('@/pages/router')
const {
  activeOrgAtom,
  activeProjectAtom,
  bootstrapStatusAtom,
  joinedOrgIdsAtom,
  lastOrgIdAtom,
  openJoinedOrgsAtom,
  orgsAtom,
  lastProjectByOrgAtom,
  PREFETCH_DEADLINE_MS,
  projectsAtom,
  rememberLastProjectAtom,
  renameOrgAtom,
  selectOrgAtom,
  workspaceErrorAtom,
  workspaceSettledAtom,
} = await import('@/data/workspace.atoms')
const { customerIdAtom, jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')
const { isDemoSessionAtom } = await import('@/auth/demo')
const { recallWorkspace, rememberWorkspace } = await import('@/data/remembered')
const { SidebarProvider } = await import('@/components/ui/sidebar')
const AppSidebar = (await import('@/components/layout/sidebar')).default

const orgA = create(OrgSchema, { id: 'org-a', displayName: 'Org A' })
const projects = [
  create(ProjectSchema, { id: 'p1', displayName: 'First' }),
  create(ProjectSchema, { id: 'p2', displayName: 'Second' }),
]

// A signed-in store with an org already picked. Stored visits are keyed by the customer in the JWT,
// so these tests need one.
const seedStore = (lastProjectByOrg?: Record<string, string>) => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token') // what isAuthenticatedAtom derives from
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(bootstrapStatusAtom, 'ready')
  store.set(activeOrgAtom, orgA)
  // Seeded through the real write path rather than by poking the stored shape, so a total break in
  // recording a visit surfaces here. It does not pin the customer keying itself: every test in this
  // file passes against an org-keyed store; workspace.atoms.test.ts is what covers that.
  for (const [orgId, projectId] of Object.entries(lastProjectByOrg ?? {})) {
    store.set(rememberLastProjectAtom, { orgId, projectId })
  }
  return store
}

const mount = ({ path = '/', lastProjectByOrg }: { path?: string; lastProjectByOrg?: Record<string, string> } = {}) => {
  const store = seedStore(lastProjectByOrg)

  render(
    <Provider store={store}>
      <Router hook={memoryLocation({ path }).hook}>
        <WorkspaceBootstrap />
      </Router>
    </Provider>,
  )
  return store
}

describe('WorkspaceBootstrap default project pick', () => {
  beforeEach(() => {
    batchGet.mockResolvedValue({ projects })
  })

  it('restores the last project visited in this org when the URL names none', async () => {
    const store = mount({ path: '/', lastProjectByOrg: { 'org-a': 'p2' } })

    // The bug this covers: landing on the bare app URL ignored the stored pick and took projects[0],
    // so every visit to app.pug.sh dropped you back into the org's first project.
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p2'))
  })

  it('falls back to the first project when the org has no stored visit', async () => {
    const store = mount({ path: '/' })

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
  })

  it('falls back to the first project when the stored pick is no longer available', async () => {
    const store = mount({ path: '/', lastProjectByOrg: { 'org-a': 'deleted-project' } })

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
  })

  it('leaves a route-named project to ProjectSync rather than default-picking over it', async () => {
    // Defaulting here would win the race against ProjectSync and make a project the user never asked
    // for briefly active, which workspaceSettledAtom would report as the settled workspace.
    const store = mount({ path: '/p/p2/overview', lastProjectByOrg: { 'org-a': 'p1' } })

    await waitFor(() => expect(batchGet).toHaveBeenCalled())
    await Promise.resolve()
    expect(store.get(activeProjectAtom)).toBeNull()
  })

  it('still defaults when the route names a project this org does not have', async () => {
    // ProjectSync renders "Project not found" over this once no other org has it, and needs a sane fallback.
    const store = mount({ path: '/p/gone/overview', lastProjectByOrg: { 'org-a': 'p2' } })

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p2'))
  })
})

describe('another tab signing in as someone else', () => {
  beforeEach(() => {
    batchGet.mockResolvedValue({ projects })
  })

  it('rebuilds the workspace rather than carrying the previous account into it', async () => {
    orgsList.mockResolvedValueOnce({ orgs: [] })
    const store = mount({ path: '/' })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    // What a storage event from the other tab's sign-in does here: the token syncs, the workspace
    // doesn't. Left standing, this tab keeps cust-1's org and project under cust-2's session, and
    // files the next visit it records against cust-2, which is the collision this all exists to stop.
    store.set(jwtAtom, jwtFor('cust-2'))

    await waitFor(() => expect(store.get(activeOrgAtom)).toBeNull())
    expect(store.get(activeProjectAtom)).toBeNull()
  })

  it('leaves the workspace alone when the same account refreshes its token', async () => {
    const store = mount({ path: '/' })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    // The transport re-mints this daily: a different token string carrying the same `sub`. It must
    // not read as an account switch: tearing the workspace down on every refresh would bounce every
    // active user through a full reload once a day.
    //
    // Inside act, or the effect under test hasn't run when the assertions below read the workspace,
    // and they hold no matter what it does: an `await Promise.resolve()` here passes even against a
    // reset keyed on the raw token, which fires on every refresh.
    await act(async () => {
      store.set(jwtAtom, jwtFor('cust-1', 9e9 + 1))
    })

    expect(store.get(activeOrgAtom)).toBe(orgA)
    expect(store.get(activeProjectAtom)?.id).toBe('p1')
  })
})

describe('dropping the project URL when a session ends', () => {
  const mountGuard = (path: string, { authenticated = true } = {}) => {
    const { hook, history } = memoryLocation({ path, record: true })
    const store = createStore()
    if (authenticated) store.set(refreshTokenAtom, 'refresh-token')

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <SessionUrlGuard />
        </Router>
      </Provider>,
    )
    return { store, history }
  }

  it('sends you off the project URL when the session ends under you', async () => {
    const { store, history } = mountGuard('/p/p1/overview')

    // What clearSession does when the server rejects the refresh token: no button, no navigate of
    // its own. Left alone, the next account to sign in on this browser inherits /p/p1.
    store.set(refreshTokenAtom, '')

    await waitFor(() => expect(history.at(-1)).toBe('/'))
  })

  it('replaces rather than pushes, so Back cannot walk into the dropped URL', async () => {
    const { store, history } = mountGuard('/p/p1/overview')
    store.set(refreshTokenAtom, '')

    await waitFor(() => expect(history.at(-1)).toBe('/'))
    // A push would leave the project URL one Back press away, still rendering <SignIn />, so it
    // looks fine, and signing in there hands the next account the project this just dropped.
    expect(history).not.toContain('/p/p1/overview')
  })

  it('leaves a project URL alone when you arrive already signed out', async () => {
    // The other half of the rule: a shared /p/ link opened by a signed-out user has to survive the
    // sign-in that follows it. Redirecting on !authenticated rather than on the transition would
    // drop the deep link here and land them on their own default project instead.
    const { history } = mountGuard('/p/p1/overview', { authenticated: false })

    await Promise.resolve()
    expect(history.at(-1)).toBe('/p/p1/overview')
  })

  it('leaves a non-project URL alone', async () => {
    // A reader whose session ends on a public shared dashboard has to stay on it.
    const { store, history } = mountGuard('/shared/s1')

    // Inside act, or the effect this is asserting about hasn't run yet and the assertion holds no
    // matter what the guard does: an `await Promise.resolve()` here passes with the /p/ scope
    // check deleted outright.
    await act(async () => {
      store.set(refreshTokenAtom, '')
    })

    expect(history.at(-1)).toBe('/shared/s1')
  })
})

describe('landing on the bare app URL', () => {
  beforeEach(() => {
    batchGet.mockResolvedValue({ projects })
  })

  // The pick and the redirect are separate components racing for the first navigation off '/', so
  // neither one alone proves the user gets where they left off. It has to be rendered through the
  // real Switch: a wrong redirect is not self-correcting, because changing the URL unmounts
  // ProjectRedirect and hands the wrong id to ProjectSync, which adopts it as the active project.
  // Rendered bare, ProjectRedirect would just re-navigate once the pick landed and pass either way.
  it('sends you to the project you left off in', async () => {
    const { hook, history } = memoryLocation({ path: '/', record: true })
    const store = seedStore({ 'org-a': 'p2' })

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            {/* The real routes' shape, with a stub for the page body: every generated page sits
                under /p/:projectId behind ProjectSync, and '/' falls through to the redirect. */}
            <Route path="/p/:projectId/overview">
              <ProjectSync>
                <div>overview</div>
              </ProjectSync>
            </Route>
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )

    await waitFor(() => expect(history.at(-1)).toBe('/p/p2/overview'))
    expect(store.get(activeProjectAtom)?.id).toBe('p2')
  })

  // The post-checkout return URL carries no project id, so a returning buyer lands on a
  // project-less '/settings/billing', and that page is the only caller of ConfirmCheckout.
  it('keeps the path a project-less URL asked for', async () => {
    const { hook, history } = memoryLocation({ path: '/settings/billing', record: true })
    const store = seedStore({ 'org-a': 'p2' })

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            <Route path="/p/:projectId/settings/billing">
              <ProjectSync>
                <div>billing</div>
              </ProjectSync>
            </Route>
            <Route path="/p/:projectId/overview">
              <ProjectSync>
                <div>overview</div>
              </ProjectSync>
            </Route>
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )

    await waitFor(() => expect(history.at(-1)).toBe('/p/p2/settings/billing'))
  })

  // The provider states a declined card in the query, and useLocation reads the pathname alone:
  // dropped, the billing page polls for 17.5s and then calls the failure "still confirming".
  it('keeps the query a project-less URL asked for', async () => {
    const { hook, history } = memoryLocation({
      path: '/settings/billing',
      searchPath: 'status=failed',
      record: true,
    })
    const store = seedStore({ 'org-a': 'p2' })

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            <Route path="/p/:projectId/settings/billing">
              <ProjectSync>
                <div>billing</div>
              </ProjectSync>
            </Route>
            <Route path="/p/:projectId/overview">
              <ProjectSync>
                <div>overview</div>
              </ProjectSync>
            </Route>
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )

    await waitFor(() => expect(history.at(-1)).toBe('/p/p2/settings/billing?status=failed'))
    expect(await screen.findByText('billing')).toBeTruthy()
  })

  // Only reproduces through the layout group's `/*?`, which is what a prefixed unknown path lands
  // in: it matches, so the shell renders with an empty body rather than falling back here again.
  it('sends a path that names no route to overview', async () => {
    const { hook, history } = memoryLocation({ path: '/settings/plans', record: true })
    const store = seedStore({ 'org-a': 'p2' })

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            <Route path="/p/:projectId/settings/*?">
              <ProjectSync>
                <div>settings shell</div>
                <Switch>
                  <Route path="/p/:projectId/settings/billing">
                    <div>billing</div>
                  </Route>
                </Switch>
              </ProjectSync>
            </Route>
            <Route path="/p/:projectId/overview">
              <ProjectSync>
                <div>overview</div>
              </ProjectSync>
            </Route>
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )

    expect(await screen.findByText('overview')).toBeTruthy()
    expect(history.at(-1)).toBe('/p/p2/overview')
  })
})

// Restoring a session used to spend two sequential round trips: the project list waited on the org
// to come back, though the only thing it needed from it (the id) was already in localStorage.
describe('restoring the last org', () => {
  const mountRestore = () => {
    const store = createStore()
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(lastOrgIdAtom, 'org-a')

    const { unmount } = render(
      <Provider store={store}>
        <Router hook={memoryLocation({ path: '/' }).hook}>
          <WorkspaceBootstrap />
        </Router>
      </Provider>,
    )
    return { store, unmount }
  }

  beforeEach(() => {
    batchGet.mockResolvedValue({ projects })
  })

  it('asks for the project list without waiting for the org', async () => {
    let landOrg = (_: unknown) => {}
    orgsGet.mockReturnValue(new Promise(resolve => (landOrg = resolve)))

    mountRestore()

    await waitFor(() => expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-a' }))
    await act(async () => landOrg({ org: orgA }))
  })

  // Green against the sequential code too: it pins the new mechanism, not the old bug. Delete the
  // commit or the projectsLoaded guard and the second fetch comes back.
  it('does not fetch the list a second time once the org lands', async () => {
    orgsGet.mockResolvedValue({ org: orgA })

    const { store } = mountRestore()

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
    expect(batchGet).toHaveBeenCalledTimes(1)
  })

  it('falls back to a real fetch when the speculative prefetch fails', async () => {
    // Rejecting only the first call leaves the fallback free to succeed, so this pins that a
    // fallback happens at all. Drop the swallow and the bootstrap strands on 'loading-org'.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    batchGet.mockRejectedValueOnce(new Error('flake'))
    orgsGet.mockResolvedValue({ org: orgA })

    const { store } = mountRestore()

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
    expect(batchGet).toHaveBeenCalledTimes(2)
    expect(store.get(workspaceErrorAtom)).toBeNull()
  })

  it('refetches when the org that comes back is not the one the list was fetched for', async () => {
    const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
    const projectsOfB = [create(ProjectSchema, { id: 'b1', displayName: 'B First' })]
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects }),
    )
    orgsGet.mockResolvedValue({ org: orgB })

    const { store } = mountRestore()

    // Keyed to the org that came back, org-a's list would be filed under org-b and reported landed.
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b1'))
    expect(batchGet).toHaveBeenCalledTimes(2)
  })

  it('says so when the last org is gone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const message = vi.spyOn(toast, 'message').mockImplementation(() => '')
    orgsGet.mockRejectedValueOnce(new ConnectError('not a member of this org', Code.PermissionDenied))
    orgsList.mockResolvedValueOnce({ orgs: [orgA] })

    const { store } = mountRestore()

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('ready'))
    expect(message).toHaveBeenCalledWith('Your previous organization is no longer available')
  })

  it('does not call the last org gone when it could not be checked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const message = vi.spyOn(toast, 'message').mockImplementation(() => '')
    orgsGet.mockRejectedValueOnce(new Error('Failed to fetch'))
    orgsList.mockResolvedValueOnce({ orgs: [orgA] })

    const { store } = mountRestore()

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('ready'))
    expect(message).not.toHaveBeenCalled()
  })

  it('drops a prefetch that lands after the bootstrap was torn down', async () => {
    // The stale-org guard can't cover this: an unmount leaves activeOrgAtom set, so the commit
    // would pass its check. Only the cancelled check stops it.
    let land = () => {}
    batchGet.mockReturnValue(
      new Promise(resolve => {
        land = () => resolve({ projects })
      }),
    )
    orgsGet.mockResolvedValue({ org: orgA })

    const { store, unmount } = mountRestore()
    await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-a'))

    unmount()
    await act(async () => {
      land()
    })

    expect(store.get(projectsAtom)).toEqual([])
    expect(store.get(bootstrapStatusAtom)).not.toBe('ready')
  })
})

describe('signing in to an org the sign-in joined', () => {
  const mountSignedIn = (setup: (store: ReturnType<typeof createStore>) => void) => {
    const store = createStore()
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(jwtAtom, jwtFor('cust-1'))
    setup(store)
    render(
      <Provider store={store}>
        <Router hook={memoryLocation({ path: '/' }).hook}>
          <WorkspaceBootstrap />
        </Router>
      </Provider>,
    )
    return store
  }

  beforeEach(() => {
    orgsList.mockReset()
    orgsGet.mockReset()
    batchGet.mockResolvedValue({ projects })
  })

  it('opens the joined org over the last one visited, and says so', async () => {
    const acme = create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })
    orgsGet.mockImplementationOnce(({ orgId }: { orgId: string }) =>
      Promise.resolve({ org: orgId === 'org-acme' ? acme : orgA }),
    )
    const success = vi.spyOn(toast, 'success').mockImplementation(() => '')
    // Held open so the org lands first: a write to lastOrgId while the list is in flight restarts the load.
    let landProjects = (_: unknown) => {}
    batchGet.mockReturnValueOnce(new Promise(resolve => (landProjects = resolve)))

    const store = mountSignedIn(s => {
      s.set(lastOrgIdAtom, 'org-a')
      s.set(joinedOrgIdsAtom, ['org-acme'])
    })

    await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-acme'))
    await act(async () => landProjects({ projects }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('You joined Acme.'))
    expect(store.get(lastOrgIdAtom)).toBe('org-acme')
    expect(store.get(joinedOrgIdsAtom)).toEqual([])
    expect(success).toHaveBeenCalledTimes(1)
    expect(orgsGet).toHaveBeenCalledTimes(1)
  })

  // The workspace was already up: the same account clicking an invite link, or another account's
  // link opened in this tab.
  for (const [name, customer] of [
    ['the same account', 'cust-1'],
    ['another account in this tab', 'cust-2'],
  ] as const) {
    it(`opens the joined org over a loaded workspace for ${name}`, async () => {
      const acme = create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })
      orgsGet.mockResolvedValue({ org: acme })
      const success = vi.spyOn(toast, 'success').mockImplementation(() => '')
      const store = mount({ path: '/' })
      await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

      await act(async () => {
        store.set(jwtAtom, jwtFor(customer, 9e9 + 1))
        store.set(openJoinedOrgsAtom, ['org-acme'])
      })

      await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-acme'))
      await waitFor(() => expect(success).toHaveBeenCalledWith('You joined Acme.'))
      expect(success).toHaveBeenCalledTimes(1)
    })
  }

  it('keeps the joined org when the restore it interrupted lands later', async () => {
    const acme = create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })
    let landRestore = (_: unknown) => {}
    orgsGet.mockImplementation(({ orgId }: { orgId: string }) =>
      orgId === 'org-a' ? new Promise(resolve => (landRestore = resolve)) : Promise.resolve({ org: acme }),
    )
    vi.spyOn(toast, 'success').mockImplementation(() => '')

    const store = mountSignedIn(s => s.set(lastOrgIdAtom, 'org-a'))
    await waitFor(() => expect(orgsGet).toHaveBeenCalledWith({ orgId: 'org-a' }))
    await act(async () => store.set(openJoinedOrgsAtom, ['org-acme']))
    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('ready'))

    await act(async () => landRestore({ org: orgA }))

    expect(store.get(activeOrgAtom)?.id).toBe('org-acme')
  })

  it('shows the picker when the joined org cannot be opened, and still names it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const success = vi.spyOn(toast, 'success').mockImplementation(() => '')
    const acme = create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })
    orgsGet.mockRejectedValueOnce(new Error('down'))
    orgsList.mockResolvedValueOnce({ orgs: [orgA, acme] })
    const store = mount({ path: '/' })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    await act(async () => store.set(openJoinedOrgsAtom, ['org-acme']))

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('needs-selection'))
    expect(store.get(activeOrgAtom)).toBeNull()
    await act(async () => store.set(selectOrgAtom, orgA))
    await waitFor(() => expect(success).toHaveBeenCalledWith('You joined Acme.'))
  })

  it.each([
    [['org-acme', 'org-b'], 'You joined Acme and 1 more organization.'],
    [['org-acme', 'org-b', 'org-c'], 'You joined Acme and 2 more organizations.'],
    [['org-gone'], 'You joined a new organization.'],
    [['org-gone', 'org-b'], 'You joined a new organization and 1 more organization.'],
    [['org-gone', 'org-b', 'org-c'], 'You joined a new organization and 2 more organizations.'],
  ])('says it joined %j', async (joined, message) => {
    const success = vi.spyOn(toast, 'success').mockImplementation(() => '')
    const store = mount({ path: '/' })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    await act(async () => {
      store.set(orgsAtom, [create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })])
      store.set(joinedOrgIdsAtom, joined)
    })

    expect(success).toHaveBeenCalledExactlyOnceWith(message)
  })

  it("returns to the joined org's last project, not the one it left", async () => {
    const acme = create(OrgSchema, { id: 'org-acme', displayName: 'Acme' })
    const projectsOfAcme = [
      create(ProjectSchema, { id: 'x1', displayName: 'X1' }),
      create(ProjectSchema, { id: 'x2', displayName: 'X2' }),
    ]
    vi.spyOn(toast, 'success').mockImplementation(() => '')
    orgsGet.mockResolvedValueOnce({ org: acme })
    const store = mount({ path: '/', lastProjectByOrg: { 'org-acme': 'x2' } })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
    // Held open so the org lands while the project it left could still be filed under it.
    let landProjects = (_: unknown) => {}
    batchGet.mockReturnValueOnce(new Promise(resolve => (landProjects = resolve)))

    await act(async () => store.set(openJoinedOrgsAtom, ['org-acme']))
    await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-acme'))
    await act(async () => landProjects({ projects: projectsOfAcme }))

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('x2'))
  })

  it('shows the picker, not an error, to an account with no orgs', async () => {
    orgsList.mockResolvedValueOnce({ orgs: [] })

    const store = mountSignedIn(() => {})

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('needs-selection'))
    expect(store.get(workspaceErrorAtom)).toBeNull()
  })

  it('still fails when the org list cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    orgsList.mockRejectedValueOnce(new Error('down'))

    const store = mountSignedIn(() => {})

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('error'))
  })
})

// The sidebar switcher does no more than this: set the org, hand the route back to '/'. It used to
// fetch the target org's projects and pick one itself (a second copy of the bootstrap's restore
// rule), so what these pin is that the machinery behind '/' really does finish the switch. Rendered
// through the real Switch for the reason above: bare, ProjectRedirect re-navigates once the pick
// lands and passes either way.
describe('switching organization', () => {
  const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
  const projectsOfB = [
    create(ProjectSchema, { id: 'b1', displayName: 'B First' }),
    create(ProjectSchema, { id: 'b2', displayName: 'B Second' }),
  ]

  const mountSwitcher = (store: ReturnType<typeof seedStore>) => {
    const { hook, history, navigate } = memoryLocation({ path: '/p/p1/overview', record: true })
    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            <Route path="/p/:projectId/overview">
              <ProjectSync>
                <div>overview</div>
              </ProjectSync>
            </Route>
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )
    return { history, navigate }
  }

  it('lands on the project last visited in the org being switched to', async () => {
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects }),
    )
    // Two projects in org B, with the stored visit on the second: a fallback to projects[0] would
    // land on b1 and pass a one-project org either way.
    const store = seedStore({ 'org-b': 'b2' })
    const { history, navigate } = mountSwitcher(store)
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    act(() => {
      store.set(selectOrgAtom, orgB)
      navigate('/')
    })

    await waitFor(() => expect(history.at(-1)).toBe('/p/b2/overview'))
    expect(store.get(activeProjectAtom)?.id).toBe('b2')
  })

  it('says so, rather than spinning, when the org being switched to has no projects', async () => {
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? [] : projects }),
    )
    // The case the sidebar used to branch on by hand (navigate to '/' when the fetch came back
    // empty). Nothing navigates off '/' now, so the redirect route is what the user is left looking
    // at: a spinner there would never resolve, since no pick is coming.
    const store = seedStore()
    const { history, navigate } = mountSwitcher(store)
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    act(() => {
      store.set(selectOrgAtom, orgB)
      navigate('/')
    })

    await waitFor(() => expect(screen.getByText('No projects yet')).toBeTruthy())
    expect(history.at(-1)).toBe('/')
  })

  it('waits, rather than saying so, while the project list is still in flight', async () => {
    // The empty state above must not be reachable before the list lands, or every switch (and every
    // cold load) flashes "No projects yet" for the length of the round-trip, telling users an org
    // they just opened is empty. projectsAtom is [] in both windows, so projectsLoaded is the only
    // thing that separates them: drop it from ProjectRedirect's condition and this is what goes red.
    // Held open by hand because that window is what's under test: a resolved mock has no window.
    let landOrgB = () => {}
    batchGet.mockImplementation(({ orgId }: { orgId: string }) => {
      if (orgId !== 'org-b') return Promise.resolve({ projects })
      return new Promise(resolve => {
        landOrgB = () => resolve({ projects: projectsOfB })
      })
    })
    const store = seedStore()
    const { navigate } = mountSwitcher(store)
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    act(() => {
      store.set(selectOrgAtom, orgB)
      navigate('/')
    })

    await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-b'))
    expect(screen.queryByText('No projects yet')).toBeNull()

    // Still resolves once the list lands: asserting only the absence would equally pass against a
    // ProjectRedirect that had lost the empty state altogether.
    await act(async () => {
      landOrgB()
    })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b1'))
  })

  // Not a switch, but the same harness: renaming is the other way an Org object gets replaced, and
  // what it must NOT do is look like a switch to the effect that reloads projects.
  it('does not reload the project list when the org is merely renamed', async () => {
    // Renamed mid-flight: once the list lands, projectsLoaded short-circuits the fetch effect
    // however it is keyed, so a landed-list version of this passes against object keying too.
    let land = () => {}
    batchGet.mockReturnValue(
      new Promise(resolve => {
        land = () => resolve({ projects })
      }),
    )
    orgsUpdateDisplayName.mockResolvedValue({})
    const store = seedStore()
    mountSwitcher(store)
    await waitFor(() => expect(batchGet).toHaveBeenCalled())
    const fetches = batchGet.mock.calls.length

    await act(async () => {
      await store.set(renameOrgAtom, { orgId: 'org-a', displayName: 'Renamed' })
    })

    // renameOrg writes a fresh Org object for the same org. Keyed on that object rather than its id,
    // the fetch effect blanks the active project and refetches, so the sidebar's project list and
    // chip empty out for a round-trip that changed nothing about which projects exist.
    expect(batchGet.mock.calls.length).toBe(fetches)

    // Still resolves once the list lands: asserting only the absence would equally pass against a
    // fetch effect that had stopped firing altogether.
    await act(async () => {
      land()
    })
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))
  })
})

describe("a link to a project in another of the account's orgs", () => {
  const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
  const orgC = create(OrgSchema, { id: 'org-c', displayName: 'Org C' })
  const projectsOfB = [
    create(ProjectSchema, { id: 'b1', displayName: 'B First' }),
    create(ProjectSchema, { id: 'b2', displayName: 'B Second' }),
  ]

  // Keyed like the real router's routes, so leaving a page unmounts its ProjectSync.
  const mountAt = (store: ReturnType<typeof createStore>, path: string) => {
    const { hook, navigate } = memoryLocation({ path })
    render(
      <Provider store={store}>
        <Router hook={hook}>
          <WorkspaceBootstrap />
          <Switch>
            {['overview', 'insights'].map(page => (
              <Route key={page} path={`/p/:projectId/${page}`}>
                <ProjectSync>
                  <div>{page}</div>
                </ProjectSync>
              </Route>
            ))}
            <Route>
              <ProjectRedirect />
            </Route>
          </Switch>
        </Router>
      </Provider>,
    )
    return { navigate }
  }

  // Signed in but not yet booted, unlike seedStore, restoring the given org if any.
  const bootStore = (lastOrgId?: string) => {
    const store = createStore()
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(jwtAtom, jwtFor('cust-1'))
    if (lastOrgId) store.set(lastOrgIdAtom, lastOrgId)
    return store
  }

  // Every org opened from here on: an end state can't tell a direct open from a hop through another org.
  const recordOpened = (store: ReturnType<typeof createStore>) => {
    const opened: (string | undefined)[] = []
    store.sub(activeOrgAtom, () => opened.push(store.get(activeOrgAtom)?.id))
    return opened
  }

  // Held open by hand: what's under test is the window before org B's list lands.
  const holdOrgB = () => {
    const held = { land: () => {} }
    batchGet.mockImplementation(({ orgId }: { orgId: string }) => {
      if (orgId !== 'org-b') return Promise.resolve({ projects })
      return new Promise(resolve => {
        held.land = () => resolve({ projects: projectsOfB })
      })
    })
    return held
  }

  const listsOf = (orgId: string) => batchGet.mock.calls.filter(([req]) => req.orgId === orgId)

  beforeEach(() => {
    orgsGet.mockReset()
    orgsGet.mockResolvedValue({ org: orgA })
    orgsList.mockResolvedValue({ orgs: [orgA, orgB] })
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects }),
    )
  })

  it('opens the org that has it', async () => {
    const store = seedStore()
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(store.get(activeOrgAtom)?.id).toBe('org-b')
    expect(screen.getByText('overview')).toBeTruthy()
    expect(listsOf('org-b')).toHaveLength(1)
  })

  it('opens it from an org with no projects', async () => {
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : [] }),
    )
    const store = seedStore()
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(store.get(activeOrgAtom)?.id).toBe('org-b')
  })

  it('looks past an org whose list fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    orgsList.mockResolvedValue({ orgs: [orgA, orgC, orgB] })
    batchGet.mockImplementation(({ orgId }: { orgId: string }) => {
      if (orgId === 'org-c') return Promise.reject(new ConnectError('down', Code.Unavailable))
      return Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects })
    })
    const store = seedStore()
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(store.get(activeOrgAtom)?.id).toBe('org-b')
  })

  it('calls the project missing only once no org of the account has it', async () => {
    const orgBList = holdOrgB()
    const store = seedStore()
    mountAt(store, '/p/gone/overview')

    await waitFor(() => expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-b' }))
    expect(screen.queryByText('Project not found')).toBeNull()
    expect(screen.queryByText('overview')).toBeNull()
    await act(async () => orgBList.land())

    expect(await screen.findByText('Project not found')).toBeTruthy()
    expect(store.get(activeOrgAtom)?.id).toBe('org-a')
  })

  it("says so when an org doesn't answer in time, and tries again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let answers = false
      batchGet.mockImplementation(({ orgId }: { orgId: string }) => {
        if (orgId !== 'org-b') return Promise.resolve({ projects })
        return answers ? Promise.resolve({ projects: projectsOfB }) : new Promise(() => {})
      })
      const store = seedStore()
      mountAt(store, '/p/b2/overview')
      await waitFor(() => expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-b' }))
      await act(async () => {
        vi.advanceTimersByTime(PREFETCH_DEADLINE_MS)
      })

      expect(await screen.findByText("Couldn't open this project")).toBeTruthy()
      answers = true
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

      await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
      expect(store.get(activeOrgAtom)?.id).toBe('org-b')
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops the search when the route moves on before it lands', async () => {
    const orgBList = holdOrgB()
    const store = seedStore()
    const { navigate } = mountAt(store, '/p/b2/overview')
    await waitFor(() => expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-b' }))
    // A stale switch to org B would miss p2 there, and the search that starts then switches back.
    const opened = recordOpened(store)

    act(() => navigate('/p/p2/overview'))
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p2'))
    // A macrotask, so the dropped search has run to its end before anything is asserted.
    await act(async () => {
      orgBList.land()
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    expect(opened).toEqual([])
    expect(store.get(activeProjectAtom)?.id).toBe('p2')
  })

  it('drops the search when the page it started on goes away', async () => {
    const orgBList = holdOrgB()
    const store = seedStore()
    const { navigate } = mountAt(store, '/p/b2/overview')
    await waitFor(() => expect(batchGet).toHaveBeenCalledWith({ orgId: 'org-b' }))
    const opened = recordOpened(store)

    act(() => navigate('/p/p1/insights'))
    expect(await screen.findByText('insights')).toBeTruthy()
    await act(async () => {
      orgBList.land()
      await new Promise(resolve => setTimeout(resolve, 0))
    })

    expect(opened).toEqual([])
    expect(store.get(activeProjectAtom)?.id).toBe('p1')
  })

  it('opens the org that has it rather than asking which org to open', async () => {
    const store = bootStore()
    const opened = recordOpened(store)
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(opened).toEqual(['org-b'])
    expect(store.get(bootstrapStatusAtom)).toBe('ready')
    expect(batchGet).toHaveBeenCalledTimes(2)
  })

  it("doesn't wait for an org that never answers once another has it", async () => {
    orgsList.mockResolvedValue({ orgs: [orgA, orgC, orgB] })
    batchGet.mockImplementation(({ orgId }: { orgId: string }) => {
      if (orgId === 'org-c') return new Promise(() => {})
      return Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects })
    })
    const store = bootStore()
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(store.get(activeOrgAtom)?.id).toBe('org-b')
  })

  it('asks which org to open when none has it, then says so without looking again', async () => {
    const store = bootStore()
    mountAt(store, '/p/gone/overview')

    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('needs-selection'))
    expect(store.get(activeOrgAtom)).toBeNull()
    act(() => store.set(selectOrgAtom, orgA))

    expect(await screen.findByText('Project not found')).toBeTruthy()
    expect(orgsList).toHaveBeenCalledTimes(1)
  })

  // A signed-in browser restores the org it last had open, so this is how most such links arrive.
  it.each([false, true])('settles only on its project when the restored org is another (remembered %s)', async kept => {
    const store = bootStore('org-a')
    if (kept) rememberWorkspace('cust-1', { org: orgA, projects })
    const settled: string[] = []
    store.sub(workspaceSettledAtom, () => {
      if (!store.get(workspaceSettledAtom)) return
      settled.push(`${store.get(activeOrgAtom)?.id}/${store.get(activeProjectAtom)?.id}`)
    })
    mountAt(store, '/p/b2/overview')

    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('b2'))
    expect(settled).toEqual(['org-b/b2'])
  })

  it('says a project is missing without looking again once the restore has', async () => {
    const store = bootStore('org-a')
    mountAt(store, '/p/gone/overview')

    expect(await screen.findByText('Project not found')).toBeTruthy()
    expect(store.get(activeOrgAtom)?.id).toBe('org-a')
    expect(orgsList).toHaveBeenCalledTimes(1)
    expect(listsOf('org-b')).toHaveLength(1)
  })
})

// Every test above mounts the bootstrap without the sidebar, a tree the real app never has. Both
// subscribe to projectsAtom, so the list landing flushes both their effects in one pass: a second
// default pick in the sidebar reads the activeProject it rendered with, so it cannot see the
// bootstrap's and overwrites it. The real sidebar, not a stand-in: what's pinned is that the app's
// own tree holds exactly one copy of the rule.
describe('the sidebar alongside the bootstrap', () => {
  const mountTree = (store: ReturnType<typeof seedStore>, path: string) => {
    const { hook, history, navigate } = memoryLocation({ path, record: true })
    render(
      <Provider store={store}>
        <Router hook={hook}>
          {/* App's order: the sidebar inside AuthenticatedApp, then the bootstrap. */}
          <SidebarProvider>
            <AppSidebar />
            <Switch>
              <Route path="/p/:projectId/overview">
                <ProjectSync>
                  <div>overview</div>
                </ProjectSync>
              </Route>
              <Route>
                <ProjectRedirect />
              </Route>
            </Switch>
          </SidebarProvider>
          <WorkspaceBootstrap />
        </Router>
      </Provider>,
    )
    return { history, navigate }
  }

  beforeEach(() => {
    orgsList.mockResolvedValue({ orgs: [orgA] }) // the sidebar refreshes the org list on mount
  })

  it('leaves the restored project alone on the bare app URL', async () => {
    // Held open so the sidebar is mounted before the list lands, putting both picks in one flush. In
    // the browser that's the sidebar's lazy chunk racing BatchGetProjects, hence only some reloads.
    let land = () => {}
    batchGet.mockReturnValue(
      new Promise(resolve => {
        land = () => resolve({ projects })
      }),
    )
    const store = seedStore({ 'org-a': 'p2' })
    const { history } = mountTree(store, '/')
    await waitFor(() => expect(batchGet).toHaveBeenCalled())

    await act(async () => {
      land()
    })

    await waitFor(() => expect(history.at(-1)).toBe('/p/p2/overview'))
    expect(store.get(activeProjectAtom)?.id).toBe('p2')
    // Not a one-render blip: the bootstrap records every active project, so a losing pick is written
    // back as the visit and every later load restores the wrong project without racing anything.
    expect(store.get(lastProjectByOrgAtom)).toEqual({ 'org-a': 'p2' })
  })

  it('leaves the restored project alone when switching org', async () => {
    // No race here: the sidebar is already mounted, so a second pick wins every time.
    const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
    const projectsOfB = [
      create(ProjectSchema, { id: 'b1', displayName: 'B First' }),
      create(ProjectSchema, { id: 'b2', displayName: 'B Second' }),
    ]
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === 'org-b' ? projectsOfB : projects }),
    )
    const store = seedStore({ 'org-b': 'b2' })
    const { history, navigate } = mountTree(store, '/p/p1/overview')
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    // What the sidebar's own handleSelectOrg does: set the org, hand the route back to '/'.
    act(() => {
      store.set(selectOrgAtom, orgB)
      navigate('/', { replace: true })
    })

    await waitFor(() => expect(history.at(-1)).toBe('/p/b2/overview'))
    expect(store.get(activeProjectAtom)?.id).toBe('b2')
  })
})

// Through the real App: with the router preloaded, the redirect and the sidebar mount in the commit that picks the
// restored project.
describe('a restored session on the bare app URL', () => {
  it('opens the project it left off in', async () => {
    let landOrg = (_: unknown) => {}
    orgsGet.mockReturnValue(new Promise(resolve => (landOrg = resolve)))
    batchGet.mockResolvedValue({ projects })
    orgsList.mockResolvedValue({ orgs: [orgA] })
    const store = createStore()
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(lastOrgIdAtom, 'org-a')
    store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: 'p2' })
    const { hook, history } = memoryLocation({ path: '/', record: true })

    render(
      <Provider store={store}>
        <Router hook={hook}>
          <App />
        </Router>
      </Provider>,
    )

    // The org lands only once the boot preload has the router, so it renders in the same commit.
    await waitFor(() => expect(orgsGet).toHaveBeenCalled())
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
      landOrg({ org: orgA })
    })

    await waitFor(() => expect(history.at(-1)).toBe('/p/p2/overview'))
    expect(await screen.findByText('Second')).toBeTruthy()
  })
})

const mountApp = (path: string, { signedIn = true, lastProjectId = '', demo = false } = {}) => {
  const store = createStore()
  if (demo) store.set(isDemoSessionAtom, true)
  if (signedIn) {
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(lastOrgIdAtom, 'org-a')
    if (lastProjectId) store.set(rememberLastProjectAtom, { orgId: 'org-a', projectId: lastProjectId })
  }
  const { hook, history, navigate } = memoryLocation({ path, record: true })
  render(
    <Provider store={store}>
      <Router hook={hook}>
        <App />
      </Router>
    </Provider>,
  )
  return { store, history, navigate }
}

// What lib/print-width.ts looks for: a page with a chart is scaled to the paper.
it('marks its page as the part that prints', async () => {
  orgsGet.mockResolvedValue({ org: orgA })
  batchGet.mockResolvedValue({ projects })
  mountApp('/p/p1/live')
  expect((await screen.findByText('live page')).closest('main[data-fits-paper]')).not.toBeNull()
})

describe('a restored session while its workspace boots', () => {
  it("draws the menu and the page's heading", async () => {
    orgsGet.mockReturnValue(new Promise(() => {}))
    batchGet.mockReturnValue(new Promise(() => {}))
    mountApp('/p/p1/overview')

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Insights' }).getAttribute('href')).toBe('/p/p1/insights')
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/p/p1/settings/project')
  })

  it("lays a dashboard out, and downloads a page's code when its link is pressed", async () => {
    orgsGet.mockReturnValue(new Promise(() => {}))
    batchGet.mockReturnValue(new Promise(() => {}))
    const prefetch = vi.spyOn(routes['/p/:projectId/members'].component, 'prefetch').mockResolvedValue()
    mountApp('/p/p1/dashboards/d1')

    expect(await screen.findByRole('status', { name: 'Loading dashboard' })).toBeTruthy()
    fireEvent.pointerDown(screen.getByRole('link', { name: 'Members' }))
    await waitFor(() => expect(prefetch).toHaveBeenCalled())
  })

  it("asks for Live's events when it opens there, and doesn't wait for the workspace", async () => {
    orgsGet.mockReturnValue(new Promise(() => {}))
    batchGet.mockReturnValue(new Promise(() => {}))
    window.history.replaceState(null, '', '/p/p1/live')
    onTestFinished(() => window.history.replaceState(null, '', '/'))
    mountApp('/p/p1/live', { lastProjectId: 'p1' })

    await waitFor(() => expect(getEventExplorer).toHaveBeenCalledTimes(1))
    expect(getEventExplorer.mock.calls[0]).toEqual([expect.anything(), { headers: { 'x-project-id': 'p1' } }])
  })

  it('opens the page picked from the menu before there was a project', async () => {
    let land = () => {}
    orgsGet.mockReturnValue(new Promise(resolve => (land = () => resolve({ org: orgA }))))
    batchGet.mockResolvedValue({ projects })
    const { history } = mountApp('/')

    fireEvent.click(await screen.findByRole('link', { name: 'Members' }))
    expect(screen.getByRole('heading', { name: 'Members' })).toBeTruthy()
    expect(document.querySelector('[data-sidebar="menu-button"][data-active]')?.textContent).toBe('Members')
    await act(async () => land())
    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/members'))
  })
})

// Through the real App, on a browser that remembers the workspace the last visit ended in.
describe('a return visit', () => {
  const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
  const gone = create(ProjectSchema, { id: 'gone', displayName: 'Gone' })
  const overview = routes['/p/:projectId/overview'].component
  const remember = (list = projects) => rememberWorkspace('cust-1', { org: orgA, projects: list })

  beforeEach(() => {
    orgsGet.mockResolvedValue({ org: orgA })
    orgsList.mockResolvedValue({ orgs: [orgA] })
    batchGet.mockResolvedValue({ projects })
  })

  // Startup reads the address bar, not the router.
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('opens before the server answers', async () => {
    orgsGet.mockReturnValue(new Promise(() => {}))
    batchGet.mockReturnValue(new Promise(() => {}))
    remember()
    const { history } = mountApp('/')

    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))
    expect(document.title).toBe('First · Org A · Overview · Pug')
  })

  // React keeps a loading screen up for 300 ms once a page has suspended, which undoes what opening early gains.
  it("waits for the page's code, but not for a download that hangs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const prefetch = vi.spyOn(overview, 'prefetch').mockReturnValue(new Promise(() => {}))
      remember()
      const { store } = mountApp('/')

      await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2))
      await act(async () => {
        vi.advanceTimersByTime(PREFETCH_DEADLINE_MS / 2)
      })
      expect(store.get(bootstrapStatusAtom)).toBe('loading-org')
      await act(async () => {
        vi.advanceTimersByTime(PREFETCH_DEADLINE_MS / 2)
      })
      expect(store.get(bootstrapStatusAtom)).toBe('ready')
    } finally {
      vi.useRealTimers()
    }
  })

  it('moves on when the project it opened is gone', async () => {
    let land = (_: unknown) => {}
    batchGet.mockReturnValue(new Promise(resolve => (land = resolve)))
    const message = vi.spyOn(toast, 'message')
    remember([gone, ...projects])
    const { history } = mountApp('/')
    await waitFor(() => expect(history.at(-1)).toBe('/p/gone/overview'))

    await act(async () => land({ projects }))

    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))
    expect(screen.queryByText('Project not found')).toBeNull()
    expect(history).not.toContain('/p/gone/overview')
    expect(message).not.toHaveBeenCalled()
  })

  it('keeps the page picked from the menu when the project it opened is gone', async () => {
    let land = (_: unknown) => {}
    batchGet.mockReturnValue(new Promise(resolve => (land = resolve)))
    remember([gone, ...projects])
    const { history } = mountApp('/')
    await waitFor(() => expect(history.at(-1)).toBe('/p/gone/overview'))
    fireEvent.click(await screen.findByRole('link', { name: 'Members' }))
    expect(history.at(-1)).toBe('/p/gone/members')
    window.history.replaceState(null, '', '/p/gone/members')

    await act(async () => land({ projects }))

    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/members'))
  })

  it('says so when a linked project is gone', async () => {
    let land = (_: unknown) => {}
    batchGet.mockReturnValue(new Promise(resolve => (land = resolve)))
    remember([gone, ...projects])
    const { store, history } = mountApp('/p/gone/overview')
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('gone'))

    await act(async () => land({ projects }))

    expect(await screen.findByText('Project not found')).toBeTruthy()
    expect(history.at(-1)).toBe('/p/gone/overview')
  })

  describe('to an address with a page but no project', () => {
    let land = (_: unknown) => {}
    beforeEach(() => {
      batchGet.mockReturnValue(new Promise(resolve => (land = resolve)))
      remember([gone, ...projects])
      window.history.replaceState(null, '', '/members')
    })

    const mountUnanswered = async () => {
      const app = mountApp('/members')
      await waitFor(() => expect(batchGet).toHaveBeenCalled())
      expect(app.store.get(bootstrapStatusAtom)).toBe('loading-org')
      return app
    }

    it('keeps the page when the project it left is gone', async () => {
      const { history } = await mountUnanswered()

      await act(async () => land({ projects }))

      await waitFor(() => expect(history.at(-1)).toBe('/p/p1/members'))
    })

    it('keeps the address when the session turns out to be over', async () => {
      const { store, history } = await mountUnanswered()

      await act(async () => store.set(refreshTokenAtom, ''))

      expect(history.at(-1)).toBe('/members')
    })
  })

  it.each(['before', 'after'])('opens another org for someone removed from it, told %s it is drawn', async when => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const message = vi.spyOn(toast, 'message').mockImplementation(() => '')
    const refusal = new ConnectError('not a member of this org', Code.PermissionDenied)
    let refuse = () => {}
    orgsGet.mockImplementation(() =>
      when === 'before' ? Promise.reject(refusal) : new Promise((_, reject) => (refuse = () => reject(refusal))),
    )
    orgsList.mockResolvedValue({ orgs: [orgB] })
    const projectsOfB = [create(ProjectSchema, { id: 'b1', displayName: 'B First' })]
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      orgId === 'org-b' ? Promise.resolve({ projects: projectsOfB }) : Promise.reject(refusal),
    )
    remember()
    const { history } = mountApp('/')
    if (when === 'after') await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))

    await act(async () => refuse())

    await waitFor(() => expect(history.at(-1)).toBe('/p/b1/overview'))
    expect(message).toHaveBeenCalledExactlyOnceWith('Your previous organization is no longer available')
  })

  it('opens nothing over a sign-in that landed while its code was downloading', async () => {
    let arrive = () => {}
    const prefetch = vi.spyOn(overview, 'prefetch').mockReturnValue(new Promise(resolve => (arrive = resolve)))
    orgsGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ org: orgId === 'org-b' ? orgB : orgA }),
    )
    vi.spyOn(toast, 'success').mockImplementation(() => '')
    remember()
    const { store } = mountApp('/')
    await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2))

    await act(async () => store.set(openJoinedOrgsAtom, ['org-b']))
    await waitFor(() => expect(store.get(bootstrapStatusAtom)).toBe('ready'))
    await act(async () => arrive())

    expect(store.get(activeOrgAtom)?.id).toBe('org-b')
  })

  it('opens even when its page throws while loading', async () => {
    vi.spyOn(overview, 'prefetch').mockRejectedValue(new Error('module threw'))
    orgsGet.mockReturnValue(new Promise(() => {}))
    batchGet.mockReturnValue(new Promise(() => {}))
    remember()
    const { history } = mountApp('/')

    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))
  })

  it('opens the org a sign-in joined over it', async () => {
    orgsGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ org: orgId === 'org-b' ? orgB : orgA }),
    )
    vi.spyOn(toast, 'success').mockImplementation(() => '')
    remember()
    const { store } = mountApp('/')
    await waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

    await act(async () => store.set(openJoinedOrgsAtom, ['org-b']))

    await waitFor(() => expect(store.get(activeOrgAtom)?.id).toBe('org-b'))
    expect(orgsGet).toHaveBeenLastCalledWith({ orgId: 'org-b' })
  })

  it('remembers what is open, and nothing once the session ends', async () => {
    const store = mount()
    await waitFor(() => expect(recallWorkspace('cust-1', 'org-a')).toEqual({ org: orgA, projects }))

    act(() => store.set(refreshTokenAtom, ''))

    await waitFor(() => expect(recallWorkspace('cust-1', 'org-a')).toBeNull())
  })
})

// Through the real App: /magic-link navigates into it in the same tick the token changes hands.
describe('signing in as someone else in this tab', () => {
  const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
  const projectB = create(ProjectSchema, { id: 'p-b', displayName: 'B project' })

  beforeEach(() => {
    orgsGet.mockResolvedValue({ org: orgA })
    orgsList.mockResolvedValue({ orgs: [orgB] })
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === orgB.id ? [projectB] : projects }),
    )
    // Asked for in this browser, so that it signs in without a question.
    rememberRequestedLink('b@example.com')
    describeMagicLink.mockResolvedValue({ email: 'b@example.com' })
    completeMagicLink.mockResolvedValue({ token: jwtFor('cust-2'), refreshToken: 'refresh-2', joinedOrgIds: [] })
  })

  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it("lands on the new account's project, not the old one's", async () => {
    const { history, navigate } = mountApp('/')
    // Only a rendered router takes '/' on to the project, and the race needs one in place.
    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))
    // The page reads its token off the real URL.
    window.history.replaceState(null, '', '/magic-link?token=magic')
    act(() => navigate('/magic-link'))

    await waitFor(() => expect(history.at(-1)).toBe('/p/p-b/overview'), { timeout: 5000 })
  }, 10_000)
})

it('keeps what a toast says out of click capture', async () => {
  await act(async () => mountApp('/', { signedIn: false }))
  act(() => {
    toast.success('Added to Growth')
  })
  expect((await screen.findByText('Added to Growth')).closest('[data-pug-no-capture]')).not.toBeNull()
  toast.dismiss()
})

// Through the real App: the signed-in shell sets the title, so only a workspace that is up gets named.
describe('the tab title', () => {
  beforeEach(() => {
    orgsGet.mockResolvedValue({ org: orgA })
    orgsList.mockResolvedValue({ orgs: [orgA] })
    batchGet.mockResolvedValue({ projects })
  })

  it('names the open project and its org', async () => {
    mountApp('/')

    await waitFor(() => expect(document.title).toBe('First · Org A · Overview · Pug'))
  })

  it('goes back to Pug when the session ends', async () => {
    const { store } = mountApp('/')
    await waitFor(() => expect(document.title).toBe('First · Org A · Overview · Pug'))

    act(() => store.set(refreshTokenAtom, ''))

    await waitFor(() => expect(document.title).toBe('Pug'))
  })
})

describe('the demo', () => {
  const demoOrg = create(OrgSchema, { id: 'org-demo', displayName: 'Demo' })
  const demoProject = create(ProjectSchema, { id: 'p-demo', displayName: 'Demo project' })

  beforeEach(() => {
    orgsGet.mockResolvedValue({ org: orgA })
    orgsList.mockResolvedValue({ orgs: [demoOrg] })
    batchGet.mockImplementation(({ orgId }: { orgId: string }) =>
      Promise.resolve({ projects: orgId === demoOrg.id ? [demoProject] : projects }),
    )
    demoSignIn.mockResolvedValue({ token: jwtFor('cust-demo'), refreshToken: 'demo-refresh' })
    // No demo unless a test says otherwise, whatever a local .env sets: tests read it too.
    vi.stubEnv('VITE_DEMO_ORIGIN', '')
    vi.stubEnv('VITE_APP_ORIGIN', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    window.history.replaceState(null, '', '/')
  })

  const onDemoHost = () => {
    vi.stubEnv('VITE_DEMO_ORIGIN', window.location.origin)
    vi.stubEnv('VITE_APP_ORIGIN', 'https://app.example')
  }

  it('has no demo without its own origin, so /demo leaves a session alone', async () => {
    const { history } = mountApp('/demo')

    await waitFor(() => expect(history.at(-1)).toBe('/p/p1/overview'))
    expect(demoSignIn).not.toHaveBeenCalled()
  })

  it('has no demo without its own origin, so /demo shows a signed-out visitor sign-in', async () => {
    getAuthConfig.mockResolvedValueOnce(create(GetAuthConfigResponseSchema, {}))
    await act(async () => mountApp('/demo', { signedIn: false }))

    expect(await screen.findByLabelText('Email', {}, { timeout: 3000 })).toBeTruthy()
    expect(demoSignIn).not.toHaveBeenCalled()
  })

  it("signs out a demo session the app's origin still holds, to sign up", async () => {
    vi.stubEnv('VITE_DEMO_ORIGIN', 'https://demo.example')
    vi.stubEnv('VITE_APP_ORIGIN', window.location.origin)
    const { store } = mountApp('/')
    act(() => store.set(isDemoSessionAtom, true))

    fireEvent.click(await screen.findByRole('button', { name: 'Sign up free →' }, { timeout: 5000 }))

    await waitFor(() => expect(store.get(refreshTokenAtom)).toBe(''))
  }, 10_000)

  for (const [visitor, signedIn, customer] of [
    ['a signed-in visitor, leaving their session alone', true, 'cust-1'],
    ['a signed-out one, minting nothing here', false, undefined],
  ] as const) {
    it(`hands /demo off to its own origin, query included, for ${visitor}`, async () => {
      vi.stubEnv('VITE_DEMO_ORIGIN', 'https://demo.example')
      vi.stubEnv('VITE_APP_ORIGIN', window.location.origin)
      window.history.replaceState(null, '', '/demo?utm_source=launch')
      const replace = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
      const { store } = mountApp('/demo', { signedIn })

      await waitFor(() => expect(replace).toHaveBeenCalledWith('https://demo.example/?utm_source=launch'))
      expect(demoSignIn).not.toHaveBeenCalled()
      expect(store.get(customerIdAtom)).toBe(customer)
    })
  }

  for (const path of ['/', '/demo']) {
    it(`signs a visitor straight in on its own origin at ${path}, and sends sign-ups to the app`, async () => {
      onDemoHost()
      const { history } = mountApp(path, { signedIn: false })

      await waitFor(() => expect(history.at(-1)).toBe('/p/p-demo/overview'))
      expect(screen.getByRole('link', { name: 'Sign up free →' }).getAttribute('href')).toBe('https://app.example')
    })
  }

  it('keeps a visitor on the page they opened on its own origin', async () => {
    onDemoHost()
    const { history } = mountApp('/p/p-demo/live', { signedIn: false })

    expect(await screen.findByText('live page', {}, { timeout: 5000 })).toBeTruthy()
    expect(history.at(-1)).toBe('/p/p-demo/live')
  })

  describe('for a visitor who knew the one before', () => {
    const before = create(ProjectSchema, { id: 'p-before', displayName: 'The demo before' })
    const comeBack = (path: string) => {
      onDemoHost()
      rememberWorkspace('cust-1', { org: orgA, projects: [before] })
      const app = mountApp(path, { demo: true, lastProjectId: 'p-before' })
      const opened: (string | undefined)[] = []
      app.store.sub(activeProjectAtom, () => opened.push(app.store.get(activeProjectAtom)?.id))
      return { ...app, opened }
    }

    for (const path of ['/', '/p/p-before/overview']) {
      it(`opens from ${path} without showing that one or waiting for the list of orgs`, async () => {
        orgsList.mockReturnValue(new Promise(() => {}))
        // Late enough for a page opened from memory to show.
        batchGet.mockImplementation(async () => {
          await new Promise(resolve => setTimeout(resolve, 50))
          return { projects: [demoProject, before] }
        })
        const { store, history, opened } = comeBack(path)

        await waitFor(() => expect(history.at(-1)).toBe('/p/p-demo/overview'), { timeout: 3000 })
        expect(await screen.findByText('Demo project')).toBeTruthy()
        expect(opened).toEqual(['p-demo'])
        expect(store.get(lastProjectByOrgAtom)).toEqual({ 'org-a': 'p-demo' })
      })
    }

    it('offers a retry when the list of projects fails, and not that one', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      batchGet.mockRejectedValue(new ConnectError('down', Code.Unavailable))
      const { opened } = comeBack('/')

      expect(await screen.findByRole('button', { name: 'Retry' }, { timeout: 3000 })).toBeTruthy()
      expect(opened).toEqual([])
    })
  })

  it('hides Sign out from the demo viewer on its own origin', async () => {
    onDemoHost()
    mountApp('/', { signedIn: false })

    fireEvent.click(await screen.findByRole('button', { name: 'Account' }, { timeout: 5000 }))
    await screen.findByRole('menuitem', { name: 'Discord' })
    expect(screen.queryByRole('menuitem', { name: 'Sign out' })).toBeNull()
  })

  it('still offers Sign out to a real account on that origin', async () => {
    onDemoHost()
    mountApp('/')

    fireEvent.click(await screen.findByRole('button', { name: 'Account' }))
    expect(await screen.findByRole('menuitem', { name: 'Sign out' })).toBeTruthy()
  })

  it('offers a retry, not a sign-in, when the demo is down on its own origin, and logs why', async () => {
    onDemoHost()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    demoSignIn.mockRejectedValue(new ConnectError('demo off', Code.Unavailable))
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    mountApp('/', { signedIn: false })

    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(reload).toHaveBeenCalled()
    expect(logged).toHaveBeenCalledWith('demoSignIn failed', expect.objectContaining({ code: Code.Unavailable }))
  })
})

describe("an MCP client's consent page", () => {
  const consentPage = '/oauth/authorize?client_id=https%3A%2F%2Fclient.example%2Fmeta&state=s'
  const heading = 'client.example wants to use Pug as you'

  beforeEach(() => {
    orgsGet.mockResolvedValue({ org: orgA })
    batchGet.mockResolvedValue({ projects })
    describeAuthorization.mockResolvedValue(
      create(DescribeAuthorizationResponseSchema, {
        clientHost: 'client.example',
        clientName: 'Client',
        redirectHost: 'client.example',
        cancelUri: 'https://client.example/cb?error=access_denied',
      }),
    )
  })

  // In the router, ProjectRedirect would send it to the overview and drop the client's query.
  it('shows the request without loading a workspace, keeping the query', async () => {
    const { history } = mountApp(consentPage)

    expect(await screen.findByRole('heading', { name: heading }, { timeout: 5000 })).toBeTruthy()
    expect(describeAuthorization).toHaveBeenCalledWith({
      request: expect.objectContaining({ clientId: 'https://client.example/meta', state: 's' }),
    })
    expect(orgsGet).not.toHaveBeenCalled()
    expect(history).toEqual([consentPage])
  })

  // The session arrives as a magic link opened in another tab delivers it.
  it('signs a visitor in where they stand, then shows the request', async () => {
    getAuthConfig.mockResolvedValueOnce(create(GetAuthConfigResponseSchema, {}))
    const { store, history } = await act(async () => mountApp(consentPage, { signedIn: false }))
    await screen.findByLabelText('Email', {}, { timeout: 3000 })

    await act(async () => {
      store.set(jwtAtom, jwtFor('cust-1'))
      store.set(refreshTokenAtom, 'refresh-token')
    })

    expect(await screen.findByRole('heading', { name: heading }, { timeout: 5000 })).toBeTruthy()
    expect(history).toEqual([consentPage])
  })
})

it('marks its own text when the workspace could not be loaded', async () => {
  speakTestLanguage()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  orgsGet.mockRejectedValue(new Error('down'))
  orgsList.mockRejectedValue(new Error('down'))
  mountApp('/')
  expect(await screen.findByText(wide('Unable to load workspace'))).toBeTruthy()
  // The key opens the notifications.
  await waitFor(() => expect(unmarkedTexts()).toEqual(['Pug', 'alt+T']))
})
