import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it } from 'vitest'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  type InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { DataTab } from './data-tab'
import { DisplayTab } from './display-tab'

const { TRENDS } = InsightType
const { TOTAL, UNIQUE_USERS } = AggregationType
const View = DashboardTileViewMode

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const counted = (aggregation = TOTAL, kind = 'purchase') => ({ event: { kind }, aggregation })
const by = (...properties: string[]) => ({
  breakdowns: properties.map(property => ({ property })),
  breakdownLimit: properties.length > 0 ? 25 : 0,
})
const trend: Spec = { insightType: TRENDS, events: [counted()], ...by('country', 'city') }
const ofSessions = (metric = SessionMetric.SESSIONS) => ({ ...trend, events: [], session: { metric } })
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
  const isNested = () => draft.content.case === 'insight' && draft.content.value.spec?.nestBreakdowns
  return { patches, state: () => [draft.viewMode, isNested()] }
}

const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  fireEvent.click(screen.getByRole('button', { name: option }))
}
const button = (name: string) => screen.queryByRole('button', { name })
const isOff = (name: string) => button(name)?.getAttribute('aria-disabled') === 'true'
const removeBreakdown = (property: string) => {
  const chip = screen.getByText(property, { selector: 'span' }).closest('.h-7') as HTMLElement
  fireEvent.click(chip.querySelector('button') as Element)
}

it('writes nothing when its tile is only opened', () => {
  expect(edit(tileOf({ ...trend, nestBreakdowns: true }, View.SUNBURST)).patches).toEqual([])
})

// Two writes would be two steps back.
it('is a view of a trend, whose query changes with it in one write', () => {
  const tile = edit(tileOf(trend, View.LINE))
  pick('view Line', 'Sunburst')
  expect([...tile.state(), tile.patches.length]).toEqual([View.SUNBURST, true, 1])
  pick('view Sunburst', 'Pie')
  expect([...tile.state(), tile.patches.length]).toEqual([View.PIE, false, 2])
})

it('stays through an edit of what is counted', () => {
  const tile = edit(tileOf({ ...trend, nestBreakdowns: true }, View.SUNBURST))
  fireEvent.click(screen.getByText('Bots hidden'))
  expect([...tile.state(), tile.patches.length]).toEqual([View.SUNBURST, true, 1])
})

it('is a line for as long as something that it needs is missing', () => {
  const tile = edit(tileOf({ ...trend, nestBreakdowns: true }, View.SUNBURST))
  removeBreakdown('city')
  expect(tile.state()).toEqual([View.SUNBURST, false])
  expect(button('view Line')).toBeTruthy()
})

// A funnel has no row for any event.
it.each([
  ['an event', counted()],
  ['any event', { ...counted(TOTAL, ''), combineKinds: true }],
])('is back after another type of insight, for %s', (_, event) => {
  const tile = edit(tileOf({ ...trend, events: [event], nestBreakdowns: true }, View.SUNBURST))
  pick('insight Trends', 'Funnel')
  expect(tile.state()[1]).toBe(false)
  pick('insight Funnel', 'Trends')
  expect(tile.state()).toEqual([View.SUNBURST, true])
  expect(button('view Sunburst')).toBeTruthy()
})

it.each([
  ['one breakdown', { ...trend, ...by('country') }, 'Needs one event and two or more breakdowns'],
  [
    'two events',
    { ...trend, events: [counted(), counted(TOTAL, 'signup')] },
    'Needs one event and two or more breakdowns',
  ],
  ['people', { ...trend, events: [counted(UNIQUE_USERS)] }, 'Needs total events or a sum'],
  ['a formula', { ...trend, formulas: [{ expression: 'A * 2' }] }, "Doesn't go with a formula"],
  ['a bounce rate', ofSessions(SessionMetric.BOUNCE_RATE), 'Needs the number of sessions and two or more breakdowns'],
])('is off beside %s, which it says', async (_, spec, reason) => {
  edit(tileOf(spec, View.LINE))
  fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
  expect([isOff('Sunburst'), isOff('Area')]).toEqual([true, false])
  fireEvent.focus(screen.getByRole('button', { name: 'Sunburst' }))
  expect(await screen.findByText(reason)).toBeTruthy()
})

it('splits a count of sessions too, and is a line for another measure of them', () => {
  const tile = edit(tileOf(ofSessions(), View.LINE))
  pick('view Line', 'Sunburst')
  expect([...tile.state(), tile.patches.length]).toEqual([View.SUNBURST, true, 1])
  pick('measure Sessions', 'Bounce rate')
  expect(tile.state()).toEqual([View.SUNBURST, false])
  expect(button('view Line')).toBeTruthy()
})
