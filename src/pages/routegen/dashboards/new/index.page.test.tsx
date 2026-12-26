import { create } from '@bufbuild/protobuf'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  DashboardSchema,
  type DashboardsServiceUpsertRequest,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { jwtAtom } from '@/auth/jwt.atoms'
import { activeOrgAtom, activeProjectAtom } from '@/data/workspace.atoms'
import { jwtFor } from '@/test/jwt'

const { createRPC, upsert, get, list, trackEvent } = vi.hoisted(() => ({
  createRPC: vi.fn(),
  upsert: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
  trackEvent: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom({ create: createRPC, upsert, get, list }),
    annotationsRPCAtom: atom({ list: async () => ({ annotations: [] }) }),
    insightsRPCAtom: atom({ getFilterSchema: async () => create(GetFilterSchemaResponseSchema) }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => true }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent,
}))

const NewDashboard = (await import('./index.page')).default

const project = (id: string) => create(ProjectSchema, { id, displayName: id })

const open = async (projectId = 'p1', role = OrgRole.MEMBER, customerId = 'c1') => {
  const store = createStore()
  store.set(jwtAtom, jwtFor(customerId))
  store.set(activeOrgAtom, create(OrgSchema, { id: 'o1', role }))
  store.set(activeProjectAtom, project(projectId))
  await act(async () => {
    render(
      <Provider store={store}>
        <NewDashboard />
      </Provider>,
    )
  })
  return store
}

const rename = (name: string) => {
  const field = screen.getByText('Untitled dashboard', { selector: '[contenteditable="true"]' })
  field.textContent = name
  fireEvent.input(field)
}

const save = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
const draftKey = () => Object.keys(localStorage).find(name => name.startsWith('pug:dashboard-draft:')) ?? ''

// Holds Create until the test lets it answer.
const holdCreate = () => {
  let answer = () => {}
  createRPC.mockReturnValue(
    new Promise(resolve => {
      answer = () => resolve({ dashboard: create(DashboardSchema, { id: 'd9', displayName: 'Revenue' }) })
    }),
  )
  return () => act(async () => answer())
}
const nameField = (name: string) => screen.queryByText(name, { selector: '[contenteditable="true"]' })

beforeEach(() => {
  localStorage.clear()
  trackEvent.mockReset()
  window.history.replaceState(null, '', '/p/p1/dashboards/new')
  createRPC.mockReset().mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd9', displayName: 'Revenue' }) })
  upsert.mockReset().mockImplementation(async (request: DashboardsServiceUpsertRequest) => ({
    dashboard: create(DashboardSchema, { id: request.id, displayName: request.displayName }),
  }))
  get.mockReset().mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd9', displayName: 'Revenue' }) })
  list.mockReset().mockResolvedValue({ dashboards: [] })
})

describe('a new dashboard', () => {
  it('stores nothing while it is only open', async () => {
    await open()
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
    expect(createRPC).not.toHaveBeenCalled()
  })

  it('is created by its first Save, under the name it was given', async () => {
    await open()
    rename('Revenue')
    await save()

    expect(createRPC).toHaveBeenCalledTimes(1)
    expect(createRPC.mock.calls[0]?.[0]).toMatchObject({ displayName: 'Revenue' })
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'd9', displayName: 'Revenue' })
    await waitFor(() => expect(window.location.pathname).toBe('/p/p1/dashboards/d9'))
  })

  it('keeps what was added when it is opened again', async () => {
    await open()
    rename('Revenue')
    cleanup()
    await open()
    expect(nameField('Revenue')).toBeTruthy()
  })

  describe('with Add tile pressed', () => {
    const press = () => fireEvent.click(screen.getAllByRole('button', { name: 'Add tile' })[0])
    // Which edge of the list the page was scrolled to, each time.
    const scrollsToList = () => {
      const stops: unknown[] = []
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options) {
        if (this.textContent?.startsWith('Add a tile')) stops.push((options as ScrollIntoViewOptions).block)
      })
      return stops
    }

    // The list is there all along, but below a phone's first screen.
    it('is scrolled to its list of tiles, and not before', async () => {
      const stops = scrollsToList()
      await open()
      await new Promise(resolve => setTimeout(resolve, 300))
      expect(stops).toEqual([])
      press()
      await waitFor(() => expect(stops).toEqual(['start']))
    })

    it('is scrolled to a list that is open already', async () => {
      await open()
      fireEvent.click(screen.getByText('Big number (KPI)'))
      const stops = scrollsToList()
      press()
      await waitFor(() => expect(stops).toEqual(['start']))
      press()
      await waitFor(() => expect(stops).toEqual(['start', 'start']))
    })
  })

  it('counts an added tile as one change', async () => {
    await open()
    fireEvent.click(screen.getByText('Big number (KPI)'))
    expect(screen.getByText('1 change')).toBeTruthy()
  })

  it('leaves without storing anything on Discard', async () => {
    await open()
    rename('Revenue')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }))

    expect(createRPC).not.toHaveBeenCalled()
    await waitFor(() => expect(window.location.pathname).toBe('/p/p1/dashboards'))
    cleanup()
    await open()
    expect(nameField('Untitled dashboard')).toBeTruthy()
  })

  it('is created once when its first save fails after the create', async () => {
    upsert.mockRejectedValueOnce(new Error('down'))
    await open()
    rename('Revenue')
    await save()
    await save()

    expect(createRPC).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls.map(([request]) => request.id)).toEqual(['d9', 'd9'])
  })

  it('is created once when its first save fails and an edit before it is undone', async () => {
    upsert.mockRejectedValueOnce(new Error('down'))
    await open()
    rename('Revenue')
    await save()
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    act(() => fireEvent.keyDown(document.body, { key: 'z', metaKey: true }))
    rename('Revenue again')
    await save()

    expect(createRPC).toHaveBeenCalledTimes(1)
    expect(upsert.mock.calls.map(([request]) => request.id)).toEqual(['d9', 'd9'])
  })

  it("saves its tiles without waiting on the list's refresh", async () => {
    list.mockReturnValue(new Promise(() => {}))
    await open()
    rename('Revenue')
    await save()
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'd9' })
  })

  it("leaves another tab's new dashboard alone when its own save lands", async () => {
    const answerCreate = holdCreate()
    await open()
    rename('Revenue')
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    // Meanwhile another tab discards this one and starts its own.
    const key = draftKey()
    const theirs = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), startedAt: 1 })
    act(() => {
      localStorage.setItem(key, theirs)
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: theirs }))
    })
    await answerCreate()

    expect(upsert).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(key)).toBe(theirs)
  })

  it('saves no tiles into the project switched to while it was created', async () => {
    const answerCreate = holdCreate()
    const store = await open()
    rename('Revenue')
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    await act(async () => store.set(activeProjectAtom, project('p2')))
    await answerCreate()
    expect(upsert).not.toHaveBeenCalled()

    // Back in its own project, the next Save fills the dashboard it created.
    cleanup()
    createRPC.mockClear()
    await open()
    await save()
    expect(createRPC).not.toHaveBeenCalled()
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'd9', displayName: 'Revenue' })
  })

  it("doesn't open the unsaved dashboard of whoever used this browser before", async () => {
    await open('p1', OrgRole.MEMBER, 'c1')
    rename('Revenue')
    cleanup()
    await open('p1', OrgRole.MEMBER, 'c2')
    expect(nameField('Untitled dashboard')).toBeTruthy()
  })

  it('is created once when Save is pressed again while it saves', async () => {
    let created = (_: unknown) => {}
    createRPC.mockReturnValue(new Promise(resolve => (created = resolve)))
    await open()
    rename('Revenue')
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    await act(async () => created({ dashboard: create(DashboardSchema, { id: 'd9', displayName: 'Revenue' }) }))

    expect(createRPC).toHaveBeenCalledTimes(1)
  })

  it("doesn't open another project's unsaved dashboard", async () => {
    await open('p2')
    rename('Revenue')
    cleanup()
    await open('p1')
    expect(nameField('Untitled dashboard')).toBeTruthy()
  })

  it('opens a draft a newer build stored', async () => {
    await open()
    rename('Revenue')
    cleanup()
    const key = draftKey()
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}')
    localStorage.setItem(key, JSON.stringify({ ...stored, draft: { ...stored.draft, fieldFromLater: 1 } }))
    await open()
    expect(nameField('Revenue')).toBeTruthy()
  })

  it('leaves for the list when another tab saves or discards it', async () => {
    await open()
    rename('Revenue')
    const key = draftKey()
    act(() => {
      localStorage.removeItem(key)
      window.dispatchEvent(new StorageEvent('storage', { key, newValue: null }))
    })
    await waitFor(() => expect(window.location.pathname).toBe('/p/p1/dashboards'))
  })

  it('counts no view before it exists', async () => {
    await open()
    rename('Revenue')
    await save()
    expect(trackEvent).not.toHaveBeenCalledWith('dashboard_viewed', expect.anything())
  })

  it("tells a viewer they can't create one", async () => {
    await open('p1', OrgRole.VIEWER)
    expect(screen.getByText("Your role can't create dashboards")).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
  })
})
