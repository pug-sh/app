import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RollingRange } from '@/api/genproto/common/v1/rolling_range_pb'
import { DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type InsightShare, InsightShareSchema } from '@/api/genproto/dashboard/insightshares/v1/insightshares_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { activeProjectAtom } from '@/data/workspace.atoms'
import { refusedBecause } from '@/test/rpc-errors'
import {
  createSharedChartAtom,
  deleteSharedChartAtom,
  fetchSharedChartsAtom,
  sharedChartsAtom,
  updateSharedChartAtom,
} from './shared-charts.atoms'

const { rpc, trackEvent, trackFeature } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
}))
vi.mock('@/api/rpc', async () => ({ insightSharesRPCAtom: (await import('jotai')).atom(rpc) }))
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackEvent,
  trackFeature,
}))

const link = (id: string, more: Omit<Partial<InsightShare>, '$typeName'> = {}) =>
  create(InsightShareSchema, { id, displayName: `Chart ${id}`, shareId: `share-${id}`, ...more })
const NEW = {
  displayName: 'Sign-ups',
  insight: { spec: { insightType: InsightType.TRENDS } },
  viewMode: DashboardTileViewMode.LINE,
  granularity: Granularity.DAY,
  dates: { case: 'rollingRange' as const, value: RollingRange.LAST_30_DAYS },
  allowDateChanges: false,
}

// The links that the server has, by project.
let links: Record<string, InsightShare[]>
const projectOf = ({ headers }: { headers: Record<string, string> }) => headers['x-project-id']
const change = (project: string, id: string, to: InsightShare[]) => {
  if (!links[project].some(kept => kept.id === id)) throw refusedBecause('INSIGHT_SHARE_NOT_FOUND', Code.NotFound)
  links[project] = links[project].flatMap(kept => (kept.id === id ? to : [kept]))
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  links = { proj1: [link('one'), link('two')], proj2: [] }
  rpc.list.mockImplementation(async (_, options) => ({ insightShares: [...links[projectOf(options)]] }))
  rpc.create.mockImplementation(async ({ displayName, password }, options) => {
    const made = link('new', { displayName, hasPassword: !!password })
    links[projectOf(options)].unshift(made)
    return { insightShare: made }
  })
  rpc.update.mockImplementation(async ({ id, ...rest }, options) => {
    const changed = link(id, { displayName: rest.displayName, hasPassword: !!rest.password, ...rest })
    change(projectOf(options), id, [changed])
    return { insightShare: changed }
  })
  rpc.delete.mockImplementation(async ({ id }, options) => {
    change(projectOf(options), id, [])
    return {}
  })
})

const open = (store: ReturnType<typeof createStore>, id: string) =>
  store.set(activeProjectAtom, create(ProjectSchema, { id }))
const opened = async () => {
  const store = createStore()
  open(store, 'proj1')
  await store.set(fetchSharedChartsAtom)
  return store
}
const ids = (store: ReturnType<typeof createStore>) => store.get(sharedChartsAtom)?.charts?.map(({ id }) => id)
const settle = () => new Promise(resolve => setTimeout(resolve))
const HEADERS = { headers: { 'x-project-id': 'proj1' } }

// Holds the next answer back until `arrive`, and gives it as it was when the question came.
const holdNext = (call: (typeof rpc)[keyof typeof rpc]) => {
  const answer = call.getMockImplementation()!
  let arrive = () => {}
  call.mockImplementationOnce(async (...asked) => {
    const given = await answer(...asked)
    await new Promise<void>(resolve => (arrive = resolve))
    return given
  })
  return () => arrive()
}

describe('the list of links to charts', () => {
  it('is unknown until the server has answered, then in its order', async () => {
    const store = createStore()
    open(store, 'proj1')
    const loading = store.set(fetchSharedChartsAtom)
    expect(ids(store)).toBeUndefined()
    await loading
    expect(rpc.list).toHaveBeenCalledExactlyOnceWith({}, HEADERS)
    expect(ids(store)).toEqual(['one', 'two'])
  })

  it("never shows another project's links, not even when they come late", async () => {
    const store = createStore()
    open(store, 'proj1')
    const arrive = holdNext(rpc.list)
    const late = store.set(fetchSharedChartsAtom)
    await settle()
    open(store, 'proj2')
    await store.set(fetchSharedChartsAtom)
    arrive()
    await late
    expect(ids(store)).toEqual([])

    open(store, 'proj1')
    expect(ids(store)).toBeUndefined()
  })

  it("hides a project's links as soon as another is open", async () => {
    const store = await opened()
    const arrive = holdNext(rpc.list)
    open(store, 'proj2')
    const loading = store.set(fetchSharedChartsAtom)
    await settle()
    expect(store.get(sharedChartsAtom)).toBeNull()
    arrive()
    await loading
    expect(ids(store)).toEqual([])
  })

  it('keeps the links it had when it cannot be read again, and says so', async () => {
    const store = await opened()
    rpc.list.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    await store.set(fetchSharedChartsAtom)
    expect(ids(store)).toEqual(['one', 'two'])
    expect(store.get(sharedChartsAtom)?.failed).toBe(true)

    await store.set(fetchSharedChartsAtom)
    expect(store.get(sharedChartsAtom)?.failed).toBe(false)
  })

  it('is empty on a server that is too old for such links, which is no failure', async () => {
    rpc.list.mockRejectedValue(new ConnectError('unknown service', Code.Unimplemented))
    const store = await opened()
    expect(store.get(sharedChartsAtom)).toMatchObject({ charts: [], failed: false })
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('a change of the links', () => {
  it('has a new one first at once', async () => {
    const store = await opened()
    expect(await store.set(createSharedChartAtom, { ...NEW, password: 'open sesame' })).toMatchObject({ id: 'new' })
    expect(rpc.create).toHaveBeenCalledExactlyOnceWith({ ...NEW, password: 'open sesame' }, HEADERS)
    expect(ids(store)).toEqual(['new', 'one', 'two'])
  })

  it('does not take a new one for the only one while the list was never read', async () => {
    const store = createStore()
    open(store, 'proj1')
    await store.set(createSharedChartAtom, NEW)
    expect(ids(store)).toBeUndefined()
  })

  it('sends only what changes, and keeps the place in the list', async () => {
    const store = await opened()
    await store.set(updateSharedChartAtom, { id: 'two', displayName: 'Orders' })
    expect(rpc.update).toHaveBeenCalledExactlyOnceWith({ id: 'two', displayName: 'Orders' }, HEADERS)
    expect(store.get(sharedChartsAtom)?.charts?.map(({ displayName }) => displayName)).toEqual(['Chart one', 'Orders'])
  })

  it('takes a deleted one out at once', async () => {
    const store = await opened()
    await store.set(deleteSharedChartAtom, 'one')
    expect(rpc.delete).toHaveBeenCalledExactlyOnceWith({ id: 'one' }, HEADERS)
    expect(ids(store)).toEqual(['two'])
  })

  it('is not undone by a list that was asked for before it', async () => {
    const store = await opened()
    const arrive = holdNext(rpc.list)
    const before = store.set(fetchSharedChartsAtom)
    await settle()
    await store.set(deleteSharedChartAtom, 'one')
    arrive()
    await before
    await settle()
    expect(ids(store)).toEqual(['two'])
  })

  it('brings along what others changed meanwhile', async () => {
    const store = await opened()
    links.proj1.push(link('three'))
    await store.set(deleteSharedChartAtom, 'one')
    await settle()
    expect(ids(store)).toEqual(['two', 'three'])
  })

  it('leaves the next project alone when its answer comes late', async () => {
    const store = await opened()
    const arrive = holdNext(rpc.create)
    const making = store.set(createSharedChartAtom, NEW)
    await settle()
    open(store, 'proj2')
    await store.set(fetchSharedChartsAtom)
    arrive()
    await making
    await settle()
    expect(ids(store)).toEqual([])
  })

  it('changes nothing when the server refuses', async () => {
    const store = await opened()
    const refusal = new ConnectError('down', Code.Unavailable)
    for (const call of [rpc.create, rpc.update, rpc.delete]) call.mockRejectedValue(refusal)
    await expect(store.set(createSharedChartAtom, NEW)).rejects.toBe(refusal)
    await expect(store.set(updateSharedChartAtom, { id: 'one', displayName: 'Orders' })).rejects.toBe(refusal)
    await expect(store.set(deleteSharedChartAtom, 'one')).rejects.toBe(refusal)
    expect(ids(store)).toEqual(['one', 'two'])
    expect(trackFeature).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
  })

  it('drops a link that somebody else has deleted', async () => {
    const store = await opened()
    links.proj1 = links.proj1.filter(({ id }) => id !== 'one')
    await store.set(deleteSharedChartAtom, 'one')
    expect(ids(store)).toEqual(['two'])

    links.proj1 = []
    await expect(store.set(updateSharedChartAtom, { id: 'two', displayName: 'Orders' })).rejects.toThrow()
    await settle()
    expect(ids(store)).toEqual([])
  })
})

// Whoever has the link's own id can open the chart, so the event names the chart by ours.
it('sends a new link as a share of the chart, and no later change of it', async () => {
  const store = await opened()
  await store.set(createSharedChartAtom, { ...NEW, password: 'open sesame' })
  await store.set(updateSharedChartAtom, { id: 'new', password: 'swordfish' })
  await store.set(deleteSharedChartAtom, 'new')
  expect(trackEvent.mock.calls).toEqual([['share', { contentType: 'chart', method: 'link', itemId: 'new' }]])
})

// A title, a password and an address are the customer's.
it.each([
  [
    'a new link',
    createSharedChartAtom,
    { ...NEW, password: 'open sesame' },
    ['insights.share_link', { password: 'yes', dates: 'rolling', dateChanges: 'no' }],
  ],
  [
    'one on fixed dates',
    createSharedChartAtom,
    { ...NEW, dates: { case: 'timeRange' as const, value: {} }, allowDateChanges: true },
    ['insights.share_link', { password: 'no', dates: 'fixed', dateChanges: 'yes' }],
  ],
  ['a title', updateSharedChartAtom, { id: 'one', displayName: 'Orders' }, ['shared_chart.title', undefined]],
  [
    'a password',
    updateSharedChartAtom,
    { id: 'one', password: 'swordfish' },
    ['shared_chart.password', { change: 'set' }],
  ],
  ['no password', updateSharedChartAtom, { id: 'one', password: '' }, ['shared_chart.password', { change: 'remove' }]],
  [
    'dates for others to change',
    updateSharedChartAtom,
    { id: 'one', allowDateChanges: true },
    ['shared_chart.date_changes', { change: 'allow' }],
  ],
  [
    'dates that stay',
    updateSharedChartAtom,
    { id: 'one', allowDateChanges: false },
    ['shared_chart.date_changes', { change: 'stop' }],
  ],
  ['a deleted link', deleteSharedChartAtom, 'one', ['shared_chart.delete', undefined]],
])('counts %s without its words', async (_, changeAtom, input, counted) => {
  const store = await opened()
  await store.set(changeAtom as typeof createSharedChartAtom, input as typeof NEW)
  expect(trackFeature.mock.calls.map(([feature, details]) => [feature.featureId, details])).toEqual([counted])
  expect(JSON.stringify(trackFeature.mock.calls)).not.toMatch(/Orders|Sign-ups|swordfish|sesame|share-/)
})
