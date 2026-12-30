import { create } from '@bufbuild/protobuf'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Router as Location } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { type Project, ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { isDemoSessionAtom } from '@/auth/demo'
import { activeOrgAtom, commitProjectsAtom, missingProjectAtom } from '@/data/workspace.atoms'
import { speakTestLanguage, unmarkedTexts, wide } from '@/test/test-language'
import Router from './router'

const page = vi.hoisted(() => ({ fails: false }))
vi.mock('./routegen/events/index.page', () => ({
  default: () => {
    if (page.fails) throw new Error('down')
    return <p>events page</p>
  },
}))
vi.mock('./routegen/members/index.page', () => ({ default: () => <p>members page</p> }))
vi.mock('./routegen/insights/index.page', () => ({ default: () => <p>insights page</p> }))
vi.mock('./routegen/dashboards/index.page', () => ({ default: () => <p>dashboards page</p> }))
vi.mock('./routegen/profiles/index.page', () => ({ default: () => <p>profiles page</p> }))
vi.mock('./routegen/profiles/[profileId]/sessions/[sessionId]/index.page', () => ({
  default: () => <p>session page</p>,
}))
vi.mock('./routegen/profiles/[profileId]/_shell', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))

const project = create(ProjectSchema, { id: 'p1', displayName: 'First' })

type Setup = {
  listed?: boolean
  projects?: Project[]
  missing?: { projectId: string; unchecked: boolean }
  demo?: boolean
}

const open = async (address: string, { listed = true, projects = [project], missing, demo }: Setup = {}) => {
  const store = createStore()
  if (demo) store.set(isDemoSessionAtom, true)
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A' }))
  const list = () => store.set(commitProjectsAtom, { orgId: 'org-a', projects })
  if (listed) list()
  if (missing) store.set(missingProjectAtom, missing)
  const [path, searchPath] = address.split('?')
  const { hook, history, navigate } = memoryLocation({ path, searchPath, record: true })
  await act(async () =>
    render(
      <Provider store={store}>
        <Location hook={hook}>
          <div data-slot="sidebar-inset" data-testid="panel">
            <Router />
          </div>
        </Location>
      </Provider>,
    ),
  )
  return {
    panel: screen.getByTestId('panel'),
    history,
    navigate: (to: string) => act(async () => navigate(to)),
    list: () => act(async () => void list()),
  }
}

it('holds a page back until its project is here', async () => {
  // Downloads the page's code, or that alone would hold it back.
  await open('/p/p1/events')
  await screen.findByText('events page')
  cleanup()

  const { list } = await open('/p/p1/events', { listed: false })
  expect(screen.queryByText('events page')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Events' })).toBeTruthy()
  await list()
  expect(screen.getByText('events page')).toBeTruthy()
})

// The server builds the demo anew as another project, and people keep addresses of the one before.
describe('an address of an earlier demo', () => {
  for (const [address, page, text] of [
    ['/p/before/events', '/p/p1/events', 'events page'],
    ['/p/before/insights?type=funnel', '/p/p1/insights?type=funnel', 'insights page'],
    ['/p/before/insights/?type=funnel', '/p/p1/insights?type=funnel', 'insights page'],
    ['/p/before/dashboards/board-1', '/p/p1/dashboards', 'dashboards page'],
    ['/p/before/profiles/person-1', '/p/p1/profiles', 'profiles page'],
    ['/p/before/profiles/person-1/sessions/session-1', '/p/p1/profiles', 'profiles page'],
  ]) {
    it(`opens ${page} for ${address}`, async () => {
      const { history } = await open(address, { demo: true })

      expect(await screen.findByText(text)).toBeTruthy()
      expect(history).toEqual([page])
    })
  }

  it('does so too once the start has found the project missing', async () => {
    const missing = { projectId: 'before', unchecked: false }
    const { history } = await open('/p/before/events', { demo: true, missing })

    await waitFor(() => expect(history).toEqual(['/p/p1/events']))
    expect(screen.queryByText('Project not found')).toBeNull()
  })
})

it("has a page of its own for a link to a chart, under Insights' heading", async () => {
  await open('/p/p1/insights/open')

  expect(await screen.findByText("Couldn't open this chart")).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Insights' })).toBeTruthy()
  expect(screen.queryByText('insights page')).toBeNull()
})

it('opens a page at its top, wherever the last one was scrolled to', async () => {
  const { panel, navigate } = await open('/p/p1/events')
  await screen.findByText('events page')
  panel.scrollTop = 500

  await navigate('/p/p1/members')
  await screen.findByText('members page')
  expect(panel.scrollTop).toBe(0)
})

it("opens a person's pages and a phone's at their top too", async () => {
  const { panel, navigate } = await open('/p/p1/events')
  const scrollers = [panel, document.documentElement]
  for (const scroller of scrollers) scroller.scrollTop = 500

  await navigate('/p/p1/profiles/u1/sessions/s1')
  expect(scrollers.map(scroller => scroller.scrollTop)).toEqual([0, 0])
})

it("keeps the place when a session's other view opens", async () => {
  const { panel, navigate } = await open('/p/p1/profiles/u1/sessions/s1')
  await screen.findByText('session page')
  panel.scrollTop = 500

  await navigate('/p/p1/profiles/u1/sessions/s1/journey')
  await screen.findByText('session page')
  expect(panel.scrollTop).toBe(500)
})

describe('in another language', () => {
  beforeEach(() => {
    speakTestLanguage()
  })

  it.each([
    [false, 'Project not found'],
    [true, "Couldn't open this project"],
  ])('marks its own text for a project it has not got, unchecked: %s', async (unchecked, title) => {
    await open('/p/p9/events', { missing: { projectId: 'p9', unchecked } })
    expect(screen.getByText(wide(title))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('marks its own text for an org with no projects', async () => {
    await open('/', { projects: [] })
    expect(screen.getByText(wide('No projects yet'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })

  it('marks its own text for a page that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    page.fails = true
    onTestFinished(() => {
      page.fails = false
    })
    await open('/p/p1/events')
    expect(await screen.findByText(wide('Something went wrong on this page'))).toBeTruthy()
    expect(unmarkedTexts()).toEqual([])
  })
})
