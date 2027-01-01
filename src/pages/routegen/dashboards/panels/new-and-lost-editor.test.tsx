import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  type InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { DataTab } from './data-tab'
import { DisplayTab } from './display-tab'

const { TRENDS, NEW_AND_LOST } = InsightType
const { TOTAL, UNIQUE_USERS } = AggregationType
const View = DashboardTileViewMode

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const counted = (aggregation: AggregationType, kind = 'purchase') => ({ event: { kind }, aggregation })
const tileOf = (spec: Spec, viewMode: DashboardTileViewMode) =>
  create(DashboardTileSchema, { id: 'tile-1', viewMode, content: { case: 'insight', value: { spec } } })

// Both columns of the editor over one draft, as the page has them.
const edit = (saved: DashboardTile) => {
  const patches: Partial<DashboardTile>[] = []
  let draft = saved
  const Editor = () => {
    const [tile, setTile] = useState(saved)
    draft = tile
    const onPatch = (patch: Partial<DashboardTile>) => {
      patches.push(patch)
      setTile(current => ({ ...current, ...patch }))
    }
    return (
      <>
        <DataTab tile={tile} onPatch={onPatch} />
        <DisplayTab tile={tile} onPatch={onPatch} />
      </>
    )
  }
  render(<Editor />)
  const spec = () => (draft.content.case === 'insight' ? draft.content.value.spec : undefined)
  return { patches, spec, view: () => draft.viewMode }
}

const button = (name: string | RegExp) => screen.queryByRole('button', { name })
const isOff = (name: string) => button(name)?.getAttribute('aria-disabled') === 'true'
const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  fireEvent.click(screen.getByRole('button', { name: option }))
}

describe('new and lost, in the tile editor', () => {
  it('writes nothing when a tile of it is only opened', () => {
    const spec = { insightType: NEW_AND_LOST, events: [counted(AggregationType.UNSPECIFIED, '')] }
    const saved = tileOf(spec, View.NEW_AND_LOST)
    expect(edit(saved).patches).toEqual([])
    expect(button('view New and lost')).toBeTruthy()
    for (const name of [/^measure/, /^legend/, 'Event', 'Formula']) expect(button(name), String(name)).toBeNull()
    expect(screen.queryByText('Compare to prior period')).toBeNull()
  })

  it('takes what a trend counts, and gives back what it leaves out', () => {
    const trend = {
      insightType: TRENDS,
      events: [counted(UNIQUE_USERS)],
      breakdowns: [{ property: '$os' }],
      breakdownLimit: 25,
      includeCookieless: true,
    }
    const tile = edit(tileOf(trend, View.AREA))
    expect(screen.getByText('break by')).toBeTruthy()
    pick('insight Trends', 'New and lost')
    expect(tile.view()).toBe(View.NEW_AND_LOST)
    expect(screen.queryByText('break by')).toBeNull()
    expect(tile.spec()).toMatchObject({
      insightType: NEW_AND_LOST,
      events: [{ event: { kind: 'purchase' }, aggregation: TOTAL }],
      breakdowns: [],
      breakdownLimit: 0,
      includeCookieless: false,
    })
    expect(isOff('Cookieless excluded')).toBe(true)

    pick('insight New and lost', 'Trends')
    expect(tile.view()).toBe(View.LINE)
    expect(tile.spec()).toMatchObject(trend)
    expect(screen.getByText('break by')).toBeTruthy()
  })

  it('has its breakdown off, with the reason', async () => {
    edit(tileOf({ insightType: NEW_AND_LOST, events: [counted(TOTAL)] }, View.NEW_AND_LOST))
    expect(isOff('Breakdown')).toBe(true)
    fireEvent.focus(screen.getByRole('button', { name: 'Breakdown' }))
    // Once more for a screen reader, hidden.
    expect(
      await screen.findByText('No breakdown here yet. A filter on the event shows one part, such as one app.', {
        ignore: '[hidden]',
      }),
    ).toBeTruthy()
  })
})
