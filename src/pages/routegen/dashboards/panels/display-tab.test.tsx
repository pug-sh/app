import { create, isFieldSet, type MessageInitShape } from '@bufbuild/protobuf'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type DashboardTile,
  DashboardTileSchema,
  DashboardTileViewMode,
  GoalLineSchema,
  InsightTileContentSchema,
  TileHeaderSchema,
  VisualizationOptions_LegendPosition,
  VisualizationOptions_YAxisFormat,
  type VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { resolvePugEmojiData } from '@/components/emoji-picker/emoji-data'
import { DisplayTab } from './display-tab'

vi.mock('@/components/event-filters', () => ({ PropertyPickerList: () => null }))

const trendTile = (viewMode = DashboardTileViewMode.PIE) =>
  create(DashboardTileSchema, {
    viewMode,
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS }),
      }),
    },
  })

it('offers a funnel over time what can be drawn beside a rate', () => {
  const events = ['signup', 'purchase'].map(kind => ({ event: { kind } }))
  const spec = { insightType: InsightType.FUNNEL, events, includePoints: true }
  const tile = create(DashboardTileSchema, {
    viewMode: DashboardTileViewMode.BAR_GROUPED,
    content: { case: 'insight', value: { spec } },
  })
  render(<DisplayTab tile={tile} onPatch={vi.fn()} />)
  expect(screen.getByRole('checkbox', { name: 'Trend line' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add target line' })).toBeTruthy()
  for (const name of ['Running total', 'Percent stack', 'Show legend']) expect(screen.queryByText(name)).toBeNull()
  expect(screen.queryByRole('button', { name: /^view/ })).toBeNull()
})

describe('DisplayTab legend options', () => {
  it('shows the legend by default and stores the inverse hide flag', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)

    const showLegend = screen.getByRole('checkbox', { name: 'Show legend' })
    expect(showLegend.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(showLegend)

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ visualization: expect.objectContaining({ hideLegend: true }) }),
    )
  })

  it('defaults to top and offers every explicit placement on other chart modes', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={onPatch} />)

    const position = screen.getByRole('button', { name: /legend.*top/i })
    fireEvent.click(position)
    expect(screen.getByRole('button', { name: 'Top' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Bottom' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Right' }))

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        visualization: expect.objectContaining({
          legendPosition: VisualizationOptions_LegendPosition.RIGHT,
        }),
      }),
    )
  })

  it('shows pie labels by default and stores the inverse hide flag', () => {
    const onPatch = vi.fn()
    render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)

    const showLabels = screen.getByRole('checkbox', { name: 'Show labels' })
    expect(showLabels.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(showLabels)

    expect(onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ visualization: expect.objectContaining({ hidePieLabels: true }) }),
    )
  })

  it('does not offer pie labels on other chart modes', () => {
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={vi.fn()} />)

    expect(screen.queryByRole('checkbox', { name: 'Show labels' })).toBeNull()
  })
})

describe('DisplayTab analysis', () => {
  // Edits its own tile, as the dashboard does.
  const Editor = ({ start, granularity }: { start: DashboardTile; granularity?: Granularity }) => {
    const [tile, setTile] = useState(start)
    saved = tile.visualization
    return <DisplayTab tile={tile} onPatch={patch => setTile({ ...tile, ...patch })} granularity={granularity} />
  }
  let saved: DashboardTile['visualization']
  const PAST = "Targets past 100% aren't drawn."
  const tileOf = (
    viewMode: DashboardTileViewMode,
    visualization: MessageInitShape<typeof VisualizationOptionsSchema> = {},
    aggregation = AggregationType.TOTAL,
  ) =>
    create(DashboardTileSchema, {
      viewMode,
      visualization,
      content: {
        case: 'insight',
        value: { spec: { insightType: InsightType.TRENDS, events: [{ event: { kind: 'signup' }, aggregation }] } },
      },
    })
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const pressed = () =>
    within(screen.getByRole('group', { name: 'Rolling average or running total' }))
      .getAllByRole('button', { pressed: true })
      .map(button => button.textContent)

  it('takes an average or a running total, never both', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE)} />)
    expect(pressed()).toEqual(['None'])

    press('7-day average')
    expect(pressed()).toEqual(['7-day average'])
    press('Running total')
    expect(pressed()).toEqual(['Running total'])
    expect(saved).toMatchObject({ runningTotal: true, rollingWindow: undefined })
    press('28-day average')
    expect(saved).toMatchObject({ runningTotal: undefined, rollingWindow: 28 })
    press('None')
    expect(saved).toMatchObject({ runningTotal: undefined, rollingWindow: undefined })
    press('Running total')
    press('None')
    expect(saved).toMatchObject({ runningTotal: undefined, rollingWindow: undefined })
  })

  it("names the windows by the board's granularity", () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { rollingWindow: 7 })} granularity={Granularity.WEEK} />)
    expect(pressed()).toEqual(['7-week average'])
    expect(screen.getByRole('button', { name: '4-week average' })).toBeTruthy()
  })

  it('says why unique users have no running total', async () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { rollingWindow: 7 }, AggregationType.UNIQUE_USERS)} />)
    const blocked = screen.getByRole('button', { name: 'Running total' })
    fireEvent.focus(blocked)
    expect(await screen.findByText('Would count returning users again')).toBeTruthy()
    fireEvent.click(blocked)
    expect(pressed()).toEqual(['7-day average'])
    expect(saved).toMatchObject({ rollingWindow: 7 })
  })

  it('shows a running total stored before its rows were unique users as off, and keeps it', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { runningTotal: true }, AggregationType.UNIQUE_USERS)} />)
    expect(pressed()).toEqual(['None'])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show legend' }))
    expect(saved).toMatchObject({ hideLegend: true, runningTotal: true })
  })

  it.each([
    ['line', DashboardTileViewMode.LINE, [false, true, true]],
    ['area', DashboardTileViewMode.AREA, [false, true, true]],
    ['bars', DashboardTileViewMode.BAR_GROUPED, [false, true, true]],
    ['stacked bars', DashboardTileViewMode.BAR_STACKED, [true, false, true]],
    ['table', DashboardTileViewMode.TABLE, [false, false, false]],
  ])('offers a %s what it can draw', (_, viewMode, offered) => {
    render(<Editor start={tileOf(viewMode)} />)
    expect(pressed()).toEqual(['None'])
    expect([
      screen.queryByRole('checkbox', { name: 'Percent stack' }) !== null,
      screen.queryByRole('checkbox', { name: 'Trend line' }) !== null,
      screen.queryByRole('button', { name: 'Add target line' }) !== null,
    ]).toEqual(offered)
  })

  it.each([DashboardTileViewMode.PIE, DashboardTileViewMode.KPI])('offers none of it to view %i', viewMode => {
    render(<Editor start={tileOf(viewMode)} />)
    expect(screen.queryByText('Analysis')).toBeNull()
  })

  const trendBox = () => screen.getByRole('checkbox', { name: 'Trend line' })
  const isOff = (box: HTMLElement) => box.getAttribute('aria-disabled') === 'true' || box.hasAttribute('data-disabled')

  it('takes a trend line, and says how many days it needs once it is on', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE)} />)
    expect(screen.queryByText('Needs 14 whole days')).toBeNull()
    fireEvent.click(trendBox())
    expect(saved).toMatchObject({ trendLine: true })
    expect(screen.getByText('Needs 14 whole days')).toBeTruthy()
    fireEvent.click(trendBox())
    expect(saved).toMatchObject({ trendLine: false })
  })

  it('has no trend line of a running total, and brings it back after one', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { trendLine: true })} />)
    expect(trendBox().getAttribute('aria-checked')).toBe('true')
    press('Running total')
    expect(trendBox().getAttribute('aria-checked')).toBe('false')
    expect(isOff(trendBox())).toBe(true)
    expect(screen.getByText('A running total always rises')).toBeTruthy()
    fireEvent.click(trendBox())
    expect(saved).toMatchObject({ trendLine: true, runningTotal: true })
    press('None')
    expect(trendBox().getAttribute('aria-checked')).toBe('true')
    expect(isOff(trendBox())).toBe(false)
  })

  it('says why hours have no trend line', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { trendLine: true })} granularity={Granularity.HOUR} />)
    expect(isOff(trendBox())).toBe(true)
    expect(trendBox().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('checkbox', { description: 'Only by day, week or month' })).toBe(trendBox())
  })

  it('takes a goal as the axis prints it, and at most five', () => {
    const start = tileOf(DashboardTileViewMode.LINE, { yAxisFormat: VisualizationOptions_YAxisFormat.PERCENT })
    render(<Editor start={start} />)
    press('Add target line')
    const goal = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target in %' })
    fireEvent.change(goal, { target: { value: '25' } })
    expect(goal.value).toBe('25')
    fireEvent.change(screen.getByRole('textbox', { name: 'Target label' }), { target: { value: 'Target' } })
    // Emptied on the way to another number, or left so.
    fireEvent.change(goal, { target: { value: '' } })
    expect(goal.value).toBe('')
    expect(saved?.goalLines).toMatchObject([{ value: 0.25, label: 'Target' }])
    fireEvent.blur(goal)
    expect(goal.value).toBe('25')

    for (let i = 0; i < 4; i++) press('Add target line')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add target line' }).disabled).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove target line' })[0])
    expect(saved?.goalLines.map(line => line.value)).toEqual([0, 0, 0, 0])
  })

  it('types a goal in percent while bars show shares', () => {
    const start = tileOf(DashboardTileViewMode.BAR_STACKED, { goalLines: [{ value: 0.5 }] })
    render(<Editor start={start} />)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target' }).value).toBe('0.5')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Percent stack' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target in %' }).value).toBe('50')
    expect(screen.queryByText(PAST)).toBeNull()
  })

  it('says which goals a percent stack leaves out, and a line types them in the unit of its values', () => {
    const visualization = { percentStack: true, goalLines: [{ value: 120 }] }
    const stack = render(<Editor start={tileOf(DashboardTileViewMode.BAR_STACKED, visualization)} />)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target in %' }).value).toBe('12000')
    expect(screen.getByText(PAST)).toBeTruthy()
    stack.unmount()

    render(<Editor start={tileOf(DashboardTileViewMode.LINE, visualization)} />)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Target' }).value).toBe('120')
    expect(screen.queryByText(PAST)).toBeNull()
  })

  it('takes a goal typed with a comma, which keeps its label, but no endless one', () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE, { goalLines: [{ value: 5, label: 'Target' }] })} />)
    const goal = screen.getByRole<HTMLInputElement>('textbox', { name: 'Target' })
    fireEvent.change(goal, { target: { value: '1,500' } })
    fireEvent.change(goal, { target: { value: '1e999' } })
    expect(saved?.goalLines).toMatchObject([{ value: 1500, label: 'Target' }])
    fireEvent.blur(goal)
    expect(goal.value).toBe('1500')
  })

  it('starts a goal at a value the server takes, and leaves the focus on Add when one goes', async () => {
    render(<Editor start={tileOf(DashboardTileViewMode.LINE)} />)
    for (let i = 0; i < 5; i++) press('Add target line')
    expect(saved?.goalLines.every(line => isFieldSet(line, GoalLineSchema.field.value))).toBe(true)

    const last = screen.getAllByRole('button', { name: 'Remove target line' })[4]
    last.focus()
    fireEvent.click(last)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add target line' })))
  })
})

// Sankey is the one view mode that renders off the result case rather than off viewMode, so
// `renderChart` has no branch for it. While it sat in the shared list a trends tile could be set
// to Sankey and silently drew a grouped bar chart under a chip that read "Sankey".
describe('DisplayTab view-mode options', () => {
  const userFlowTile = () =>
    create(DashboardTileSchema, {
      viewMode: DashboardTileViewMode.SANKEY,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, { insightType: InsightType.USER_FLOW }),
        }),
      },
    })

  it('never offers Sankey to a tile that cannot render it', () => {
    render(<DisplayTab tile={trendTile(DashboardTileViewMode.LINE)} onPatch={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /view.*line/i }))

    expect(screen.getByRole('button', { name: 'Bar (grouped)' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Sankey' })).toBeNull()
  })

  it('offers Sankey to a user-flow tile', () => {
    render(<DisplayTab tile={userFlowTile()} onPatch={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /view.*sankey/i }))

    expect(screen.getByRole('button', { name: 'Sankey' })).toBeTruthy()
  })
})

describe('DisplayTab icon', () => {
  const FOX = String.fromCodePoint(0x1f98a)
  const more = () => screen.getByRole('button', { name: 'More emoji' })

  // On a slow machine the first load can take longer than a test waits for what it draws.
  beforeAll(() => Promise.all([import('@/components/emoji-picker/emoji-picker'), resolvePugEmojiData('en', {})]))

  it('offers every other emoji beside the palette, and draws the one picked there', async () => {
    const onPatch = vi.fn()
    const { rerender } = render(<DisplayTab tile={trendTile()} onPatch={onPatch} />)
    expect(more().querySelector('img')).toBeNull()

    fireEvent.click(more())
    // A search typed before the list is drawn is missed.
    await screen.findByRole('gridcell', { name: 'Grinning face' })
    fireEvent.change(screen.getByRole('textbox', { name: 'Search emoji' }), { target: { value: 'fox' } })
    fireEvent.click(await screen.findByRole('gridcell', { name: 'Fox' }))
    expect(onPatch).toHaveBeenLastCalledWith({ header: expect.objectContaining({ icon: FOX }) })

    const tile = trendTile()
    tile.header = create(TileHeaderSchema, { icon: FOX })
    rerender(<DisplayTab tile={tile} onPatch={onPatch} />)
    expect(more().querySelector('img')?.getAttribute('src')).toBe('/twemoji/1f98a.svg')
  })
})
