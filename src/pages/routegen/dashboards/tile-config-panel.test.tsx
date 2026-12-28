import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { tap } from '@/test/tap'
import { TileConfigPanel } from './tile-config-panel'

const tile = create(DashboardTileSchema, {
  id: 't1',
  displayName: 'Notes',
  content: { case: 'markdown', value: { body: 'Hello' } },
})

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const mount = (shown = tile, granularity?: Granularity) => {
  const heard: string[] = []
  const root = document.createElement('div')
  root.id = 'root'
  document.body.append(root)
  const { unmount } = render(
    <>
      <button type="button" onClick={() => heard.push('the press lands')}>
        Elsewhere on the board
      </button>
      <div className="react-grid-item">Another tile</div>
      <TileConfigPanel
        tile={shown}
        anchor={50}
        granularity={granularity}
        onClose={() => heard.push('the strip folds')}
        onPatch={() => {}}
        onWidth={w => heard.push(`${w} columns`)}
        onDelete={() => {}}
        onDuplicate={() => {}}
      />
    </>,
    { container: root },
  )
  const portal = document.createElement('div')
  portal.textContent = 'A popup'
  document.body.append(portal)
  return { heard, portal, unmount, elsewhere: screen.getByText('Elsewhere on the board') }
}
const wait = () => vi.advanceTimersByTime(1000)

const pressWithoutClick = (on: Element) => {
  fireEvent.pointerDown(on)
  fireEvent.pointerUp(on)
}

describe('TileConfigPanel', () => {
  it("names what a retention's columns are by the board's granularity", () => {
    const spec = { insightType: InsightType.RETENTION, events: [{ event: { kind: 'signup' } }] }
    mount(create(DashboardTileSchema, { id: 't2', content: { case: 'insight', value: { spec } } }), Granularity.WEEK)
    expect(screen.getByText('Each week')).toBeTruthy()
  })

  // Folding moves Add tile, which a finger's click finds only once the finger is up. But a tile that is still selected
  // when Add tile hears the click gets the new one beside it.
  it('folds away with the click of a press elsewhere on the board, just before that lands', () => {
    const { heard, elsewhere } = mount()
    pressWithoutClick(elsewhere)
    expect(heard).toEqual([])

    fireEvent.click(elsewhere)
    wait()
    expect(heard).toEqual(['the strip folds', 'the press lands'])
  })

  it('folds away a moment after a press that gets no click', () => {
    const { heard, elsewhere } = mount()
    pressWithoutClick(elsewhere)
    expect(heard).toEqual([])

    wait()
    expect(heard).toEqual(['the strip folds'])
  })

  it('forgets such presses once it is gone, or the tile opened next would close', () => {
    const { heard, elsewhere, unmount } = mount()
    pressWithoutClick(elsewhere)
    pressWithoutClick(elsewhere)
    unmount()

    wait()
    expect(heard).toEqual([])
  })

  it('stays open for a press inside it, on another tile, or in a popup', () => {
    const { heard, portal, elsewhere } = mount()
    // One that selects text can end elsewhere.
    const press = (target: Element) => {
      fireEvent.pointerDown(target)
      fireEvent.pointerUp(elsewhere)
      fireEvent.click(document.body)
      wait()
    }
    press(screen.getByRole('region', { name: 'Tile settings' }))
    press(screen.getByText('Another tile'))
    press(portal)
    expect(heard).toEqual([])
  })

  it('stays open for a press inside it right after one that got no click', () => {
    const { heard, elsewhere } = mount()
    pressWithoutClick(elsewhere)

    tap(screen.getByRole('button', { name: 'Duplicate' }))
    wait()
    expect(heard).toEqual([])
  })

  it('stays open for a key pressed in it after a scroll that began elsewhere', () => {
    const { heard, elsewhere } = mount()
    fireEvent.pointerDown(elsewhere)
    fireEvent.pointerCancel(elsewhere)

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))
    wait()
    expect(heard).toEqual([])
  })

  it("has a name, a width and Delete for a tile the server can't read, and no more", () => {
    const { heard } = mount(
      create(DashboardTileSchema, {
        id: 't1',
        displayName: 'Orders',
        content: { case: 'unreadable', value: {} },
      }),
    )
    const panel = screen.getByRole('region', { name: 'Tile settings' })
    expect(panel.querySelector('[contenteditable="true"]')?.textContent).toBe('Orders')
    const controls = within(panel).getAllByRole('button')
    expect(controls.map(control => control.getAttribute('aria-label') ?? control.textContent)).toEqual([
      'Delete',
      'Close tile settings',
      'Quarter width',
      'Third width',
      'Half width',
      'Two thirds width',
      'Full width',
    ])
    expect(within(panel).queryAllByRole('checkbox')).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Full width' }))
    expect(heard).toEqual(['12 columns'])
  })
})
