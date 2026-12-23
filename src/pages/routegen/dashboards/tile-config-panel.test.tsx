import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { TileConfigPanel } from './tile-config-panel'

const tile = create(DashboardTileSchema, {
  id: 't1',
  displayName: 'Notes',
  content: { case: 'markdown', value: { body: 'Hello' } },
})

const mount = () => {
  const onClose = vi.fn()
  const root = document.createElement('div')
  root.id = 'root'
  document.body.append(root)
  render(
    <>
      <button type="button">Elsewhere on the board</button>
      <div className="react-grid-item">Another tile</div>
      <TileConfigPanel
        tile={tile}
        anchor={50}
        granularity={undefined}
        onClose={onClose}
        onPatch={() => {}}
        onWidth={() => {}}
        onDelete={() => {}}
        onDuplicate={() => {}}
      />
    </>,
    { container: root },
  )
  const portal = document.createElement('div')
  portal.textContent = 'A popup'
  document.body.append(portal)
  return { onClose, portal }
}

describe('TileConfigPanel', () => {
  // Not on the press: the strip folding moves Add tile up, and the release lands on whatever took its place.
  it('folds away once a press elsewhere on the board is released', () => {
    const { onClose } = mount()
    const elsewhere = screen.getByText('Elsewhere on the board')
    fireEvent.pointerDown(elsewhere)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.pointerUp(elsewhere)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stays open for a press inside it, on another tile, or in a popup', () => {
    const { onClose, portal } = mount()
    const press = (target: Element) => {
      fireEvent.pointerDown(target)
      fireEvent.pointerUp(document.body)
    }
    press(screen.getByRole('region', { name: 'Tile settings' }))
    press(screen.getByText('Another tile'))
    press(portal)
    expect(onClose).not.toHaveBeenCalled()
  })
})
