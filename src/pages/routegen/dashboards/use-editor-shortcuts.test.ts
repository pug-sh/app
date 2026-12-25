import { fireEvent, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useEditorShortcuts } from './use-editor-shortcuts'

const edit = () => {
  const editor = {
    active: true,
    dirty: true,
    selected: true,
    onSave: vi.fn(),
    onDeselect: vi.fn(),
    onAdd: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onRemove: vi.fn(),
    onDuplicate: vi.fn(),
    onNudge: vi.fn(),
    onResize: vi.fn(),
    onToggleShortcuts: vi.fn(),
  }
  renderHook(() => useEditorShortcuts(editor))
  return editor
}

it('goes by where a key is on a layout with no Latin letters, such as the Russian one', () => {
  const { onSave, onUndo } = edit()
  fireEvent.keyDown(document.body, { key: 'ы', code: 'KeyS', ctrlKey: true })
  fireEvent.keyDown(document.body, { key: 'я', code: 'KeyZ', ctrlKey: true })
  expect(onSave).toHaveBeenCalledOnce()
  expect(onUndo).toHaveBeenCalledOnce()
})

it('goes by the letter on a Latin layout, wherever that is', () => {
  const { onUndo } = edit()
  // A French keyboard has W where an English one has Z.
  fireEvent.keyDown(document.body, { key: 'w', code: 'KeyZ', ctrlKey: true })
  expect(onUndo).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyW', ctrlKey: true })
  expect(onUndo).toHaveBeenCalledOnce()
})
