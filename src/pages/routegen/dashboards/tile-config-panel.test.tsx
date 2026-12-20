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
        onClose={onClose}
        onPatch={() => {}}
        onPatchSpec={() => {}}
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
  it('folds away on a press elsewhere on the board', () => {
    const { onClose } = mount()
    fireEvent.pointerDown(screen.getByText('Elsewhere on the board'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stays open for a press inside it, on another tile, or in a popup', () => {
    const { onClose, portal } = mount()
    fireEvent.pointerDown(screen.getByRole('region', { name: 'Tile settings' }))
    fireEvent.pointerDown(screen.getByText('Another tile'))
    fireEvent.pointerDown(portal)
    expect(onClose).not.toHaveBeenCalled()
  })
})
