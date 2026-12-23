import { create } from '@bufbuild/protobuf'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { Router as Location } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeOrgAtom, commitProjectsAtom } from '@/data/workspace.atoms'
import Router from './router'

vi.mock('./routegen/events/index.page', () => ({ default: () => <p>events page</p> }))
vi.mock('./routegen/members/index.page', () => ({ default: () => <p>members page</p> }))
vi.mock('./routegen/profiles/[profileId]/sessions/[sessionId]/index.page', () => ({
  default: () => <p>session page</p>,
}))
vi.mock('./routegen/profiles/[profileId]/_shell', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))

const project = create(ProjectSchema, { id: 'p1', displayName: 'First' })

const open = async (path: string, { listed = true } = {}) => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A' }))
  const list = () => store.set(commitProjectsAtom, { orgId: 'org-a', projects: [project] })
  if (listed) list()
  const { hook, navigate } = memoryLocation({ path })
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
