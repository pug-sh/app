import { create } from '@bufbuild/protobuf'
import { act, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { expect, it, vi } from 'vitest'
import { Router as Location } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { activeOrgAtom, activeProjectAtom, commitProjectsAtom } from '@/data/workspace.atoms'
import Router from '@/pages/router'

vi.mock('./settings-layout', () => ({ default: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('./project/index.page', () => ({ default: () => <p>project tab</p> }))
vi.mock('./organization/index.page', () => ({ default: () => <p>organization tab</p> }))
vi.mock('./billing/index.page', () => ({ default: () => <p>billing tab</p> }))
vi.mock('./account/index.page', () => ({ default: () => <p>account tab</p> }))

// Bookmarks, docs and emails name tabs that are now part of another, and a docs link names no project.
it.each([
  ['/p/p1/settings', 'project'],
  ['/p/p1/settings/general', 'project'],
  ['/p/p1/settings/api-keys', 'project'],
  ['/settings/api-keys', 'project'],
  ['/p/p1/settings/sso', 'organization'],
  ['/p/p1/settings/usage', 'billing'],
  ['/p/p1/settings/ai-connections', 'account'],
])('opens %s on the %s tab', async (path, tab) => {
  const store = createStore()
  const project = create(ProjectSchema, { id: 'p1', displayName: 'First' })
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A' }))
  store.set(commitProjectsAtom, { orgId: 'org-a', projects: [project] })
  store.set(activeProjectAtom, project)
  const { hook, history } = memoryLocation({ path, record: true })
  await act(async () =>
    render(
      <Provider store={store}>
        <Location hook={hook}>
          <Router />
        </Location>
      </Provider>,
    ),
  )

  expect(await screen.findByText(`${tab} tab`)).toBeTruthy()
  // Replaced, so Back doesn't return to an address that only sends you on.
  expect(history).toEqual([`/p/p1/settings/${tab}`])
})
