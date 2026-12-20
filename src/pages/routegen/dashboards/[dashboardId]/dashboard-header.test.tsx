import { create } from '@bufbuild/protobuf'
import { render, screen } from '@testing-library/react'
import { atom, Provider } from 'jotai'
import { describe, expect, it } from 'vitest'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DashboardHeader } from './dashboard-header'

const withTiles = create(DashboardSchema, { id: 'd1', displayName: 'One', tiles: [{ id: 't1' }] })
const noop = () => {}

const mount = (Header: typeof DashboardHeader, { dashboard = withTiles, editing = false, canEdit = true } = {}) =>
  render(
    <Provider>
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
        answerTimes={atom<ReadonlyMap<string, number>>(new Map())}
        onRefresh={noop}
        canEdit={canEdit}
        onEdit={noop}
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

describe('AI setup', () => {
  it('stays out of the dashboard header', () => {
    mount(DashboardHeader)
    expect(screen.queryByText('AI setup')).toBeNull()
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
