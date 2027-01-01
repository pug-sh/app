import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen, within } from '@testing-library/react'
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

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}), insightsRPCAtom: atom({}) }
})

vi.mock('@/components/charts/chart-parent-size', () => ({
  ParentSize: ({ children }: { children: (size: { width: number; height: number }) => ReactNode }) =>
    children({ width: 400, height: 200 }),
}))

const { InsightTileView } = await import('./insight-tile-view')

// What a tile has under its title: half of a board, and a third of one, in a window of 1280px.
const HALF = { width: 438, height: 238 }
const THIRD = { width: 276, height: 238 }

const DAYS = 21
const dayOf = (day: number) => timestampFromDate(new Date(Date.UTC(2026, 5, day + 1)))
const points = (size: number) =>
  Array.from({ length: DAYS }, (_, day) => ({ time: dayOf(day), value: size + (day % 3) }))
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
const ofEvents = (events: number): ComponentProps<typeof InsightTileView>['result'] => ({
  case: 'trends',
  value: create(TrendsResultSchema, {
    series: upTo(events).map(index => ({ eventKind: nameOf(index), eventIndex: index, points: points(index + 1) })),
  }),
})
const ofValues = (values: number): ComponentProps<typeof InsightTileView>['result'] => ({
  case: 'trends',
  value: create(TrendsResultSchema, {
    series: upTo(values).map(index => ({
      eventKind: nameOf(0),
      breakdown: { city: `City ${index + 1}` },
      points: points(values - index),
    })),
  }),
})

type Tile = Partial<ComponentProps<typeof InsightTileView>> & {
  view?: DashboardTileViewMode
  options?: MessageInitShape<typeof VisualizationOptionsSchema>
  room?: { width: number; height: number }
}
// The tile's own props, and the size it has. `resize` gives it another.
const draw = ({ view = DashboardTileViewMode.LINE, options, room = HALF, ...props }: Tile = {}) => {
  let size = room
  const redrawn = vi.fn()
  // The lines under the chart are 16px each.
  const sizes = giveSizes(element =>
    element.classList.contains('empty:hidden') ? { ...size, height: element.children.length * 16 } : size,
  )
  const tileOf = (more: Partial<Tile>) => (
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
  const { rerender } = render(tileOf({}))
  redrawn.mockClear()
  return {
    redrawn,
    answer: (more: Partial<Tile>) => rerender(tileOf(more)),
    resize: (next: { width: number; height: number }) => {
      size = next
      sizes()
    },
  }
}
const events = (count: number, aggregations?: AggregationType[]) => ({
  spec: specOf(count, undefined, aggregations),
  result: ofEvents(count),
})
const split = (count: number) => ({ spec: specOf(1, 'city'), result: ofValues(count) })

const numbers = () => document.querySelector<HTMLElement>('[data-numbers]')
const form = () => numbers()?.dataset.numbers
const names = () => [...(numbers()?.querySelectorAll('[translate="no"]') ?? [])].map(({ textContent }) => textContent)
const chart = () => document.querySelector('svg, table')
const isBelow = (element: Element | null, other: Element | null) =>
  !!element && !!other && !!(other.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
const more = (count: number) => screen.queryByRole('button', { name: `${count} more not shown` })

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

  it.each([
    ['four events', events(4)],
    ['a split into twelve', split(12)],
    ['one', events(1)],
  ])('stay as they are where they all fit above it: %s', (_, answer) => {
    draw({ ...answer, room: { width: 0, height: 0 } })
    const before = numbers()?.outerHTML
    document.body.replaceChildren()

    draw(answer)
    expect(form()).toBe('usual')
    expect(isBelow(chart(), numbers())).toBe(true)
    expect(numbers()?.outerHTML).toBe(before)
  })

  it.each([
    ['a tile with no width to spare', { room: THIRD }],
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

  it('leave a pie its height as they do a line', () => {
    draw({ ...split(13), view: DashboardTileViewMode.PIE })
    expect(form()).toBe('beside')
    expect(names().slice(0, 2)).toEqual(['City 1', 'City 2'])
  })

  it('leave room for a line under the chart', () => {
    const { answer } = draw(events(4))
    expect(form()).toBe('usual')
    answer({ options: { rollingWindow: 7 } })
    expect(screen.getByText('7-day average')).toBeTruthy()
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

  it('is found anew for another question', () => {
    const { answer } = draw(split(13))
    answer(split(12))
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

  it('costs nothing for each pixel of a window that somebody drags', () => {
    const { resize, redrawn } = draw(events(9))
    for (let width = 438; width >= 380; width--) resize({ width, height: 238 })
    expect(redrawn).not.toHaveBeenCalled()
    for (let width = 379; width >= 330; width--) resize({ width, height: 238 })
    expect(redrawn).toHaveBeenCalledTimes(1)
  })
})
