import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ComponentProps, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'

const { widths, screenIs } = vi.hoisted(() => ({ widths: [] as number[], screenIs: { mobile: false } }))

vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => screenIs.mobile }))
vi.mock('react-grid-layout', async importOriginal => {
  const actual = await importOriginal<typeof import('react-grid-layout')>()
  const ResponsiveGridLayout = (props: ComponentProps<typeof actual.ResponsiveGridLayout>) => {
    widths.push(props.width)
    return <actual.ResponsiveGridLayout {...props} />
  }
  return { ...actual, ResponsiveGridLayout }
})

const { DashboardGrid, rowBottom, rowCuts, settingsAnchor, withSettingsRow, withoutSettingsRow } = await import(
  './grid'
)

it('lays tiles out at the measured container width from the first render', () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  render(<DashboardGrid tiles={[create(DashboardTileSchema, { id: 't1' })]} renderTile={() => null} />)
  expect(widths[0]).toBe(900)
})

// The screen moves a tile to its place. In Firefox's print it stands there, by these two (index.css).
it('says where each tile is moved to', () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  const tiles = [
    { x: 0, y: 0 },
    { x: 36, y: 0 },
    { x: 36, y: 18 },
  ].map((at, i) => create(DashboardTileSchema, { id: `t${i}`, position: { ...at, w: 36, h: 18 } }))
  const { container } = render(<DashboardGrid tiles={tiles} renderTile={() => null} />)
  const styles = [...container.querySelectorAll<HTMLElement>('.react-grid-item')].map(tile => tile.style)
  const moved = styles.map(style => style.transform)
  expect(new Set(moved).size).toBe(3)
  expect(
    styles.map(style => `translate(${style.getPropertyValue('--tile-left')},${style.getPropertyValue('--tile-top')})`),
  ).toEqual(moved)
})

// A's row runs to B's bottom, since B overlaps it; C sits below both.
const staggered = [
  { i: 'A', x: 0, y: 0, w: 6, h: 4 },
  { i: 'B', x: 6, y: 2, w: 6, h: 6 },
  { i: 'C', x: 0, y: 8, w: 12, h: 3 },
]

it('opens the settings under the whole row a tile sits in, and crosses no tile', () => {
  expect(rowBottom(staggered, 'A')).toBe(8)
  const opened = withSettingsRow(staggered, 'A', 5)
  const strip = opened.find(item => item.i === '__settings__')
  expect(strip).toMatchObject({ y: 8, h: 5 })
  expect(opened.find(item => item.i === 'C')?.y).toBe(13)
  for (const item of opened.filter(item => item !== strip)) {
    expect(item.y + item.h <= 8 || item.y >= 13).toBe(true)
  }
})

it('saves the layout as it was without the settings', () => {
  expect(withoutSettingsRow(withSettingsRow(staggered, 'A', 5))).toEqual(staggered)
})

// KPIs stacked down the left beside taller charts: the first line no tile crosses is the board's foot.
it('points at the tile from the strip, and nowhere when another tile stands between', () => {
  const kpis = [0, 9, 18, 27, 36].map(y => ({ i: `k${y}`, x: 0, y, w: 4, h: 9 }))
  const charts = [0, 15, 30].map(y => ({ i: `c${y}`, x: 4, y, w: 8, h: 15 }))
  const board = [...kpis, ...charts]
  expect(settingsAnchor(withSettingsRow(staggered, 'A', 5), 'A')).toBe(25)
  expect(settingsAnchor(withSettingsRow(board, 'k0', 5), 'k0')).toBeNull()
  expect(settingsAnchor(withSettingsRow(board, 'k36', 5), 'k36')).not.toBeNull()
})

it('offers a place between rows only on lines no tile crosses, and none at the foot', () => {
  expect(rowCuts(staggered)).toEqual([8])
})

it('selects a tile from a press on its title, which stays editable', () => {
  const onSelectTile = vi.fn()
  render(
    <DashboardGrid
      mode="edit"
      tiles={[create(DashboardTileSchema, { id: 't1' })]}
      onSelectTile={onSelectTile}
      renderTile={() => (
        <div contentEditable suppressContentEditableWarning>
          Title
        </div>
      )}
    />,
  )
  fireEvent.mouseDown(screen.getByText('Title'))
  expect(onSelectTile).toHaveBeenCalledWith('t1')
})

it('keeps focus on a resize handle reached by keyboard, and not on one the mouse has let go of', () => {
  const { container } = render(
    <DashboardGrid mode="edit" tiles={[create(DashboardTileSchema, { id: 't1' })]} renderTile={() => null} />,
  )
  const handle = container.querySelector<HTMLElement>('.react-resizable-handle') as HTMLElement
  act(() => handle.focus())
  fireEvent.pointerUp(window)
  expect(document.activeElement).toBe(handle)

  act(() => handle.blur())
  // happy-dom matches :focus-visible on any focus; a browser doesn't after a mouse press.
  vi.spyOn(handle, 'matches').mockReturnValue(true)
  act(() => handle.focus())
  expect(document.activeElement).toBe(handle)
  fireEvent.pointerUp(window)
  expect(document.activeElement).not.toBe(handle)
})

// How far below the board's top the grid draws the tile or the strip with this text.
const top = (text: string) => {
  const item = screen.getByText(text).closest<HTMLElement>('.react-grid-item')
  return Number(/translate\([^,]+,\s*([\d.]+)px\)/.exec(item?.style.transform ?? '')?.[1])
}

it('opens the picker on the line that was clicked, where a stored gap sits above the drawn one', () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
  const tiles = [
    { id: 'A', y: 0 },
    { id: 'B', y: 38 },
    { id: 'C', y: 57 },
  ].map(({ id, y }) => create(DashboardTileSchema, { id, position: { x: 0, y, w: 36, h: 18 } }))
  const Board = () => {
    const [insertAt, setInsertAt] = useState<number | null>(null)
    return (
      <DashboardGrid
        mode="edit"
        tiles={tiles}
        renderTile={tile => <span>Tile {tile.id}</span>}
        insertAt={insertAt}
        onInsertAt={setInsertAt}
        renderInsert={() => <span>Picker</span>}
      />
    )
  }
  render(<Board />)

  const lines = screen.getAllByRole('button', { name: 'Add a tile here' })
  fireEvent.click(lines[lines.length - 1])

  expect(top('Picker')).toBeGreaterThan(top('Tile B'))
  expect(top('Picker')).toBeLessThan(top('Tile C'))
})

describe('the places for a tile between two rows', () => {
  const tilesAt = (...rows: number[]) =>
    rows.map((y, i) => create(DashboardTileSchema, { id: `t${i}`, position: { x: 0, y, w: 72, h: 18 } }))
  const board = (tiles: ReturnType<typeof tilesAt>, onInsertAt = vi.fn()) => (
    <DashboardGrid mode="edit" tiles={tiles} renderTile={() => null} onInsertAt={onInsertAt} />
  )
  const places = () => screen.queryAllByRole('button', { name: 'Add a tile here' })
  const tops = () => places().map(place => place.parentElement?.style.top)

  it.each([
    ['just opened', [0, 18, 36]],
    ['just opened with a stored gap in it', [0, 38, 57]],
  ])('are there on a board %s', (_, rows) => {
    const onInsertAt = vi.fn()
    render(board(tilesAt(...rows), onInsertAt))
    expect(tops()).toEqual(['308px', '632px'])

    fireEvent.click(places()[1])
    const drawnRows = new Map([
      ['t0', 0],
      ['t1', 18],
      ['t2', 36],
    ])
    expect(onInsertAt).toHaveBeenCalledWith(36, drawnRows)
  })

  it('follow the tiles when one is deleted', () => {
    const [first, second, third] = tilesAt(0, 18, 36)
    const { rerender } = render(board([first, second, third]))
    rerender(board([first, third]))
    expect(tops()).toEqual(['308px'])
  })
})

describe("a tile's settings", () => {
  afterEach(() => {
    screenIs.mobile = false
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const tile = (id: string, position: { x?: number; y?: number; w?: number; h?: number } = {}) =>
    create(DashboardTileSchema, {
      id,
      position: { x: 0, y: 0, w: 36, h: 18, ...position },
      content: { case: 'insight', value: {} },
    })

  // Where the page scrolls to as the settings of the first tile open, 700px high as a line chart's are on a laptop.
  const scrolledTo = (tiles = [tile('t1')], props: Partial<ComponentProps<typeof DashboardGrid>> = {}) => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(700)
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(
      <DashboardGrid
        mode="edit"
        tiles={tiles}
        renderTile={() => null}
        settingsTileId="t1"
        renderSettings={() => 'Settings'}
        {...props}
      />,
    )
    act(() => vi.advanceTimersByTime(220))
    const [strip] = scroll.mock.contexts as HTMLElement[]
    expect(strip.textContent).toBe('Settings')
    const [options] = scroll.mock.calls[0] as [ScrollIntoViewOptions]
    return [options.block, strip.style.scrollMarginTop]
  }

  // Taller than the screen, they would push their tile off it. A tile takes 18px a row, and never less than 15 rows.
  it.each([
    [18, 'min(500px, 100svh - 7rem)'],
    [6, 'min(446px, 100svh - 7rem)'],
  ])('leave room for their tile of %i rows on a phone, and show their first lines', (h, room) => {
    screenIs.mobile = true
    expect(scrolledTo([tile('t1', { h })])).toEqual(['start', room])
  })

  it('do the same on a phone held sideways', () => {
    vi.stubGlobal('innerWidth', 844)
    vi.stubGlobal('innerHeight', 390)
    expect(scrolledTo()).toEqual(['start', 'min(422px, 100svh - 7rem)'])
  })

  // 394px for the tile and the edit bar above it, and 700px for the settings.
  it.each([
    ['start below their tile on a screen too low for both', 1093, 'start'],
    ['move the page no further than they need where both fit', 1094, 'nearest'],
  ])('%s', (_, height, block) => {
    vi.stubGlobal('innerHeight', height)
    expect(scrolledTo()).toEqual([block, 'min(394px, 100svh - 15rem)'])
  })

  it('leave more room for the edit bar in a window where it takes two lines', () => {
    vi.stubGlobal('innerWidth', 1023)
    expect(scrolledTo()).toEqual(['start', 'min(422px, 100svh - 15rem)'])
  })

  it('count from a small tile to the end of its row, where they open', () => {
    const beside = tile('t2', { x: 36, h: 27 })
    expect(scrolledTo([tile('t1', { h: 15 }), beside])).toEqual(['start', 'min(556px, 100svh - 15rem)'])
  })

  // A deleted tile leaves its rows empty in what's stored, and the grid draws what was below it higher.
  it('count from the rows as they are drawn, without the gap a deleted tile left beside their tile', () => {
    vi.stubGlobal('innerHeight', 1094)
    const risen = tile('t2', { x: 36, y: 9 })
    expect(scrolledTo([tile('t1'), risen])).toEqual(['nearest', 'min(394px, 100svh - 15rem)'])
  })

  it('leave a tile that rose into such a gap beside theirs', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
    const board = (settingsTileId: string | null) => (
      <DashboardGrid
        mode="edit"
        tiles={[tile('t1'), tile('t2', { x: 36, y: 18 })]}
        renderTile={({ id }) => id}
        settingsTileId={settingsTileId}
        renderSettings={() => 'Settings'}
      />
    )
    const { rerender } = render(board(null))
    expect(top('t2')).toBe(0)
    rerender(board('t1'))
    expect([top('t2'), top('Settings')]).toEqual([0, 18 * 18])
  })

  it('leave the edit bar its room too when the list of tiles opens there instead', () => {
    const list = { settingsTileId: null, insertAt: 18, renderInsert: () => 'Settings' }
    expect(scrolledTo([tile('t1')], list)).toEqual(['start', 'min(70px, 100svh - 15rem)'])
  })
})
