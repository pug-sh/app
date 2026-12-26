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
  const top = (text: string) => {
    const item = screen.getByText(text).closest<HTMLElement>('.react-grid-item')
    return Number(/translate\([^,]+,\s*([\d.]+)px\)/.exec(item?.style.transform ?? '')?.[1])
  }

  const lines = screen.getAllByRole('button', { name: 'Add a tile here' })
  fireEvent.click(lines[lines.length - 1])

  expect(top('Picker')).toBeGreaterThan(top('Tile B'))
  expect(top('Picker')).toBeLessThan(top('Tile C'))
})

describe("a tile's settings", () => {
  afterEach(() => {
    screenIs.mobile = false
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const scrolledTo = (h = 18) => {
    vi.useFakeTimers()
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900)
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(
      <DashboardGrid
        mode="edit"
        tiles={[create(DashboardTileSchema, { id: 't1', position: { x: 0, y: 0, w: 36, h } })]}
        renderTile={() => null}
        settingsTileId="t1"
        renderSettings={() => 'Settings'}
      />,
    )
    act(() => vi.advanceTimersByTime(220))
    const [settings] = scroll.mock.contexts as HTMLElement[]
    expect(settings.textContent).toBe('Settings')
    return [scroll.mock.calls[0][0], settings.style.scrollMarginTop]
  }

  // Taller than the screen, they would push their tile off it. A tile takes 18px a row, and never less than 15 rows.
  it.each([
    [18, 'min(500px, 100svh - 7rem)'],
    [6, 'min(446px, 100svh - 7rem)'],
  ])('leave room for their tile of %i rows on a phone, and show their first lines', (rows, room) => {
    screenIs.mobile = true
    expect(scrolledTo(rows)).toEqual([expect.objectContaining({ block: 'start' }), room])
  })

  it('do the same on a phone held sideways', () => {
    vi.stubGlobal('innerHeight', 390)
    expect(scrolledTo()).toEqual([expect.objectContaining({ block: 'start' }), 'min(500px, 100svh - 7rem)'])
  })

  it('move the page no further than they need on a wide screen', () => {
    expect(scrolledTo()).toEqual([expect.objectContaining({ block: 'nearest' }), ''])
  })
})
