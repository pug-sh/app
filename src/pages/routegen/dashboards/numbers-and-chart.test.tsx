import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { type ComponentProps, Profiler, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  VisualizationOptions_LegendPosition,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { giveSizes } from '@/test/lay-out'
import { sentence } from '@/test/sentence'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    orgsRPCAtom: atom({}),
    projectsRPCAtom: atom({}),
    insightsRPCAtom: atom({}),
    annotationsRPCAtom: atom({}),
  }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 400, height: 200 }),
}))

const { InsightTileView } = await import('./insight-tile-view')
const { TileShell } = await import('./tiles')

// What a tile has under its title: half of a board, and a third of one, in a window of 1280px.
const HALF = { width: 438, height: 238 }
const THIRD = { width: 276, height: 238 }

const DAYS = 21
const dayOf = (day: number) => timestampFromDate(new Date(Date.UTC(2026, 5, day + 1)))
const points = (size: number, times = 1) =>
  Array.from({ length: DAYS }, (_, day) => ({ time: dayOf(day), value: (size + (day % 3)) * times }))
const nameOf = (index: number) => `event_${index + 1}`
const upTo = (count: number) => Array.from({ length: count }, (_, index) => index)

const specOf = (events: number, by?: string, aggregations: AggregationType[] = []) =>
  create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: upTo(events).map(index => ({
      event: { kind: nameOf(index) },
      aggregation: aggregations[index] ?? AggregationType.TOTAL,
      aggregationProperty: aggregations[index] === AggregationType.AVG ? 'amount' : '',
    })),
    breakdowns: by ? [{ property: by }] : [],
  })
const ofEvents = (events: number, times?: number): ComponentProps<typeof InsightTileView>['result'] => ({
  case: 'trends',
  value: create(TrendsResultSchema, {
    series: upTo(events).map(index => ({
      eventKind: nameOf(index),
      eventIndex: index,
      points: points(index + 1, times),
    })),
  }),
})
const ofValues = (values: number, by = 'city'): ComponentProps<typeof InsightTileView>['result'] => ({
  case: 'trends',
  value: create(TrendsResultSchema, {
    series: upTo(values).map(index => ({
      eventKind: nameOf(0),
      breakdown: { [by]: `City ${index + 1}` },
      points: points(values - index),
    })),
  }),
})

type Tile = Partial<ComponentProps<typeof InsightTileView>> & {
  view?: DashboardTileViewMode
  options?: MessageInitShape<typeof VisualizationOptionsSchema>
  room?: { width: number; height: number }
  editing?: boolean
}
// The tile's own props, and the size of what it holds. `resize` gives it another, and `growLines` the lines under its
// chart. While the board is edited its header is taller, which takes 8px from it.
const draw = ({ view = DashboardTileViewMode.LINE, options, room = HALF, editing = false, ...props }: Tile = {}) => {
  let size = room
  let lineHeight = 16
  let isEdited = editing
  const redrawn = vi.fn()
  // Where there are no lines under the chart, nothing is left of their box.
  const sizes = giveSizes(element => {
    if (!element.classList.contains('empty:hidden')) return { ...size, height: size.height - (isEdited ? 8 : 0) }
    const lines = element.children.length
    return lines > 0 ? { ...size, height: lines * lineHeight } : { width: 0, height: 0 }
  })
  const bodyOf = (more: Partial<Tile>) => (
    <Profiler id="tile" onRender={redrawn}>
      <InsightTileView
        tile={create(DashboardTileSchema, { id: 't1', viewMode: view, visualization: more.options ?? options })}
        spec={specOf(5)}
        result={ofEvents(5)}
        granularity={Granularity.DAY}
        timeZone="UTC"
        compact
        {...props}
        {...more}
      />
    </Profiler>
  )
  let body = bodyOf({})
  const tile = () => (
    <TileShell tile={create(DashboardTileSchema, { id: 't1' })} editing={isEdited} onPatch={() => {}}>
      {body}
    </TileShell>
  )
  const { rerender } = render(tile())
  redrawn.mockClear()
  return {
    redrawn,
    answer: (more: Partial<Tile>) => {
      body = bodyOf(more)
      rerender(tile())
    },
    // It leaves the chart alone, so only its size tells.
    edit: (editing: boolean) => {
      isEdited = editing
      rerender(tile())
      sizes()
    },
    resize: (next: { width: number; height: number }) => {
      size = next
      sizes()
    },
    growLines: (height: number) => {
      lineHeight = height
      sizes()
    },
  }
}
const events = (count: number, aggregations?: AggregationType[]) => ({
  spec: specOf(count, undefined, aggregations),
  result: ofEvents(count),
})
const split = (count: number, by = 'city') => ({ spec: specOf(1, by), result: ofValues(count, by) })

const numbers = () => document.querySelector<HTMLElement>('[data-numbers]')
const form = () => numbers()?.dataset.numbers
const names = () => [...(numbers()?.querySelectorAll('[translate="no"]') ?? [])].map(({ textContent }) => textContent)
const chart = () => document.querySelector('svg, table')
const isBelow = (element: Element | null, other: Element | null) =>
  !!element && !!other && !!(other.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
const more = (count: number) => screen.queryByRole('button', { name: `${count} more not shown` })
const placeholder = () => document.querySelector('[data-slot="skeleton"]')

describe('the numbers of a tile', () => {
  it('stand beside its chart with their names, once they no longer fit above it', () => {
    draw(events(5))
    expect(form()).toBe('beside')
    expect(names()).toEqual(upTo(5).map(nameOf))
    expect(isBelow(numbers(), chart())).toBe(true)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('say how many there is no room for', () => {
    draw(events(9))
    expect(names()).toEqual(upTo(7).map(nameOf))
    expect(more(2)?.textContent).toBe('+2 more')
  })

  it('say it of them all where there is room for none', () => {
    draw({ ...events(5), room: { width: 438, height: 12 } })
    expect(names()).toEqual([])
    expect(more(5)?.textContent).toBe('+5 more')
  })

  it.each([
    ['four events', events(4)],
    ['a split into twelve', split(12)],
    ['one', events(1)],
  ])('stay as they are where they all fit above it: %s', (_, answer) => {
    draw({ ...answer, room: { width: 0, height: 0 } })
    const before = numbers()?.outerHTML
    cleanup()

    draw(answer)
    expect(form()).toBe('usual')
    expect(isBelow(chart(), numbers())).toBe(true)
    expect(numbers()?.outerHTML).toBe(before)
  })

  it.each([
    ['a tile with no width to spare', { room: THIRD }],
    ['a split in one', { ...split(12), room: THIRD }],
    ['a table', { view: DashboardTileViewMode.TABLE }],
    ['bars next to each other', { view: DashboardTileViewMode.BAR_GROUPED }],
    ['a place that somebody chose', { options: { legendPosition: VisualizationOptions_LegendPosition.TOP } }],
  ])('stay above its chart, each on a line: %s', (_, tile) => {
    draw({ ...events(12), ...tile })
    expect(form()).toBe('lines')
    expect(isBelow(chart(), numbers())).toBe(true)
    expect(names().length).toBeLessThan(12)
    expect(more(12 - names().length)).toBeTruthy()
  })

  it.each([
    ['beside the chart by choice', { options: { legendPosition: VisualizationOptions_LegendPosition.RIGHT } }, 9],
    ['left out by choice', { options: { hideLegend: true } }, 0],
    ['alone on a page', { alone: true }, 9],
    ['on the Insights page', { compact: false }, 9],
  ])('are all there, or none, as ever: %s', (_, tile, count) => {
    draw({ ...events(9), ...tile })
    const shown = upTo(9).filter(index => document.body.textContent.includes(nameOf(index)))
    expect(document.querySelectorAll('p.tabular-nums')).toHaveLength(count)
    if (!('options' in tile)) expect(shown).toHaveLength(9)
    expect(numbers()).toBeNull()
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull()
  })

  it('stand beside a pie too', () => {
    draw({ ...split(13), view: DashboardTileViewMode.PIE })
    expect(form()).toBe('beside')
    expect(names().slice(0, 2)).toEqual(['City 1', 'City 2'])
  })

  // They are on the labels of the chart too, which would take the width from its lines.
  it('stay above the chart where long words around them leave no room beside it', () => {
    const options = { prefix: 'about ', suffix: ' orders' }
    const formOf = (tile: Tile) => {
      draw({ ...events(9), ...tile })
      const place = form()
      cleanup()
      return place
    }
    expect(formOf({ options })).toBe('lines')
    expect(formOf({ options: { suffix: ' users' } })).toBe('beside')
    expect(formOf({ options, room: { width: 757, height: 238 } })).toBe('beside')
  })

  // What is said of them, as "per day" of people, takes the room of their names as well.
  it('go in one column where two would leave nothing of their names', () => {
    const columnsOf = (aggregation: AggregationType) => {
      draw({
        ...events(
          5,
          upTo(5).map(() => aggregation),
        ),
        result: ofEvents(5, 1000),
        room: THIRD,
      })
      const columns = numbers()?.style.gridTemplateColumns
      cleanup()
      return columns
    }
    expect(columnsOf(AggregationType.TOTAL)).toBe('repeat(2, minmax(0, 1fr))')
    expect(columnsOf(AggregationType.UNIQUE_USERS)).toBe('repeat(1, minmax(0, 1fr))')
  })

  it('stand beside a pie all the same, which has no labels to the left of it', () => {
    const tile = { ...split(13), options: { prefix: 'about ', suffix: ' orders' }, room: { width: 470, height: 238 } }
    draw({ ...tile, view: DashboardTileViewMode.PIE })
    expect(form()).toBe('beside')
    cleanup()
    draw(tile)
    expect(form()).toBe('lines')
  })

  // Nobody can tell its parts without their names, and it can be read at half the height.
  it.each([
    ['a tile with no width to spare', 12, { room: THIRD }],
    ['a place that somebody chose', 18, { options: { legendPosition: VisualizationOptions_LegendPosition.BOTTOM } }],
  ])('have a pie get smaller before one of them is left out: %s', (_, values, tile) => {
    draw({ ...split(values), view: DashboardTileViewMode.PIE, ...tile })
    expect(form()).toBe('usual')
    expect(names()).toHaveLength(values)
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull()
  })

  it('leave room for a line under the chart', () => {
    const { answer } = draw(events(4))
    expect(form()).toBe('usual')
    answer({ options: { rollingWindow: 7 } })
    expect(screen.getByText('7-day average')).toBeTruthy()
    expect(form()).toBe('beside')
  })

  it('leave it also once that line takes more of them by itself', () => {
    const { growLines } = draw({ ...events(2), options: { rollingWindow: 7 } })
    expect(form()).toBe('usual')
    growLines(64)
    expect(form()).toBe('beside')
  })

  // A chart is drawn 120px high at least, and over whatever had the rest of the tile.
  it('are never drawn over by the chart where somebody put them below it', () => {
    draw({ ...events(7), options: { legendPosition: VisualizationOptions_LegendPosition.BOTTOM } })
    const grid = document.querySelector<HTMLElement>('.grid')!
    expect(isBelow(grid, chart())).toBe(true)

    // As a browser lays them out, which happy-dom doesn't.
    const isLines = !grid.querySelector('p.tabular-nums')
    const columns = Number(grid.style.gridTemplateColumns.match(/repeat\((\d+)/)?.[1] ?? 2)
    const rows = Math.ceil(grid.children.length / columns)
    const height = isLines ? rows * 28 - 8 : rows * 60 - 16
    expect(height + 12 + 120).toBeLessThanOrEqual(HALF.height)
  })
})

describe('the list of them all', () => {
  const open = async (tile: Tile) => {
    draw(tile)
    fireEvent.click(screen.getByRole('button', { name: /more not shown/ }))
    return screen.findByRole('dialog')
  }

  it('has every number under its whole name, which stays out of our own analytics', async () => {
    const list = await open(events(9))
    for (const index of upTo(9)) {
      const name = within(list).getByText(nameOf(index))
      expect(name.closest('[translate="no"]')).toBeTruthy()
    }
    expect(list.closest('[data-pug-no-capture]')).toBeTruthy()
  })

  it('has the small figures that each measure has in a tile with room for them', async () => {
    const list = await open(events(9, [AggregationType.TOTAL, AggregationType.AVG, AggregationType.UNIQUE_USERS]))
    const rows = list.textContent
    expect(rows).toContain('event_142avg2peak3')
    expect(rows).toContain('event_23min2max4')
    expect(rows).toContain('event_34per daypeak5floor3')
  })

  it('has how each of them goes, where the chart has trend lines', async () => {
    const list = await open({ ...events(9), options: { trendLine: true } })
    expect(within(list).getAllByText('no clear trend')).toHaveLength(9)
  })
})

describe('what a tile leaves out', () => {
  it('is said on paper, where nothing can be pressed', () => {
    draw(events(9))
    expect(more(2)?.className).toContain('print:hidden')
    expect(screen.getByText('2 more not shown').className).toContain('print:block')
  })
})

describe('the place of the numbers', () => {
  it('stays above the chart once a later answer has one more, whose place is for the rest of them', () => {
    const { answer } = draw(split(12))
    const { spec } = split(12)
    answer({ spec, result: ofValues(12) })
    expect(form()).toBe('usual')
    answer({ spec, result: ofValues(13) })
    expect(form()).toBe('usual')
    expect(names()).toHaveLength(11)
    expect(more(2)).toBeTruthy()
  })

  it('stays beside it once a later answer has one fewer', () => {
    const { spec } = split(13)
    const { answer } = draw({ spec, result: ofValues(13) })
    answer({ spec, result: ofValues(12) })
    expect(form()).toBe('beside')
  })

  it.each([
    ['beside it', HALF, 'beside'],
    ['in lines above it', THIRD, 'lines'],
  ])('stays %s once a later answer has a single one', (_, room, place) => {
    const { spec } = split(13)
    const { answer } = draw({ spec, result: ofValues(13), room })
    expect(form()).toBe(place)
    answer({ spec, result: ofValues(1) })
    expect(form()).toBe(place)
    expect(names()).toEqual(['City 1'])
  })

  // As a Refresh does with a formula that isn't fully written.
  it('stays where the same query is only built anew', () => {
    const { answer } = draw(split(13))
    answer(split(12))
    expect(form()).toBe('beside')
  })

  it('is found anew for another question', () => {
    const { answer } = draw(split(13))
    answer(split(12, 'town'))
    expect(form()).toBe('usual')
  })

  it('goes with the width of the tile, and the chart stays the one it is', () => {
    const { resize } = draw(events(9))
    const before = chart()
    resize(THIRD)
    expect(form()).toBe('lines')
    resize({ width: 1400, height: 238 })
    expect(form()).toBe('usual')
    expect(chart()).toBe(before)
  })

  it('stays while the board is edited, and goes with a size that the tile is given there', () => {
    const { edit, resize } = draw(events(4))
    edit(true)
    expect(form()).toBe('usual')
    resize({ width: 438, height: 230 })
    expect(form()).toBe('beside')
    resize(HALF)
    expect(form()).toBe('usual')
    resize({ width: 438, height: 230 })
    edit(false)
    expect(form()).toBe('beside')
  })

  // The switch for it is only there while the board is edited.
  it('is the one they have after Save where somebody has the tile show them', () => {
    const { edit, answer } = draw({ ...events(4), options: { hideLegend: true } })
    edit(true)
    answer({ options: {} })
    expect(form()).toBe('usual')
    edit(false)
    expect(form()).toBe('usual')
  })

  it('goes by what a tile has there where it is added while the board is edited', () => {
    draw({ ...events(2), editing: true })
    expect(form()).toBe('usual')
  })

  it('costs nothing for each pixel of a window that somebody drags', () => {
    const { resize, redrawn } = draw(events(9))
    for (let width = 438; width >= 380; width--) resize({ width, height: 238 })
    expect(redrawn).not.toHaveBeenCalled()
    for (let width = 379; width >= 330; width--) resize({ width, height: 238 })
    expect(redrawn).toHaveBeenCalledTimes(1)
  })
})

// An event that turns out never to have come in has a line under the chart instead of its number.
describe('a tile that may still get such a line', () => {
  const open = { ...events(4), maybeUnseen: [nameOf(3)] }

  it('waits with a new question as with its first', () => {
    const { answer } = draw(events(3))
    expect(form()).toBe('usual')
    answer(open)
    expect(placeholder()).toBeTruthy()
    expect(form()).toBeUndefined()

    answer({ ...events(4), unseen: [nameOf(3)] })
    expect(screen.getByText(sentence('No event_4 events yet'))).toBeTruthy()
    expect(form()).toBe('beside')
  })

  it('stays as it is drawn for a later answer to the same, and in another size', () => {
    const { answer, resize } = draw(events(4))
    const before = chart()
    answer(open)
    expect(form()).toBe('usual')
    resize({ width: 450, height: 238 })
    expect(form()).toBe('usual')
    expect(chart()).toBe(before)
  })

  it('has its chart at once where somebody hides the numbers meanwhile, and waits again once they are back', () => {
    const { answer } = draw(open)
    expect(placeholder()).toBeTruthy()
    answer({ options: { hideLegend: true } })
    expect(placeholder()).toBeNull()
    expect(chart()).toBeTruthy()
    answer({ options: {} })
    expect(placeholder()).toBeTruthy()
  })
})
