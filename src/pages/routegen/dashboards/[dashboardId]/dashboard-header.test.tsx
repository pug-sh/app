import { create } from '@bufbuild/protobuf'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { atom, Provider } from 'jotai'
import { useLayoutEffect } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardSchema, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { DashboardHeader } from './dashboard-header'

const withTiles = create(DashboardSchema, { id: 'd1', displayName: 'One', tiles: [{ id: 't1' }] })
const noop = () => {}

// The page's text at its first commit, before an effect could load storage and hide the link.
const mount = (Header: typeof DashboardHeader, { dashboard = withTiles, editing = false } = {}) => {
  let firstCommit = ''
  const FirstCommit = () => {
    useLayoutEffect(() => {
      firstCommit = document.body.textContent ?? ''
    }, [])
    return null
  }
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
        onEdit={noop}
        onRequestDelete={noop}
        deleting={false}
        shareId=""
        sharing={false}
        onTogglePublic={noop}
      />
      <FirstCommit />
    </Provider>,
  )
  return firstCommit
}

// A page load, not a second mount: getOnInit reads storage when the atom is built, at import, so only
// fresh modules see what the last load stored.
const reload = async () => {
  cleanup()
  vi.resetModules()
  return mount((await import('./dashboard-header')).DashboardHeader)
}

describe('AI setup in the dashboard header', () => {
  it('is offered on a dashboard that already has tiles', () => {
    mount(DashboardHeader)
    expect(screen.getByRole('link', { name: 'AI setup' })).toBeTruthy()
  })

  // A link that flashes back for a commit on every load reads as never dismissed.
  it('stays dismissed on later loads, from their first commit', async () => {
    mount(DashboardHeader)
    fireEvent.click(screen.getByRole('button', { name: 'Hide AI setup' }))
    expect(screen.queryByText('AI setup')).toBeNull()

    expect(await reload()).not.toContain('AI setup')
    expect(screen.queryByText('AI setup')).toBeNull()
  })
})

describe('the dashboard header in a narrow window', () => {
  // happy-dom lays nothing out, so this pins the two classes that keep the name and the controls apart.
  it('wraps its controls before they reach the name, and breaks a name of one long word', () => {
    mount(DashboardHeader)
    const controls = screen.getByRole('button', { name: 'Hide AI setup' }).closest('.flex-wrap')
    expect(controls?.parentElement?.className).toContain('md:max-w-[calc(100%-15rem)]')
    expect(screen.getByRole('heading', { name: 'One' }).parentElement?.className).toContain('break-words')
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
