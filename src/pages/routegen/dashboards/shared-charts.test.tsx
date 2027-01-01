import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code } from '@connectrpc/connect'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type InsightShare, InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { translatePage } from '@/test/page-translator'
import { refusedBecause } from '@/test/rpc-errors'
import { READ_BY_AI, READ_BY_AI_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { fetchSharedChartsAtom } from './shared-charts.atoms'

const { rpc, org, trackFeature } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), update: vi.fn(), delete: vi.fn() },
  org: { role: 0 },
  trackFeature: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return { insightSharesRPCAtom: atom(rpc), savedEventsRPCAtom: atom(savedEventsRPC) }
})
vi.mock('@/analytics/pug', () => ({ trackFeature, trackEvent: vi.fn() }))
vi.mock('@/analytics/sentry', () => ({ reportError: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const { atom } = await import('jotai')
  return {
    ...(await importOriginal<typeof import('@/data/workspace.atoms')>()),
    activeOrgAtom: atom(() => ({ id: 'o1', ...org })),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
    activeProjectTimezoneAtom: atom('UTC'),
  }
})
const { SharedCharts } = await import('./shared-charts')

const NOW = new Date('2026-12-30T10:00:00Z')
const day = (date: string) => timestampFromDate(new Date(date))
const trend = { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' } }] } }
const SIGN_UPS: MessageInitShape<typeof InsightShareSchema> = {
  id: 'l1',
  shareId: 'share-l1',
  displayName: 'New sign-ups',
  insight: trend,
  viewMode: DashboardTileViewMode.LINE,
  granularity: Granularity.DAY,
  dates: { case: 'rollingRange', value: RollingRange.LAST_30_DAYS },
  hasPassword: true,
  creatorDisplayName: 'Woof',
  createTime: day('2026-12-30T08:00:00Z'),
}
const REVENUE: MessageInitShape<typeof InsightShareSchema> = {
  id: 'l2',
  shareId: 'share-l2',
  displayName: 'Revenue by category',
  insight: trend,
  viewMode: DashboardTileViewMode.BAR_GROUPED,
  granularity: Granularity.DAY,
  dates: {
    case: 'timeRange',
    value: { from: day('2026-12-01T00:00:00Z'), to: day('2026-12-28T23:59:59.999Z') },
  },
  createTime: day('2026-12-20T08:00:00Z'),
}

// The links that the server has. It takes a change as the real one does.
let links: InsightShare[]
const kept = (id: string) => {
  const link = links.find(each => each.id === id)
  if (!link) throw refusedBecause('INSIGHT_SHARE_NOT_FOUND', Code.NotFound)
  return link
}
const writeText = vi.fn<(text: string) => Promise<void>>()

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  links = [SIGN_UPS, REVENUE].map(link => create(InsightShareSchema, link))
  rpc.list.mockImplementation(async () => ({ insightShares: links }))
  rpc.update.mockImplementation(async ({ id, password, ...change }) => {
    const before = kept(id)
    const hasPassword = password === undefined ? before.hasPassword : password !== ''
    const changed = create(InsightShareSchema, { ...before, ...change, hasPassword })
    links = links.map(link => (link.id === id ? changed : link))
    return { insightShare: changed }
  })
  rpc.delete.mockImplementation(async ({ id }) => {
    kept(id)
    links = links.filter(link => link.id !== id)
    return {}
  })
})
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, 'clipboard')
})

const open = async ({ role = OrgRole.MEMBER, query = '' } = {}) => {
  org.role = role
  const store = createStore()
  await store.set(fetchSharedChartsAtom)
  const list = (typed: string) => (
    <Provider store={store}>
      <SharedCharts query={typed} />
    </Provider>
  )
  const { rerender } = render(list(query))
  return { search: (typed: string) => rerender(list(typed)) }
}
const titles = () => links.map(({ displayName }) => displayName).filter(title => screen.queryByText(title))
const about = (title: string) => screen.getByText(title).closest('.group')?.textContent
const openMenu = async (row = 0) => {
  await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Link menu' })[row]))
  return screen.findByRole('menu')
}
const pick = async (name: string, row = 0) => {
  const menu = await openMenu(row)
  await act(async () => fireEvent.click(within(menu).getByText(name)))
}
const press = (name: string) => act(async () => fireEvent.click(screen.getByRole('button', { name })))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('the list', () => {
  it('says of each link who can open it, its dates and who made it', async () => {
    await open()
    expect(screen.getByText('Shared charts')).toBeTruthy()
    expect(about('New sign-ups')).toMatch(/^New sign-upsPasswordAlways the last 30 daysShared by Woof2h ago/)
    expect(about('Revenue by category')).toMatch(/^Revenue by categoryPublicDec 1 – Dec 2810d ago/)
  })

  it('is not there without a link', async () => {
    links = []
    await open()
    expect(document.body.textContent).toBe('')
  })

  it('has those that a search names, and goes when it names none', async () => {
    const { search } = await open({ query: ' REVENUE' })
    expect(titles()).toEqual(['Revenue by category'])
    search('nothing like it')
    expect(document.body.textContent).toBe('')
  })

  it("says when the links couldn't be loaded, and asks again", async () => {
    rpc.list.mockRejectedValueOnce(new Error('down'))
    await open()
    expect(screen.getByText("Couldn't load the links to charts.")).toBeTruthy()
    await press('Retry')
    expect(screen.queryByText("Couldn't load the links to charts.")).toBeNull()
    expect(titles()).toEqual(['New sign-ups', 'Revenue by category'])
  })

  it('still copies and deletes a link from a later version, which it can say nothing else of', async () => {
    links = [create(InsightShareSchema, { id: 'l9', shareId: 'share-l9', displayName: 'From tomorrow' })]
    await open()
    const items = within(await openMenu()).getAllByRole('menuitem')
    expect(items.map(item => item.textContent)).toEqual(['Copy link', 'Set a password', 'Delete link'])
    expect(about('From tomorrow')).toBe('From tomorrowPublic')
  })
})

// By its name, a view from a later version reads as none. Should one come as a number, the list has to stay.
it('has a chart in a view that this version of the app doesn’t know', async () => {
  links[0].viewMode = 99 as DashboardTileViewMode
  await open()
  expect(titles()).toEqual(['New sign-ups', 'Revenue by category'])
})

describe('a row that the browser has translated', () => {
  beforeEach(async () => {
    links[1].allowDateChanges = true
    await open()
    translatePage(document.body)
  })

  it('says that the link has a password now', async () => {
    await pick('Set a password', 1)
    type('Password', 'open sesame')
    await press('Save')
    expect(about('Revenue by category')).toMatch(/^Revenue by categoryPassword/)
  })

  it('no longer says that others can change the dates', async () => {
    await pick('Let others change the dates', 1)
    expect(about('Revenue by category')).toMatch(/^Revenue by categoryPublicDec 1 – Dec 2810d ago/)
  })
})

describe('the menu of a link', () => {
  it('copies the link again', async () => {
    await open()
    await pick('Copy link', 1)
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/shared/share-l2`)
    expect(toast.success).toHaveBeenCalledWith('Link copied')
  })

  it("doesn't call a link copied that the browser didn't take", async () => {
    writeText.mockRejectedValue(new Error('not allowed'))
    await open()
    await pick('Copy link')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Copy failed. Select and copy the text manually.')
  })

  it('opens the chart in Insights, on the dates that the link has now', async () => {
    await open()
    const item = within(await openMenu()).getByRole('menuitem', { name: 'Open in Insights' })
    const { pathname, searchParams } = new URL(item.getAttribute('href') ?? '', window.location.origin)
    expect(pathname).toMatch(/\/insights$/)
    expect(searchParams.get('ef')).toContain('signup')
    const asked = ['tf', 'tt'].map(name => new Date(Number(searchParams.get(name))).toISOString())
    expect(asked).toEqual(['2026-11-30T00:00:00.000Z', NOW.toISOString()])
  })

  it('opens it in Insights as the link draws it', async () => {
    links[1] = create(InsightShareSchema, { ...REVENUE, visualization: { suffix: ' orders', runningTotal: true } })
    await open()
    const item = within(await openMenu(1)).getByRole('menuitem', { name: 'Open in Insights' })
    const { search } = new URL(item.getAttribute('href') ?? '', window.location.origin)
    expect(readFilterQueryParams(search)).toMatchObject({
      look: { view: 'bar-grouped', options: { suffix: ' orders', runningTotal: true } },
      comparePrior: false,
      parseWarning: null,
    })
  })

  // Insights includes them for that event by itself.
  it('opens it without bots as a choice where it has them for its saved event', async () => {
    savedEventsRPC.list.mockResolvedValue({ savedEvents: [READ_BY_AI] })
    const spec = { insightType: InsightType.TRENDS, events: [{ event: { kind: READ_BY_AI_KIND } }], includeBots: true }
    links = [create(InsightShareSchema, { ...SIGN_UPS, insight: { spec } })]
    await open()
    const item = within(await openMenu()).getByRole('menuitem', { name: 'Open in Insights' })
    const { search } = new URL(item.getAttribute('href') ?? '', window.location.origin)
    expect(search).toContain(encodeURIComponent(READ_BY_AI_KIND))
    expect(readIncludeBotsParam(search)).toBe(false)
  })

  it('lets others change the dates, and stops that again', async () => {
    await open()
    await pick('Let others change the dates')
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l1', allowDateChanges: true })
    expect(about('New sign-ups')).toContain('Always the last 30 days · Others can change the dates')

    const item = within(await openMenu()).getByRole('menuitemcheckbox')
    expect(item.getAttribute('aria-checked')).toBe('true')
    await act(async () => fireEvent.click(item))
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l1', allowDateChanges: false })
    expect(about('New sign-ups')).not.toContain('Others can change the dates')
  })

  it('has nothing for a viewer that changes a link', async () => {
    await open({ role: OrgRole.VIEWER })
    const menu = await openMenu()
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
    expect(menu.textContent).toBe('Copy linkOpen in Insights')
  })
})

describe("a link's password", () => {
  it('is set in the row', async () => {
    await open()
    await pick('Set a password', 1)
    expect(document.activeElement).toBe(screen.getByLabelText('Password'))
    type('Password', 'short')
    await press('Save')
    expect(screen.getByText('Password must be at least 6 characters')).toBeTruthy()
    expect(rpc.update).not.toHaveBeenCalled()

    type('Password', 'open sesame')
    await press('Save')
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l2', password: 'open sesame' })
    expect(about('Revenue by category')).toMatch(/^Revenue by categoryPassword/)
    expect(screen.queryByLabelText('Password')).toBeNull()
  })

  it.each([
    ['Cancel', () => press('Cancel')],
    ['Esc', () => fireEvent.keyDown(screen.getByLabelText('New password'), { key: 'Escape' })],
  ])('stays as it is after %s', async (_, leave) => {
    await open()
    await pick('Change password')
    type('New password', 'open sesame')
    await act(async () => leave())
    expect(screen.queryByLabelText('New password')).toBeNull()
    expect(rpc.update).not.toHaveBeenCalled()
  })

  it("stays in its field when it couldn't be saved", async () => {
    rpc.update.mockRejectedValue(new Error('down'))
    await open()
    await pick('Change password')
    type('New password', 'open sesame')
    await press('Save')
    expect(toast.error).toHaveBeenCalledWith("Couldn't save the link")
    expect(screen.getByLabelText<HTMLInputElement>('New password').value).toBe('open sesame')
  })

  it('is taken away only once asked', async () => {
    await open()
    await pick('Remove password')
    expect(screen.getByText('Anyone with the link can then see this chart.')).toBeTruthy()
    expect(rpc.update).not.toHaveBeenCalled()
    await press('Remove')
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l1', password: '' })
    expect(about('New sign-ups')).toMatch(/^New sign-upsPublic/)
  })
})

describe('deleting a link', () => {
  it('asks first', async () => {
    await open()
    await pick('Delete link')
    expect(document.body.textContent).toContain(
      'Delete the link to New sign-ups? It stops working at once and never comes back.',
    )
    await press('Cancel')
    expect(titles()).toEqual(['New sign-ups', 'Revenue by category'])
    expect(rpc.delete).not.toHaveBeenCalled()

    await pick('Delete link')
    await press('Delete')
    expect(rpc.delete.mock.calls.map(([request]) => request)).toEqual([{ id: 'l1' }])
    expect(screen.queryByText('New sign-ups')).toBeNull()
    expect(titles()).toEqual(['Revenue by category'])
  })

  it("keeps the row when it couldn't be deleted", async () => {
    rpc.delete.mockRejectedValue(new Error('down'))
    await open()
    await pick('Delete link')
    await press('Delete')
    expect(toast.error).toHaveBeenCalledWith("Couldn't delete the link")
    expect(titles()).toEqual(['New sign-ups', 'Revenue by category'])
  })
})

describe('while a change of a link is under way', () => {
  // Takes each change only once it is let through.
  const hold = () => {
    const take = rpc.update.getMockImplementation()
    let letThrough = () => {}
    rpc.update.mockImplementation(async change => {
      await new Promise<void>(resolve => (letThrough = resolve))
      return take?.(change)
    })
    return () => act(async () => letThrough())
  }

  it('its menu takes no other', async () => {
    const letThrough = hold()
    await open()
    await pick('Let others change the dates')
    const menu = await openMenu()
    const taken = () =>
      Array.from(menu.querySelectorAll('[role^="menuitem"]:not([aria-disabled="true"])'), item => item.textContent)
    expect(taken()).toEqual(['Copy link', 'Open in Insights'])
    await letThrough()
    expect(taken()).toHaveLength(6)
  })

  it('a password waits for it, and stays in its field', async () => {
    const letThrough = hold()
    await open()
    await pick('Change password')
    type('New password', 'open sesame')
    await pick('Let others change the dates')
    await press('Save')
    expect(rpc.update.mock.calls.map(([change]) => change)).toEqual([{ id: 'l1', allowDateChanges: true }])

    await letThrough()
    await press('Save')
    expect(rpc.update.mock.lastCall?.[0]).toEqual({ id: 'l1', password: 'open sesame' })
  })
})
