import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { atom, createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'

const { org } = vi.hoisted(() => ({ org: { role: 0 } }))
vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return { ...actual, activeOrgAtom: atom(() => ({ id: 'o1', ...org })) }
})
const { DashboardHeader } = await import('./dashboard-header')

beforeEach(() => {
  org.role = OrgRole.UNSPECIFIED
})

const withTiles = create(DashboardSchema, { id: 'd1', displayName: 'One', tiles: [{ id: 't1' }] })
const noop = () => {}

const answerTimes = atom<ReadonlyMap<string, number>>(new Map())
const mount = (
  Header: typeof DashboardHeader,
  { dashboard = withTiles, editing = false, canEdit = true, store = createStore() } = {},
) =>
  render(
    <Provider store={store}>
      <Header
        dashboard={dashboard}
        editing={editing}
        meta={null}
        autoFocusName={false}
        onPatchMeta={noop}
        globalTimeRange={undefined}
        globalGranularity={Granularity.UNSPECIFIED}
        onTimeRangeChange={noop}
        onGranularityChange={noop}
        answerTimes={answerTimes}
        onRefresh={noop}
        canEdit={canEdit}
        onEdit={noop}
        onDuplicate={noop}
        onRequestDelete={noop}
        deleting={false}
        shareId=""
        sharing={false}
        onTogglePublic={noop}
      />
    </Provider>,
  )

describe('the dashboard header in a narrow window', () => {
  // happy-dom lays nothing out, so this pins the two classes that keep the name and the controls apart.
  it('wraps its controls before they reach the name, and breaks a name of one long word', () => {
    mount(DashboardHeader)
    const controls = screen.getByRole('button', { name: 'Refresh dashboard' }).closest('.flex-wrap')
    expect(controls?.parentElement?.className).toContain('md:max-w-[calc(100%-15rem)]')
    expect(screen.getByRole('heading', { name: 'One' }).parentElement?.className).toContain('break-words')
  })
})

describe('the Edit button', () => {
  it('shows only to someone who may edit', () => {
    const first = mount(DashboardHeader)
    expect(screen.getByRole('button', { name: /^Edit/ })).toBeTruthy()
    first.unmount()
    mount(DashboardHeader, { canEdit: false })
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull()
  })
})

describe("the time of a dashboard's answers", () => {
  const holding = (content: 'insight' | 'markdown') =>
    create(DashboardSchema, { id: 'd1', tiles: [{ id: 't1', content: { case: content, value: {} } }] })

  it('has its room before the first answer, so the buttons beside it stay where they are', () => {
    const store = createStore()
    mount(DashboardHeader, { dashboard: holding('insight'), store })
    const time = screen.getByText(/^Updated/)
    expect(time.closest('.invisible')).toBeTruthy()

    act(() => store.set(answerTimes, new Map([['t1', Date.now() - 3 * 60_000]])))
    expect(screen.getByText('Updated 3m ago').closest('.invisible')).toBeNull()
  })

  it('takes no room on a dashboard without a chart, which never gets one', () => {
    mount(DashboardHeader, { dashboard: holding('markdown') })
    expect(screen.queryByText(/^Updated/)).toBeNull()
  })
})

describe('the notes control in the dashboard header', () => {
  const drawing = (...viewModes: DashboardTileViewMode[]) =>
    create(DashboardSchema, {
      id: 'd1',
      displayName: 'One',
      tiles: viewModes.map((viewMode, i) => ({
        id: `t${i}`,
        viewMode,
        content: { case: 'insight' as const, value: { spec: { insightType: InsightType.TRENDS } } },
      })),
    })
  const { KPI, LINE, TABLE } = DashboardTileViewMode

  it('is there when a tile draws notes', () => {
    mount(DashboardHeader, { dashboard: drawing(KPI, LINE) })
    expect(screen.getByText('notes')).toBeTruthy()
  })

  it('is not when none does', () => {
    mount(DashboardHeader, { dashboard: drawing(KPI, TABLE) })
    expect(screen.queryByText('notes')).toBeNull()
  })

  // The header then sets what the dashboard opens with, for everyone.
  it('is not while the dashboard is edited', () => {
    mount(DashboardHeader, { dashboard: drawing(LINE), editing: true })
    expect(screen.queryByText('notes')).toBeNull()
  })
})

describe('the More actions menu', () => {
  const items = async (role: OrgRole, editing = false) => {
    org.role = role
    mount(DashboardHeader, { editing })
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }))
    await screen.findByRole('menu')
    return screen.getAllByRole('menuitem').map(item => item.textContent)
  }

  it('duplicates and deletes', async () => {
    expect(await items(OrgRole.MEMBER)).toEqual(['Duplicate dashboard', 'Delete dashboard'])
  })

  // It copies the dashboard as saved, which would leave the edits on screen out.
  it('leaves Duplicate out while the dashboard is edited', async () => {
    expect(await items(OrgRole.MEMBER, true)).toEqual(['Delete dashboard'])
  })

  it('is not there for a viewer', () => {
    org.role = OrgRole.VIEWER
    mount(DashboardHeader)
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
  })
})
