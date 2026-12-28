import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { getDefaultStore } from 'jotai'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { GetFilterSchemaResponseSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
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
import { filterSchemaAtom } from '../../events/filter-schema.atoms'
import { DataTab } from './data-tab'
import { DisplayTab } from './display-tab'

const { TRENDS, FUNNEL, RETENTION, HOW_OFTEN, WEEKDAY_HOUR } = InsightType
const { UNSPECIFIED, TOTAL, UNIQUE_USERS, SUM, AVG } = AggregationType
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
  return { patches, spec, type: () => spec()?.insightType, view: () => draft.viewMode }
}

const pick = (chip: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: chip }))
  fireEvent.click(screen.getByRole('button', { name: option }))
}
const button = (name: string) => screen.queryByRole('button', { name })
const isOff = (name: string) => button(name)?.getAttribute('aria-disabled') === 'true'

it.each([
  ['how often', { insightType: HOW_OFTEN, events: [counted(UNSPECIFIED)] }, View.HOW_OFTEN],
  ['the hours of a week', { insightType: WEEKDAY_HOUR, events: [counted(UNSPECIFIED)] }, View.WEEKDAY_HOUR],
])('writes nothing when a tile of %s is only opened', (_, spec, view) => {
  expect(edit(tileOf(spec, view)).patches).toEqual([])
})

describe('how often, in the tile editor', () => {
  const split = { breakdowns: [{ property: '$os' }], breakdownLimit: 25 }

  it('takes the event of a trend without its breakdown, which the trend has again after it', () => {
    const tile = edit(tileOf({ insightType: TRENDS, events: [counted(UNIQUE_USERS)], ...split }, View.AREA))
    pick('insight Trends', 'How often')
    expect(tile.view()).toBe(View.HOW_OFTEN)
    expect(tile.spec()).toMatchObject({ insightType: HOW_OFTEN, events: [{ aggregation: TOTAL }], breakdowns: [] })
    expect(tile.spec()?.breakdownLimit).toBe(0)
    expect(button('Breakdown')).toBeNull()
    expect(button('view How often')).toBeTruthy()

    pick('insight How often', 'Trends')
    expect(tile.view()).toBe(View.LINE)
    expect(tile.spec()).toMatchObject({ insightType: TRENDS, events: [{ aggregation: UNIQUE_USERS }], ...split })
  })

  it('adds up a property once one is picked', () => {
    const tile = edit(tileOf({ insightType: HOW_OFTEN, events: [counted(TOTAL)] }, View.HOW_OFTEN))
    pick('measure Times per person', 'Sum per person')
    expect(tile.spec()?.events).toMatchObject([{ aggregation: SUM }])
    expect(screen.getByText('Select a property to run this aggregation.')).toBeTruthy()
  })
})

describe('the hours of a week, in the tile editor', () => {
  const trend = (...events: Spec['events'] & object) => ({ insightType: TRENDS, events })
  const hours = () => tileOf({ insightType: WEEKDAY_HOUR, events: [counted(TOTAL)] }, View.WEEKDAY_HOUR)

  // Two writes would be two steps back, the first of them to a line under the name of the hours.
  it('are a view of a trend, which changes with what is asked in one write', () => {
    const tile = edit(tileOf(trend(counted(UNSPECIFIED)), View.LINE))
    pick('view Line', 'Weekday and hour')
    expect([tile.type(), tile.view(), tile.patches.length]).toEqual([WEEKDAY_HOUR, View.WEEKDAY_HOUR, 1])
    expect(button('insight Trends')).toBeTruthy()

    pick('view Weekday and hour', 'Area')
    expect([tile.type(), tile.view(), tile.patches.length]).toEqual([TRENDS, View.AREA, 2])
  })

  it('stay through an edit, with no other measure, no breakdown and no formula beside them', () => {
    const tile = edit(hours())
    fireEvent.click(screen.getByText('Bots hidden'))
    expect(tile.spec()).toMatchObject({ insightType: WEEKDAY_HOUR, includeBots: true })
    expect(tile.patches.map(Object.keys)).toEqual([['content']])

    fireEvent.click(screen.getByRole('button', { name: 'measure Total events' }))
    expect(['Total events', 'Unique users', 'Avg per user', 'Sum', 'Median'].map(isOff)).toEqual([
      false,
      false,
      true,
      true,
      true,
    ])
    expect(isOff('Breakdown')).toBe(true)
    expect(button('Formula')).toBeNull()
  })

  it('go with the trend, which is a line after another type', () => {
    const tile = edit(hours())
    pick('insight Trends', 'Funnel')
    expect([tile.type(), tile.view()]).toEqual([FUNNEL, View.LINE])
    pick('insight Funnel', 'Trends')
    expect([tile.type(), tile.view()]).toEqual([TRENDS, View.LINE])
  })

  // Retention can ask about any event with a filter. In a trend that row waits for its event, and isn't in the query.
  it('are a line again once a row that waited for its event has one', async () => {
    const filters = [{ property: 'plan', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'pro' }]
    const tile = edit(tileOf({ insightType: RETENTION, events: [{ event: { filters } }, counted(TOTAL)] }, View.LINE))
    const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup' }] })
    await act(async () => getDefaultStore().set(filterSchemaAtom, schema))
    pick('insight Retention', 'Trends')
    pick('view Line', 'Weekday and hour')
    expect([tile.type(), tile.spec()?.events.length]).toEqual([WEEKDAY_HOUR, 1])

    fireEvent.click(screen.getByRole('button', { name: 'Event' }))
    fireEvent.click(screen.getByRole('option', { name: /signup/ }))
    expect([tile.type(), tile.view(), tile.spec()?.events.length]).toEqual([TRENDS, View.LINE, 2])
  })

  // The query has no formula without an event for it to read, though its row stays in the form.
  it('stay beside a formula with no event left, and are a line with it again once there is one', async () => {
    const tile = edit(tileOf({ ...trend(counted(TOTAL)), formulas: [{ expression: 'A * 2' }] }, View.LINE))
    const schema = create(GetFilterSchemaResponseSchema, { events: [{ name: 'signup' }] })
    await act(async () => getDefaultStore().set(filterSchemaAtom, schema))
    // A button that clears something holds an icon alone.
    fireEvent.click(screen.getAllByRole('button', { name: '' })[0])
    pick('view Line', 'Weekday and hour')
    fireEvent.click(screen.getByText('Bots hidden'))
    expect([tile.type(), tile.view()]).toEqual([WEEKDAY_HOUR, View.WEEKDAY_HOUR])
    expect(tile.spec()).toMatchObject({ events: [], formulas: [], includeBots: true })

    fireEvent.click(screen.getByRole('button', { name: 'Event' }))
    fireEvent.click(screen.getByRole('option', { name: /signup/ }))
    expect([tile.type(), tile.view()]).toEqual([TRENDS, View.LINE])
    // Which event it reads is for whoever took the first one away to say.
    expect(tile.spec()).toMatchObject({ events: [{ event: { kind: 'signup' } }], formulas: [{ expression: '? * 2' }] })
  })

  it.each([
    ['two events', trend(counted(TOTAL), counted(TOTAL, 'signup')), 'Needs one event and no breakdown'],
    ['a formula', { ...trend(counted(TOTAL)), formulas: [{ expression: 'A * 2' }] }, "Doesn't go with a formula"],
    ['an average', trend({ ...counted(AVG), aggregationProperty: 'amount' }), 'Needs total events or unique users'],
  ])('are off beside %s, which they say', async (_, spec, reason) => {
    edit(tileOf(spec, View.LINE))
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect([isOff('Weekday and hour'), isOff('Area')]).toEqual([true, false])
    fireEvent.focus(screen.getByRole('button', { name: 'Weekday and hour' }))
    expect(await screen.findByText(reason)).toBeTruthy()
  })

  it('are no view of sessions', () => {
    edit(tileOf({ insightType: TRENDS, session: { metric: SessionMetric.SESSIONS } }, View.LINE))
    fireEvent.click(screen.getByRole('button', { name: 'view Line' }))
    expect([!!button('Area'), !!button('Weekday and hour')]).toEqual([true, false])
  })
})
