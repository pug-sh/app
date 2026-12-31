import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, it } from 'vitest'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { DataTab } from './data-tab'
import { DisplayTab } from './display-tab'

const { LINE, AREA, BAR_GROUPED, BAR_STACKED, TABLE, SUNBURST } = DashboardTileViewMode
const { DAY, WEEK, MONTH, MINUTE } = Granularity

const row = (kind: string, hidden = false) => ({ event: { kind }, aggregation: AggregationType.TOTAL, hidden })
const tileOf = (
  spec: MessageInitShape<typeof InsightQuerySpecSchema> = {},
  viewMode = LINE,
  visualization: MessageInitShape<typeof VisualizationOptionsSchema> = {},
) =>
  create(DashboardTileSchema, {
    id: 'tile-1',
    viewMode,
    visualization,
    content: {
      case: 'insight',
      value: { spec: { insightType: InsightType.TRENDS, events: [row('signup')], includeUsualRange: true, ...spec } },
    },
  })

// Both columns of the editor over one draft, as the page has them.
const edit = (saved: DashboardTile, granularity = DAY) => {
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
        <DataTab tile={tile} onPatch={onPatch} granularity={granularity} />
        <DisplayTab tile={tile} onPatch={onPatch} granularity={granularity} />
      </>
    )
  }
  render(<Editor />)
  const spec = () => (draft.content.case === 'insight' ? draft.content.value.spec : undefined)
  return { patches, spec, state: () => [spec()?.includeUsualRange, patches.length] }
}
const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  fireEvent.click(screen.getByRole('button', { name: option }))
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const box = () => screen.getByRole('checkbox', { name: 'Usual range' })
const isOn = () => box().getAttribute('aria-checked') === 'true'
const isOff = () => box().getAttribute('aria-disabled') === 'true' || box().hasAttribute('data-disabled')

it('writes nothing when its tile is only opened', () => {
  expect(edit(tileOf()).patches).toEqual([])
  expect([isOn(), isOff()]).toEqual([true, false])
})

// Two writes would be two steps back.
it('is one write each time its box is ticked', () => {
  const tile = edit(tileOf({ includeUsualRange: false }))
  expect(isOn()).toBe(false)
  fireEvent.click(box())
  expect([isOn(), ...tile.state()]).toEqual([true, true, 1])
  fireEvent.click(box())
  expect([isOn(), ...tile.state()]).toEqual([false, false, 2])
})

it('stays through an edit of what is counted, also when it was ticked just now', () => {
  const tile = edit(tileOf({ includeUsualRange: false }))
  fireEvent.click(box())
  fireEvent.click(screen.getByText('Bots hidden'))
  expect([isOn(), ...tile.state()]).toEqual([true, true, 2])
})

// A sunburst without its breakdowns is a line, and is still stored as a sunburst, which has no range.
it('stores the view that its tile is drawn in, or the next edit would take it off again', () => {
  const tile = edit(tileOf({ includeUsualRange: false }, SUNBURST))
  expect([isOn(), isOff()]).toEqual([false, false])
  fireEvent.click(box())
  expect(tile.patches).toMatchObject([{ viewMode: LINE }])
  fireEvent.click(screen.getByText('Bots hidden'))
  expect([isOn(), ...tile.state()]).toEqual([true, true, 2])
})

// A copy made by spreading would have undefined where the editor reads the default of what was never set.
it.each([
  ['its box', () => fireEvent.click(box())],
  ['what is counted', () => fireEvent.click(screen.getByText('Bots hidden'))],
  ['the view', () => pick('view Line', 'Bar (grouped)')],
])('leaves a query with all its defaults after an edit of %s', (_, change) => {
  const tile = edit(tileOf())
  change()
  expect(tile.patches).toHaveLength(1)
  expect(tile.spec()?.retentionMeasure).toBe(RetentionMeasure.UNSPECIFIED)
})

// The server takes it off such a tile when it saves it.
it('goes with a view that has no line, in one write', () => {
  const tile = edit(tileOf())
  pick('view Line', 'Area')
  expect([isOn(), ...tile.state()]).toEqual([true, true, 1])
  pick('view Area', 'Bar (grouped)')
  expect([isOn(), ...tile.state()]).toEqual([false, false, 2])
})

it('goes with another type of insight, and has to be ticked again after it', () => {
  const tile = edit(tileOf())
  pick('insight Trends', 'Funnel')
  expect(tile.state()[0]).toBe(false)
  pick('insight Funnel', 'Trends')
  expect([isOn(), isOff(), tile.state()[0]]).toEqual([false, false, false])
})

it('waits under an average, which has none', () => {
  const tile = edit(tileOf())
  press('7-day average')
  expect([isOn(), isOff(), ...tile.state()]).toEqual([false, true, true, 1])
  press('None')
  expect([isOn(), isOff(), ...tile.state()]).toEqual([true, false, true, 2])
})

const twoEvents = { events: [row('signup'), row('purchase')], includeUsualRange: false }
it.each<[string, DashboardTile, Granularity, string]>([
  ['bars', tileOf({}, BAR_GROUPED), DAY, 'Needs a line or area chart'],
  ['stacked bars', tileOf({}, BAR_STACKED), DAY, 'Needs a line or area chart'],
  ['a table', tileOf({}, TABLE), DAY, 'Needs a line or area chart'],
  ['two events', tileOf(twoEvents), DAY, 'Needs one event and no breakdown'],
  [
    'a formula beside a line',
    tileOf({ ...twoEvents, formulas: [{ expression: 'B / A' }] }),
    DAY,
    'Needs one formula, every event hidden and no breakdown',
  ],
  ['a running total', tileOf({}, AREA, { runningTotal: true }), WEEK, 'Not with an average or a running total'],
  ['a board of months', tileOf(), MONTH, 'Only by hour, day or week'],
  ['a board of minutes', tileOf(), MINUTE, 'Only by hour, day or week'],
])('is off for %s, which it says', (_, tile, granularity, reason) => {
  edit(tile, granularity)
  expect([isOn(), isOff()]).toEqual([false, true])
  expect(screen.getByRole('checkbox', { description: reason })).toBe(box())
})
