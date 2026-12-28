import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { BillingStatus, GetBillingStatusResponseSchema } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { COMPOSING } from '@/test/composing'
import { jwtFor } from '@/test/jwt'
import { refusedBecause } from '@/test/rpc-errors'
import { serveByUrl } from '@/test/serve'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'

const { batchGet, projectCreate, orgsList, getBillingStatus, getUsage, getMe } = vi.hoisted(() => {
  const unresolved = () => vi.fn((): Promise<unknown> => new Promise(() => {}))
  return {
    batchGet: vi.fn(),
    projectCreate: vi.fn(),
    orgsList: vi.fn(),
    getBillingStatus: unresolved(),
    getUsage: unresolved(),
    getMe: unresolved(),
  }
})

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet, create: projectCreate }),
    orgsRPCAtom: atom({ list: orgsList }),
    // The footer's usage meter reads both; unresolved, it renders nothing.
    billingRPCAtom: atom({ getBillingStatus }),
    usageRPCAtom: atom({ getUsage }),
    // The account menu's GetMe; unresolved, its trigger stays grey.
    customersRPCAtom: atom({ getMe }),
  }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { SidebarProvider, SidebarTrigger } = await import('@/components/ui/sidebar')
const AppSidebar = (await import('@/components/layout/sidebar')).default
const { SidebarSkeleton } = await import('@/components/layout/sidebar-nav')
const { isDemoSessionAtom } = await import('@/auth/demo')
const { activeOrgAtom, activeProjectAtom, commitProjectsAtom, projectsAtom } = await import('@/data/workspace.atoms')
const { jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')
const { themeModeAtom } = await import('@/data/theme.atoms')

// Admin so the Can gate renders the create-project affordance at all.
const orgA = create(OrgSchema, { id: 'org-a', displayName: 'Org A', role: OrgRole.ADMIN })
const projects = [
  create(ProjectSchema, { id: 'p1', displayName: 'First' }),
  create(ProjectSchema, { id: 'p2', displayName: 'Second' }),
]

// Below use-mobile's breakpoint, so the sidebar renders as a sheet over the page rather than as a
// column beside it. Read once in a lazy useState initializer, so setting it before render is enough.
const MOBILE_WIDTH = 500

const mount = async (path: string) => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeOrgAtom, orgA)
  store.set(projectsAtom, projects)
  store.set(activeProjectAtom, projects[0])
  const { hook, history } = memoryLocation({ path, record: true })
  render(
    <Provider store={store}>
      <Router hook={hook}>
        <SidebarProvider>
          <SidebarTrigger />
          <AppSidebar />
        </SidebarProvider>
      </Router>
    </Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /toggle sidebar/i }))
  const nav = await screen.findByRole('link', { name: 'Insights' })
  // Only the mobile branch renders a sheet. Without this the dismissal assertions below would pass
  // against a desktop column that was never a sheet, which is what a stale innerWidth would leave.
  expect(document.querySelector('[data-mobile="true"]')).not.toBeNull()
  return { history, nav, store }
}

it('asks for a project only once the org turns out to have none', () => {
  orgsList.mockResolvedValue({ orgs: [orgA] })
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeOrgAtom, orgA)
  render(
    <Provider store={store}>
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    </Provider>,
  )
  expect(screen.getByRole('button', { name: 'Org A' })).toBeTruthy()

  act(() => {
    store.set(commitProjectsAtom, { orgId: orgA.id, projects: [] })
  })
  expect(screen.getByText('Select project')).toBeTruthy()
})

it('marks its own text', async () => {
  speakTestLanguage()
  vi.stubEnv('VITE_CHANGELOG_ENABLED', 'true')
  onTestFinished(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
  localStorage.setItem('pug:changelog', JSON.stringify({ seen: [] }))
  const release = { slug: 'a', title: '2.0', date: '2026-11-17', pinned: true, url: 'https://docs.pug.sh/changelog/a/' }
  serveByUrl({ 'https://docs.pug.sh/changelog/feed.json': JSON.stringify({ version: 1, entries: [release] }) })
  orgsList.mockResolvedValue({ orgs: [orgA, create(OrgSchema, { id: 'org-b', displayName: 'Org B' })] })
  getMe.mockResolvedValue({ customerId: 'cust-1', email: 'ana@example.com', emailVerified: true })
  getUsage.mockResolvedValue(create(GetUsageResponseSchema, { usedEvents: 120n, counted: true }))
  getBillingStatus.mockResolvedValue(
    create(GetBillingStatusResponseSchema, {
      billingEnabled: true,
      status: BillingStatus.FREE,
      includedEvents: 500n,
    }),
  )
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeOrgAtom, orgA)
  store.set(projectsAtom, projects)
  store.set(activeProjectAtom, projects[0])
  render(
    <Provider store={store}>
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    </Provider>,
  )
  await screen.findByRole('progressbar')

  const opens = async (button: HTMLElement, text: string) => {
    fireEvent.click(button)
    await screen.findByText(wide(text))
    // The names in its labels, and components/ui's own words, which a label of ours stands in for.
    expect(unmarkedTexts()).toEqual(['Org A', ', ana@example.com', 'Toggle Sidebar'])
    expect(screen.queryByRole('button', { name: 'Toggle Sidebar' })).toBeNull()
  }
  await opens(await screen.findByRole('button', { name: new RegExp(wide("What's new")) }), 'Full changelog')
  await opens(screen.getByRole('button', { name: /^Org A/ }), 'Organizations')
  await opens(screen.getByText(wide('New project')), 'Create')
  await opens(await screen.findByRole('button', { name: /ana@example.com/ }), 'Sign out')
})

describe('the menu', () => {
  const pages = (isDemo: boolean) => {
    const store = createStore()
    store.set(activeProjectAtom, projects[0])
    store.set(isDemoSessionAtom, isDemo)
    render(
      <Provider store={store}>
        <SidebarProvider>
          <SidebarSkeleton />
        </SidebarProvider>
      </Provider>,
    )
    return screen.getAllByRole('link').map(link => link.getAttribute('href'))
  }

  it('has the pages that answer questions under Research', () => {
    pages(false)
    const groups = [...document.querySelectorAll('[data-slot="sidebar-group"]')]
    const entries = groups.map(group => [...group.querySelectorAll('[data-slot="sidebar-group-label"], a')])
    expect(entries.map(group => group.map(entry => entry.textContent))).toEqual([
      ['Overview', 'Live', 'Dashboards', 'Notes'],
      ['Research', 'Insights', 'Events', 'Profiles', 'Ideas', 'Goals'],
      ['Workspace', 'Members', 'Settings'],
    ])
  })

  it('draws the names of its pages as the theme says, the open one a step bolder', () => {
    pages(false)
    const { classList } = screen.getByText('Insights')
    expect(classList).toContain('font-(family-name:--nav-font)')
    expect(classList).toContain('font-(--nav-weight)')
    expect(classList).toContain('group-data-active/menu-button:font-[calc(var(--nav-weight)+100)]')
    // The link has to be that group, or no name is ever the bolder one.
    expect(screen.getByRole('link', { name: 'Insights' }).classList).toContain('group/menu-button')
  })

  // Its settings hold the account that every visitor shares.
  it('has no settings in the demo', () => {
    expect(pages(true)).toEqual(
      ['overview', 'live', 'dashboards', 'notes', 'insights', 'events', 'profiles', 'ideas', 'goals', 'members'].map(
        page => `/p/p1/${page}`,
      ),
    )
  })
})

describe('the sidebar on mobile', () => {
  beforeEach(() => {
    window.innerWidth = MOBILE_WIDTH
    orgsList.mockResolvedValue({ orgs: [orgA] })
    batchGet.mockResolvedValue({ projects })
  })

  it('dismisses itself and navigates when a nav item is picked', async () => {
    const { history, nav } = await mount('/p/p1/overview')

    fireEvent.click(nav)

    await waitFor(() => expect(document.body.contains(nav)).toBe(false))
    expect(history).toContain('/p/p1/insights')
  })

  // Unlike what other sheets show, these are the app's own words. Click capture gets them from the column beside the
  // page too.
  it('leaves the names of its pages in click capture', async () => {
    const { nav } = await mount('/p/p1/overview')
    expect(nav.closest('[data-pug-no-capture]')).toBeNull()
  })

  it('keeps the names of the organization and the project out of click capture', async () => {
    await mount('/p/p1/overview')
    for (const name of ['Org A', 'First']) {
      expect(screen.getByText(name).closest('[data-pug-no-capture]')).not.toBeNull()
    }
  })

  // The sheet covers the page, so landing back on the page you were already on still has to reveal
  // it. Were the dismissal keyed off the location changing, this one would stay open.
  it('dismisses itself when the nav item picked is the current page', async () => {
    const { nav } = await mount('/p/p1/insights')

    fireEvent.click(nav)

    await waitFor(() => expect(document.body.contains(nav)).toBe(false))
  })

  // A dashboard or a replay is one project's own, so the other opens on its list.
  it.each([
    ['/p/p1/overview', '/p/p2/overview'],
    ['/p/p1/dashboards/d1', '/p/p2/dashboards'],
    ['/p/p1/replays/s1', '/p/p2/replays'],
  ])('dismisses itself and navigates when the project is switched on %s', async (path, to) => {
    const { history, nav } = await mount(path)

    fireEvent.click(screen.getByRole('button', { name: /Org A/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Second' }))

    await waitFor(() => expect(document.body.contains(nav)).toBe(false))
    expect(history).toContain(to)
  })

  it.each(['/p/p1/dashboards/d1', '/p/p1/replays/s1'])('stays on %s when the open project is chosen', async path => {
    const { history, nav } = await mount(path)

    fireEvent.click(screen.getByRole('button', { name: /Org A/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'First' }))

    await waitFor(() => expect(document.body.contains(nav)).toBe(false))
    expect(history).toEqual([path])
  })

  // The one guarded dismissal: it sits inside `if (project)`, so a create that returns nothing
  // leaves the sheet open rather than dismissing onto a page it never navigated to.
  it('dismisses itself and navigates when a project is created', async () => {
    const created = create(ProjectSchema, { id: 'p3', displayName: 'Third' })
    projectCreate.mockResolvedValue({ project: created })
    batchGet.mockResolvedValue({ projects: [...projects, created] })
    const { history, nav } = await mount('/p/p1/overview')

    fireEvent.click(screen.getByRole('button', { name: /Org A/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'New project' }))
    fireEvent.change(screen.getByPlaceholderText('Project name'), { target: { value: 'Third' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(document.body.contains(nav)).toBe(false))
    expect(history).toContain('/p/p3/overview')
  })

  it.each([
    ['PROJECT_NAME_TAKEN', Code.AlreadyExists, 'A project with this name already exists.'],
    ['INTERNAL', Code.Internal, 'Failed to create project'],
  ])('says why a project could not be created, for %s', async (reason, code, words) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const toastError = vi.spyOn(toast, 'error')
    projectCreate.mockReset().mockRejectedValue(refusedBecause(reason, code))
    await mount('/p/p1/overview')

    fireEvent.click(screen.getByRole('button', { name: /Org A/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const name = screen.getByPlaceholderText<HTMLInputElement>('Project name')
    fireEvent.change(name, { target: { value: 'First' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Create' })))

    expect(toastError.mock.calls.map(([message]) => message)).toEqual([words])
    // Still there to change.
    expect(name.isConnected && name.value).toBe('First')
  })

  // An input method takes the Enter that picks a word, and the Escape that drops one.
  describe.each(COMPOSING)('naming a new project, while %s', (_, composing) => {
    const typeName = async () => {
      projectCreate.mockReset().mockResolvedValue({})
      await mount('/p/p1/overview')
      fireEvent.click(screen.getByRole('button', { name: /Org A/ }))
      fireEvent.click(await screen.findByRole('button', { name: 'New project' }))
      const name = screen.getByPlaceholderText<HTMLInputElement>('Project name')
      fireEvent.change(name, { target: { value: '予約' } })
      // From this the popover knows that an Escape isn't meant for it either.
      fireEvent.compositionStart(name)
      return name
    }

    it('creates it on the next Enter, not on this one', async () => {
      const name = await typeName()

      fireEvent.keyDown(name, { key: 'Enter', ...composing })
      expect(projectCreate).not.toHaveBeenCalled()

      await act(async () => fireEvent.keyDown(name, { key: 'Enter' }))
      expect(projectCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ displayName: '予約' }))
    })

    it('keeps the name on Escape', async () => {
      const name = await typeName()

      fireEvent.keyDown(name, { key: 'Escape', ...composing })

      expect(name.isConnected).toBe(true)
      expect(name.value).toBe('予約')
    })
  })

  it('stays open when the theme is changed', async () => {
    const { nav, store } = await mount('/p/p1/overview')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))

    expect(store.get(themeModeAtom)).toBe('dark')
    expect(document.body.contains(nav)).toBe(true)
  })

  it('shows a pinned project’s mode and leaves the member’s setting alone', async () => {
    const { store } = await mount('/p/p1/overview')
    act(() => {
      store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'First', defaultTheme: 'pug#dark' }))
    })
    const toggle = screen.getByRole('button', { name: 'This project is always dark' })
    expect(toggle).toHaveProperty('disabled', true)
    fireEvent.click(toggle)
    expect(store.get(themeModeAtom)).toBe('system')
  })
})
