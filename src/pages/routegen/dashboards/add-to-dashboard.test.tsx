import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TimeRangePreset } from '@/api/genproto/common/v1/time_pb'
import {
  DashboardSchema,
  type DashboardsServiceAddTilesRequest,
  type DashboardsServiceUpsertRequest,
  DashboardTileInputSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { DASHBOARD_TIME_RANGE_PRESETS, DEFAULT_INSIGHTS_RANGE } from '@/lib/date-presets'
import { refusedBecause } from '@/test/rpc-errors'

const { rpc, project, track } = vi.hoisted(() => ({
  rpc: { list: vi.fn(), get: vi.fn(), create: vi.fn(), addTiles: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  project: { id: 'p1' },
  track: vi.fn(),
}))
vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), dashboardsRPCAtom: atom(rpc) }
})
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeOrgAtom: atom({ id: 'o1', role: OrgRole.MEMBER }),
    activeProjectAtom: atom({ id: 'p1', displayName: 'P1' }),
    // Read fresh each time, as a workspace that moves on would have it.
    projectHeaderAtom: atom(get => {
      get(tick)
      return { 'x-project-id': project.id }
    }),
  }
})
vi.mock('@/analytics/pug', () => ({ trackFeature: track, trackEvent: vi.fn(), analyticsEnabled: false }))

const { tick } = await vi.hoisted(async () => {
  const { atom } = await import('jotai')
  return { tick: atom(0) }
})
const { AddToDashboard } = await import('./add-to-dashboard')
const { addToDashboardAtom, duplicateDashboardAtom } = await import('./dashboard.atoms')

const growth = create(DashboardSchema, { id: 'd1', displayName: 'Growth' })
const quarter = create(DashboardSchema, {
  id: 'd2',
  displayName: 'Quarter',
  defaultTimeRange: TimeRangePreset.LAST_90_DAYS,
  shareId: 's1',
})
const tile = create(DashboardTileInputSchema, { displayName: 'Signups' })
const feature = { featureId: 'test.add', featureName: 'Add' }
const range = (preset: TimeRangePreset) => DASHBOARD_TIME_RANGE_PRESETS.find(({ value }) => value === preset)?.resolve()

const open = async (props: { shown?: TimeRange; excludeId?: string } = {}) => {
  const shown = 'shown' in props ? props.shown : DEFAULT_INSIGHTS_RANGE()
  const onClose = vi.fn()
  await act(async () => {
    render(
      <Provider>
        <AddToDashboard tile={tile} range={shown} feature={feature} excludeId={props.excludeId} onClose={onClose} />
      </Provider>,
    )
  })
  return onClose
}
const names = () => screen.getAllByRole('option').map(option => option.textContent)
// The toast lands a few steps after the click.
const pick = (name: RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('option', { name }))
    await new Promise(resolve => setTimeout(resolve))
  })
const type = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } })
const added = () => rpc.addTiles.mock.calls.map(([request]) => request as DashboardsServiceAddTilesRequest)

let success: ReturnType<typeof vi.spyOn>
let failure: ReturnType<typeof vi.spyOn>
const toasted = () => success.mock.calls.at(-1) as unknown as [string, { description?: string }]

beforeEach(() => {
  project.id = 'p1'
  track.mockReset()
  success = vi.spyOn(toast, 'success').mockReturnValue(1)
  failure = vi.spyOn(toast, 'error').mockReturnValue(1)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  rpc.list.mockReset().mockResolvedValue({ dashboards: [growth, quarter] })
  rpc.create
    .mockReset()
    .mockImplementation(async fields => ({ dashboard: create(DashboardSchema, { ...fields, id: 'new' }) }))
  rpc.addTiles.mockReset().mockResolvedValue({ tiles: [] })
  rpc.upsert.mockReset().mockResolvedValue({ dashboard: growth })
  rpc.delete.mockReset().mockResolvedValue({})
})

describe('the list of dashboards', () => {
  it('finds one by name, and marks a public one', async () => {
    await open()
    expect(names()).toEqual(['Growth', 'QuarterPublic', 'New dashboard'])
    type('QUAR')
    expect(names()).toEqual(['QuarterPublic', 'New dashboard “QUAR”'])
  })

  it('marks one whose link has a password as such', async () => {
    const locked = create(DashboardSchema, { ...quarter, hasSharePassword: true })
    rpc.list.mockResolvedValue({ dashboards: [growth, locked] })
    await open()
    expect(names()).toEqual(['Growth', 'QuarterPassword', 'New dashboard'])
  })

  it('leaves out the dashboard the tile is on', async () => {
    await open({ excludeId: 'd1' })
    expect(names()).toEqual(['QuarterPublic', 'New dashboard'])
  })

  it('says when it could not be read, and reads it again', async () => {
    rpc.list.mockRejectedValueOnce(new Error('down'))
    await open()
    expect(screen.queryByRole('option')).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(names()).toContain('Growth')
  })

  it('waits while it reads again after a failure, and calls no project empty meanwhile', async () => {
    rpc.list.mockRejectedValueOnce(new Error('down')).mockReturnValueOnce(new Promise(() => {}))
    await open()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(screen.queryByText('No dashboards yet')).toBeNull()
    expect(screen.queryByRole('option')).toBeNull()
  })
})

describe('adding to a dashboard', () => {
  it('sends the tile there, closes, and says where it went', async () => {
    const onClose = await open()
    await pick(/Growth/)
    expect(onClose).toHaveBeenCalled()
    expect(added()).toMatchObject([{ dashboardId: 'd1', tiles: [{ displayName: 'Signups' }] }])
    expect(toasted()[0]).toBe('Added to Growth')
    expect(track.mock.calls).toEqual([[feature]])
    expect(rpc.create).not.toHaveBeenCalled()
  })

  it("names the dashboard's range only when the chart was showing another", async () => {
    await open()
    await pick(/Growth/)
    expect(toasted()[1].description).toBeUndefined()
    await pick(/Quarter/)
    expect(toasted()[1].description).toBe('It shows the last 90 days there, as the rest of the dashboard does.')
  })

  it('says nothing about a range for a text tile', async () => {
    await open({ shown: undefined })
    await pick(/Quarter/)
    expect(toasted()[1].description).toBeUndefined()
  })

  it('says why the server refused', async () => {
    rpc.addTiles.mockRejectedValue(refusedBecause('DASHBOARD_TILE_LIMIT', Code.InvalidArgument))
    await open()
    await pick(/Growth/)
    expect(failure.mock.calls[0]?.[0]).toBe('A dashboard holds at most 100 tiles.')
    expect(failure.mock.calls[0]?.[1]).not.toHaveProperty('action')
    expect(success).not.toHaveBeenCalled()
    expect(track).not.toHaveBeenCalled()
    expect(rpc.delete).not.toHaveBeenCalled()
  })

  it('offers the dashboard to check when no answer came back', async () => {
    rpc.addTiles.mockRejectedValue(new ConnectError('Failed to fetch'))
    await open()
    await pick(/Growth/)
    expect(failure.mock.calls[0]).toMatchObject([
      'Failed to add to the dashboard',
      { description: 'The tile may be there anyway. Check before you add it again.', action: { label: 'Open' } },
    ])
  })
})

describe('adding to a new dashboard', () => {
  it('names it what was typed and gives it the range on screen', async () => {
    await open({ shown: range(TimeRangePreset.LAST_30_DAYS) })
    type(' Launch ')
    await pick(/New dashboard/)
    expect(rpc.create.mock.calls[0]?.[0]).toMatchObject({
      displayName: 'Launch',
      defaultTimeRange: TimeRangePreset.LAST_30_DAYS,
    })
    expect(added()).toMatchObject([{ dashboardId: 'new' }])
    expect(toasted()).toMatchObject(['Added to Launch', { description: undefined }])
  })

  it('cuts a long name to the limit', async () => {
    await open()
    type('n'.repeat(160))
    await pick(/New dashboard/)
    expect(rpc.create.mock.calls[0]?.[0].displayName).toBe('n'.repeat(150))
  })

  it('fills and cleans up in the project it started in', async () => {
    const store = createStore()
    rpc.create.mockImplementation(async () => {
      project.id = 'p2'
      store.set(tick, 1)
      return { dashboard: create(DashboardSchema, { id: 'new' }) }
    })
    rpc.addTiles.mockRejectedValue(new Error('down'))
    const target = { newName: 'Launch', defaultTimeRange: TimeRangePreset.UNSPECIFIED }
    await expect(store.set(addToDashboardAtom, { target, tile, feature })).rejects.toThrow('down')
    const p1 = { headers: { 'x-project-id': 'p1' } }
    expect(rpc.addTiles.mock.calls[0]?.[1]).toEqual(p1)
    expect(rpc.delete.mock.calls[0]?.[1]).toEqual(p1)
  })

  it('leaves no empty dashboard behind when the tile is refused', async () => {
    const refused = refusedBecause('DASHBOARD_TILE_LIMIT', Code.InvalidArgument)
    rpc.addTiles.mockRejectedValue(refused)
    rpc.delete.mockRejectedValue(new Error('down'))
    await open()
    await pick(/New dashboard/)
    expect(rpc.delete.mock.calls[0]?.[0]).toMatchObject({ id: 'new' })
    expect(failure.mock.calls[0]?.[0]).toBe('A dashboard holds at most 100 tiles.')
    expect(track).not.toHaveBeenCalled()
  })
})

describe('duplicating a dashboard', () => {
  const content = { case: 'markdown' as const, value: { body: 'By plan' } }
  const source = create(DashboardSchema, {
    id: 'd2',
    displayName: 'Quarter',
    description: 'By quarter',
    shareId: 's1',
    defaultTimeRange: TimeRangePreset.LAST_90_DAYS,
    defaultGranularity: Granularity.WEEK,
    tiles: [
      { id: 't1', displayName: 'A', content, position: { x: 0, y: 0, w: 36, h: 18 } },
      { id: 't2', displayName: 'B', content, position: { x: 36, y: 0, w: 36, h: 18 } },
    ],
  })
  beforeEach(() => rpc.get.mockReset().mockResolvedValue({ dashboard: source }))
  const copied = () => rpc.upsert.mock.calls[0]?.[0] as DashboardsServiceUpsertRequest

  it('saves every tile as new, where it was', async () => {
    await createStore().set(duplicateDashboardAtom, source.id)
    expect(copied()).toMatchObject({
      id: 'new',
      displayName: 'Copy of Quarter',
      description: 'By quarter',
      defaultTimeRange: TimeRangePreset.LAST_90_DAYS,
      defaultGranularity: Granularity.WEEK,
      tiles: [
        { id: '', displayName: 'A', content, position: { x: 0, y: 0, w: 36, h: 18 } },
        { id: '', displayName: 'B', content, position: { x: 36, y: 0, w: 36, h: 18 } },
      ],
    })
    expect(copied().expectedUpdateTime).toBeUndefined()
    expect(source.tiles.map(({ id }) => id)).toEqual(['t1', 't2'])
  })

  it('keeps a long name inside the limit without cutting an emoji in two', async () => {
    rpc.get.mockResolvedValue({ dashboard: create(DashboardSchema, { displayName: '\u{1F600}'.repeat(150) }) })
    await createStore().set(duplicateDashboardAtom, 'd2')
    expect([...copied().displayName]).toHaveLength(150)
    expect(copied().displayName).toMatch(/\u{1F600}$/u)
  })

  it('deletes the empty copy when the tiles cannot be saved', async () => {
    rpc.upsert.mockRejectedValue(new Error('down'))
    await expect(createStore().set(duplicateDashboardAtom, source.id)).rejects.toThrow('down')
    expect(rpc.delete.mock.calls[0]?.[0]).toMatchObject({ id: 'new' })
    expect(track).not.toHaveBeenCalled()
  })

  it('stays in its project when the workspace moves on meanwhile', async () => {
    const store = createStore()
    rpc.get.mockImplementation(async () => {
      project.id = 'p2'
      store.set(tick, 1)
      return { dashboard: source }
    })
    await store.set(duplicateDashboardAtom, source.id)
    const p1 = { headers: { 'x-project-id': 'p1' } }
    for (const call of [rpc.get, rpc.create, rpc.upsert]) expect(call.mock.calls[0]?.[1]).toEqual(p1)
    await waitFor(() => expect(rpc.list).toHaveBeenCalled())
  })
})
