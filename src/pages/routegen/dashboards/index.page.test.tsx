import { create } from '@bufbuild/protobuf'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { clearSchemaCache } from '@/hooks/use-global-filter-schema'
import { routes } from '@/pages/routes'
import { rows } from '@/test/event-picker'
import { holdsReloadBack } from '@/test/lost-on-reload'
import { refusedBecause } from '@/test/rpc-errors'
import { OLD_TRIAL, READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP_KIND, TRACKED, TRACKED_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { copyOfDashboard, writeCopied } from './copied'

const { rpc, listLinks, getFilterSchema, reportError } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), get: vi.fn(), create: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  listLinks: vi.fn(),
  getFilterSchema: vi.fn(),
  reportError: vi.fn(),
}))
vi.mock('@/analytics/sentry', () => ({ reportError }))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    savedEventsRPCAtom: atom(savedEventsRPC),
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    dashboardsRPCAtom: atom(rpc),
    insightsRPCAtom: atom({ getFilterSchema }),
    insightSharesRPCAtom: atom({ list: listLinks }),
  }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.ADMIN }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})
const Dashboards = (await import('./index.page')).default

const growth = create(DashboardSchema, { id: 'd1', displayName: 'Growth', shareId: 's1' })
const saved = create(DashboardSchema, {
  id: 'd1',
  displayName: 'Growth',
  shareId: 's1',
  tiles: [
    { id: 't1', displayName: 'Added elsewhere', content: { case: 'markdown', value: { body: 'Launch on Monday' } } },
  ],
})

const open = async () => {
  const [page] = await act(async () => [
    render(
      <Provider store={createStore()}>
        <Dashboards />
      </Provider>,
    ),
  ])
  return page
}
const choose = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Dashboard menu' }))
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc.list.mockReset().mockResolvedValue({ dashboards: [growth] })
  rpc.get.mockReset().mockResolvedValue({ dashboard: saved })
  rpc.create.mockReset().mockImplementation(async fields => ({
    dashboard: create(DashboardSchema, { ...fields, id: 'new' }),
  }))
  rpc.upsert.mockReset().mockResolvedValue({ dashboard: growth })
  rpc.delete.mockReset().mockResolvedValue({})
  listLinks.mockReset().mockResolvedValue({ insightShares: [] })
  clearSchemaCache()
  getFilterSchema
    .mockReset()
    .mockResolvedValue(create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup' }, { name: 'order_paid' }] }))
  reportError.mockReset()
  window.history.replaceState(null, '', '/p/p1/dashboards')
})

it('loads the code of the page its rows open', async () => {
  const prefetch = vi.spyOn(routes['/p/:projectId/dashboards/:dashboardId'].component, 'prefetch')
  await open()
  expect(prefetch).toHaveBeenCalled()
})

it('has the links to charts below the dashboards, and not before them', async () => {
  listLinks.mockResolvedValue({
    insightShares: [create(InsightShareSchema, { id: 'l1', displayName: 'New sign-ups' })],
  })
  let answer = (_: unknown) => {}
  rpc.list.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  await open()
  expect(listLinks).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('New sign-ups')).toBeNull()

  await act(async () => answer({ dashboards: [growth] }))
  expect(screen.getByText('Growth').compareDocumentPosition(screen.getByText('New sign-ups'))).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  )
  fireEvent.change(screen.getByPlaceholderText('Search dashboards'), { target: { value: 'sign' } })
  expect(screen.queryByText('Growth')).toBeNull()
  expect(screen.getByText('New sign-ups')).toBeTruthy()
})

it('duplicates a dashboard as it is saved now, not as the list read it', async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(success).toHaveBeenCalled())
  expect(success.mock.calls[0]).toMatchObject(['Created Copy of Growth', { description: "The copy isn't public." }])
  expect(rpc.upsert.mock.calls[0]?.[0]).toMatchObject({
    id: 'new',
    tiles: [{ id: '', displayName: 'Added elsewhere' }],
  })
})

it('says when a dashboard could not be duplicated', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  rpc.upsert.mockRejectedValue(new Error('down'))
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(reportError).toHaveBeenCalled()
})

it('creates no copy of a dashboard the server would not save, and says what to fix in it', async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  const events = Array.from({ length: 51 }, () => ({ event: { kind: 'page_view' } }))
  const crowded = { case: 'insight' as const, value: { spec: { insightType: InsightType.TRENDS, events } } }
  const tiles = [...saved.tiles, { id: 't2', displayName: 'Visitors', content: crowded }]
  rpc.get.mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd1', displayName: 'Growth', tiles }) })
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(failure.mock.calls[0]?.[0]).toBe('Fix the query in Visitors. A chart can have at most 50 events.')
  expect(rpc.create).not.toHaveBeenCalled()
  expect(reportError).not.toHaveBeenCalled()
})

it("creates no copy of a dashboard with a chart the server can't read, and says which", async () => {
  const failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  const orders = { id: 't2', displayName: 'Orders', content: { case: 'unreadable' as const, value: {} } }
  const tiles = [...saved.tiles, orders]
  rpc.get.mockResolvedValue({ dashboard: create(DashboardSchema, { id: 'd1', displayName: 'Growth', tiles }) })
  await open()
  await choose('Duplicate')
  await waitFor(() => expect(failure).toHaveBeenCalled())
  expect(failure.mock.calls[0]?.[0]).toBe("This dashboard can't be copied right now, because Orders can't be shown.")
  expect(rpc.create).not.toHaveBeenCalled()
  expect(reportError).not.toHaveBeenCalled()
})

it('makes one copy however often it is asked while making it', async () => {
  const success = vi.spyOn(toast, 'success').mockReturnValue(1)
  let answer = (_: unknown) => {}
  rpc.get.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
  await open()
  await choose('Duplicate')
  await choose('Duplicate')
  expect(rpc.get).toHaveBeenCalledTimes(1)
  await act(async () => answer({ dashboard: saved }))
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
  await choose('Duplicate')
  await waitFor(() => expect(success).toHaveBeenCalledTimes(2))
})

it('keeps its rows when a refresh fails, and says so until one works', async () => {
  vi.spyOn(toast, 'success').mockReturnValue(1)
  await open()
  rpc.list.mockRejectedValueOnce(new Error('down'))
  await choose('Duplicate')
  expect(await screen.findByText('Failed to load dashboards')).toBeTruthy()
  expect(screen.getByText('Growth')).toBeTruthy()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
  expect(screen.queryByText('Failed to load dashboards')).toBeNull()
})

it('drops a deleted row even when the refresh after it fails', async () => {
  await open()
  rpc.list.mockRejectedValueOnce(new Error('down'))
  await choose('Delete')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })))
  expect(rpc.delete).toHaveBeenCalled()
  expect(screen.queryByText('Growth')).toBeNull()
})

describe('a dashboard from elsewhere', () => {
  const failure = vi.fn()
  beforeEach(() => {
    vi.spyOn(toast, 'error').mockImplementation(failure.mockReset())
  })

  const sales = create(DashboardSchema, {
    id: 'd9',
    displayName: 'Sales',
    description: 'How the shop does',
    tiles: [
      {
        id: 't9',
        displayName: 'Signups',
        content: {
          case: 'insight',
          value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'sign_up' } }] } },
        },
      },
    ],
  })
  const copied = (projectId?: string, displayName = 'Sales') =>
    writeCopied({ dashboard: copyOfDashboard(create(DashboardSchema, { ...sales, displayName })), projectId })

  const settle = () => new Promise(resolve => setTimeout(resolve, 20))
  // Whether the browser is left to paste it too.
  const paste = async (text: string, target: Element = document.body) => {
    const [left] = await act(async () => {
      const isLeft = fireEvent.paste(target, { clipboardData: { getData: () => text } })
      await settle()
      return [isLeft]
    })
    return left
  }
  const panel = () => within(screen.getByRole('form', { name: 'Paste dashboard' }))
  const createIt = () => act(async () => fireEvent.click(panel().getByRole('button', { name: 'Create dashboard' })))
  const kinds = () => rpc.upsert.mock.calls.map(([{ tiles }]) => tiles[0].content.value.spec.events[0].event.kind)

  it('is created with an event of this project for the one it lacks, and opened', async () => {
    await open()
    await paste(copied())
    expect(panel().getByText('1 tile')).toBeTruthy()
    expect(panel().getByRole('button', { name: /^sign_up event signup$/ })).toBeTruthy()
    expect(rpc.create).not.toHaveBeenCalled()
    // The browser holds what was pasted nowhere else.
    expect(holdsReloadBack()).toBe(true)

    fireEvent.change(panel().getByRole('textbox', { name: 'Dashboard name' }), { target: { value: ' Shop ' } })
    await createIt()
    expect(rpc.create.mock.calls[0]?.[0]).toMatchObject({ displayName: 'Shop', description: 'How the shop does' })
    expect(rpc.upsert.mock.calls[0]?.[0]).toMatchObject({ id: 'new', displayName: 'Shop', tiles: [{ id: '' }] })
    expect(kinds()).toEqual(['signup'])
    expect(window.location.pathname).toBe('/p/p1/dashboards/new')
  })

  it('waits for a name before a paste creates anything, and has nothing to ask of its own project', async () => {
    await open()
    await paste(copied('p1', 'Growth'))
    expect(getFilterSchema).not.toHaveBeenCalled()
    expect(panel().queryByRole('table')).toBeNull()
    const name = panel().getByRole<HTMLInputElement>('textbox', { name: 'Dashboard name' })
    // The project has a Growth already.
    expect(name.value).toBe('Copy of Growth')
    expect(document.activeElement).toBe(name)
    fireEvent.change(name, { target: { value: ' ' } })
    fireEvent.submit(screen.getByRole('form'))
    expect(panel().getByRole('button', { name: 'Create dashboard' }).getAttribute('aria-disabled')).toBe('true')

    fireEvent.click(panel().getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('form')).toBeNull()
    expect(rpc.create).not.toHaveBeenCalled()
  })

  it('stays up when it could not be created, to try again', async () => {
    rpc.upsert.mockRejectedValueOnce(new Error('down'))
    await open()
    await paste(copied())
    await createIt()
    expect(failure.mock.calls[0]?.[0]).toBe('Failed to create dashboard')
    expect(rpc.delete.mock.calls[0]?.[0]).toMatchObject({ id: 'new' })
    await createIt()
    expect(window.location.pathname).toBe('/p/p1/dashboards/new')
  })

  // WebKit goes on with the paste once the name has focus, and all of the text would land in it.
  it('is pasted only here, not into the name as well', async () => {
    await open()
    expect(await paste('{"type":"other"}')).toBe(true)
    expect(await paste(copied('p1'))).toBe(false)
    expect(await paste(copied('p1'), panel().getByRole('textbox', { name: 'Dashboard name' }))).toBe(false)
  })

  it("doesn't bring back somebody who left while it was created", async () => {
    let answer = (_: unknown) => {}
    rpc.upsert.mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
    const { unmount } = await open()
    await paste(copied())
    await createIt()
    unmount()
    window.history.replaceState(null, '', '/p/p1/events')
    await act(async () => answer({ dashboard: growth }))
    expect(window.location.pathname).toBe('/p/p1/events')
  })

  // The words for this reason advise a shorter time range, which a lookup doesn't have.
  it("says only that the project's own names can't be had, and asks for them again", async () => {
    const refusal = refusedBecause('QUERY_TOO_MUCH_MEMORY', Code.ResourceExhausted)
    getFilterSchema.mockRejectedValueOnce(refusal)
    await open()
    await paste(copied())
    expect(failure.mock.calls).toEqual([["Failed to look up this project's events. Try again."]])
    expect(reportError).toHaveBeenCalledWith(refusal)
    expect(screen.queryByRole('form')).toBeNull()
    await paste(copied())
    expect(panel().getByRole('table')).toBeTruthy()
  })

  it('says nothing of a lookup that fails once somebody has left', async () => {
    let fail = (_: unknown) => {}
    getFilterSchema.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const { unmount } = await open()
    await paste(copied())
    unmount()
    fail(new Error('down'))
    await settle()
    expect(reportError).toHaveBeenCalled()
    expect(failure).not.toHaveBeenCalled()
  })

  describe('with a saved event', () => {
    const counting = (...kinds: string[]) => {
      const spec = { insightType: InsightType.TRENDS, events: kinds.map(kind => ({ event: { kind } })) }
      const tiles = [{ displayName: 'Signups', content: { case: 'insight' as const, value: { spec } } }]
      const dashboard = copyOfDashboard(create(DashboardSchema, { displayName: 'Growth', tiles }))
      return writeCopied({ dashboard, savedNames: { [SIGNED_UP_KIND]: 'Signed up' } })
    }

    beforeEach(() => {
      const savedEvents = [TRACKED, OLD_TRIAL]
      savedEventsRPC.list.mockReset().mockResolvedValue(create(ListResponseSchema, { savedEvents }))
    })

    it('offers the ones of this project in its place', async () => {
      await open()
      await paste(counting(SIGNED_UP_KIND))
      expect(panel().getByText(/A chart without one draws nothing\.$/)).toBeTruthy()
      fireEvent.click(panel().getByRole('button', { name: /^Signed up event Pick an event$/ }))
      expect(rows()).toEqual(['Tracked an order | none yet', 'signup | 0', 'order_paid | 0'])
      fireEvent.click(screen.getByRole('option', { name: /^Tracked an order/ }))
      expect(panel().getByRole('button', { name: /^Signed up event Tracked an order$/ })).toBeTruthy()
      fireEvent.click(panel().getByRole('button', { name: 'Remove Tracked an order' }))
      expect(panel().getByRole('button', { name: /^Signed up event Pick an event$/ })).toBeTruthy()

      fireEvent.click(panel().getByRole('button', { name: /^Signed up event Pick an event$/ }))
      fireEvent.click(screen.getByRole('option', { name: /^Tracked an order/ }))
      await createIt()
      expect(kinds()).toEqual([TRACKED_KIND])
    })

    it('is created with the bots that the one in its place needs', async () => {
      savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [READ_BY_AI] }))
      await open()
      await paste(counting(SIGNED_UP_KIND))
      fireEvent.click(panel().getByRole('button', { name: /^Signed up event Pick an event$/ }))
      fireEvent.click(screen.getByRole('option', { name: /^Read by an assistant/ }))
      await createIt()
      expect(kinds()).toEqual([READ_BY_AI_KIND])
      expect(rpc.upsert.mock.calls[0]?.[0].tiles[0].content.value.spec.includeBots).toBe(true)
    })

    it('offers none for an event, which other charts can have too', async () => {
      await open()
      await paste(counting(SIGNED_UP_KIND, 'refund'))
      expect(panel().getByText(/its charts may stay empty until the project sends it\.$/)).toBeTruthy()
      fireEvent.click(panel().getByRole('button', { name: /^refund event Keep the name$/ }))
      expect(rows()).toEqual(['signup | 0', 'order_paid | 0'])
    })
  })

  it("filters by the person's property that is picked for one", async () => {
    getFilterSchema.mockResolvedValue(
      create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup' }], profilePropertyKeys: [{ name: 'tier' }] }),
    )
    const plan = { property: 'plan', source: PropertySource.PROFILE, operator: FilterOperator.EQUALS, value: 'pro' }
    const spec = {
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'signup' } }],
      filterGroups: [{ filters: [plan] }],
    }
    const paying = create(DashboardSchema, {
      displayName: 'Paying',
      tiles: [{ displayName: 'Signups', content: { case: 'insight', value: { spec } } }],
    })
    await open()
    await paste(writeCopied({ dashboard: copyOfDashboard(paying) }))
    fireEvent.click(panel().getByRole('button', { name: /^plan profile Keep the name$/ }))
    fireEvent.click(await screen.findByRole('option', { name: /tier/ }))
    await createIt()
    const [{ tiles }] = rpc.upsert.mock.calls[0]
    expect(tiles[0].content.value.spec.filterGroups[0].filters[0]).toMatchObject({ ...plan, property: 'tier' })
  })
})
