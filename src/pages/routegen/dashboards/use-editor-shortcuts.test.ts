import { fireEvent, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { COMPOSING } from '@/test/composing'
import { useEditorShortcuts } from './use-editor-shortcuts'

const edit = (active = true) => {
  const editor = {
    active,
    dirty: true,
    selected: true,
    onSave: vi.fn(),
    onDeselect: vi.fn(),
    onAdd: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onRemove: vi.fn(),
    onCopy: vi.fn(),
    onDuplicate: vi.fn(),
    onNudge: vi.fn(),
    onResize: vi.fn(),
    onToggleShortcuts: vi.fn(),
    onEdit: vi.fn(),
  }
  renderHook(() => useEditorShortcuts(editor))
  return editor
}

it.each([
  ['ы', 'KeyS', 'onSave'],
  ['я', 'KeyZ', 'onUndo'],
  ['Я', 'KeyZ', 'onRedo'],
  ['н', 'KeyY', 'onRedo'],
  ['л', 'KeyK', 'onAdd'],
  ['с', 'KeyC', 'onCopy'],
  ['в', 'KeyD', 'onDuplicate'],
] as const)('takes Ctrl+%s on a Russian layout for the key at %s', (key, code, done) => {
  const editor = edit()
  fireEvent.keyDown(document.body, { key, code, ctrlKey: true, shiftKey: key === 'Я' })
  expect(editor[done]).toHaveBeenCalledOnce()
})

it.each(COMPOSING)('leaves an input method the Escape that drops its word, %s', (_, composing) => {
  const { onDeselect } = edit()
  fireEvent.keyDown(document.body, { key: 'Escape', ...composing })
  expect(onDeselect).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(onDeselect).toHaveBeenCalledOnce()
})

it('starts editing with the key a Russian layout has in the place of E', () => {
  const { onEdit } = edit(false)
  fireEvent.keyDown(document.body, { key: 'у', code: 'KeyE' })
  expect(onEdit).toHaveBeenCalledOnce()
})

// A Dvorak layout types these where an English one has E and Z.
it('goes by the sign a key types too, wherever that is', () => {
  const { onEdit } = edit(false)
  fireEvent.keyDown(document.body, { key: '.', code: 'KeyE' })
  expect(onEdit).not.toHaveBeenCalled()
  const { onUndo } = edit()
  fireEvent.keyDown(document.body, { key: ';', code: 'KeyZ', ctrlKey: true })
  expect(onUndo).not.toHaveBeenCalled()
})

it('goes by the letter on a Latin layout, wherever that is', () => {
  const { onUndo } = edit()
  // A French keyboard has W where an English one has Z.
  fireEvent.keyDown(document.body, { key: 'w', code: 'KeyZ', ctrlKey: true })
  expect(onUndo).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyW', ctrlKey: true })
  expect(onUndo).toHaveBeenCalledOnce()
})

it('leaves Ctrl+C to the browser while text is marked, or a field has focus', () => {
  const { onCopy } = edit()
  const copy = (target: Element) => fireEvent.keyDown(target, { key: 'c', code: 'KeyC', ctrlKey: true })
  const text = document.body.appendChild(document.createElement('p'))
  text.textContent = 'Signups last week'
  const field = document.body.appendChild(document.createElement('input'))
  window.getSelection()?.selectAllChildren(text)
  // True where nothing took the key from the browser.
  expect(copy(document.body)).toBe(true)
  window.getSelection()?.removeAllRanges()
  expect(copy(field)).toBe(true)
  expect(onCopy).not.toHaveBeenCalled()
  expect(copy(document.body)).toBe(false)
  expect(onCopy).toHaveBeenCalledOnce()
  text.remove()
  field.remove()
})
