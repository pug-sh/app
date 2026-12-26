import { useEffect } from 'react'
import { isComposing } from '@/lib/composing'
import type { Nudge } from './grid-layout'

const ARROWS: Record<string, Nudge> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }

// Where a key belongs to what has focus: a field, or a menu, list or popup that steps with the arrows.
const ownsKeys = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest(
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
    'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"], [role="slider"]',
  )

// A layout with letters of its own, such as Russian, sends я for the key a Latin one sends z for.
const letterOf = ({ key, code }: KeyboardEvent) => {
  const isOfAnotherScript = /^(?!\p{Script=Latin})[\p{L}\p{M}]$/u.test(key)
  const place = isOfAnotherScript ? /^Key([A-Z])$/.exec(code)?.[1] : undefined
  return (place ?? key).toLowerCase()
}

// Editor keyboard shortcuts and an unsaved-changes guard, in edit mode; E alone works outside it.
// Esc only deselects: leaving edit mode stays explicit.
export const useEditorShortcuts = ({
  active,
  dirty,
  onSave,
  onDeselect,
  onAdd,
  onUndo,
  onRedo,
  selected,
  onRemove,
  onDuplicate,
  onNudge,
  onResize,
  onToggleShortcuts,
  onEdit,
}: {
  active: boolean
  dirty: boolean
  onSave: () => void
  onDeselect: () => void
  onAdd: () => void
  onUndo: () => void
  onRedo: () => void
  selected: boolean
  onRemove: () => void
  onDuplicate: () => void
  onNudge: (nudge: Nudge) => void
  onResize: (nudge: Nudge) => void
  onToggleShortcuts: () => void
  // E, outside edit mode.
  onEdit?: () => void
}) => {
  useEffect(() => {
    if (active || !onEdit) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (letterOf(event) !== 'e' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (ownsKeys(event.target)) return
      event.preventDefault()
      onEdit()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, onEdit])

  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (isComposing(event)) return
      const mod = event.metaKey || event.ctrlKey
      // Undo (mod+Z) / redo (mod+Shift+Z, or mod+Y on Windows). While a text field is
      // focused, defer to the browser's native text undo so editing a tile title with
      // Ctrl+Z reverts the typing, not a tile move.
      if (mod && (letterOf(event) === 'z' || (letterOf(event) === 'y' && !event.shiftKey))) {
        const target = event.target as HTMLElement | null
        // oxlint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
        if (target?.closest('input, textarea, [contenteditable="true"]')) return
        event.preventDefault()
        if (letterOf(event) === 'y' || event.shiftKey) onRedo()
        else onUndo()
        return
      }
      if (mod && letterOf(event) === 's') {
        if (!dirty) return // nothing to save: leave the browser's default alone
        event.preventDefault() // beat the browser's native "save page" dialog
        onSave()
        return
      }
      if (mod && letterOf(event) === 'k') {
        event.preventDefault()
        onAdd()
        return
      }
      if (event.key === 'Escape') {
        onDeselect()
        return
      }
      if (ownsKeys(event.target) || event.altKey) return
      if (event.key === '?' && !mod) {
        event.preventDefault()
        onToggleShortcuts()
        return
      }
      // The rest act on the selected tile; without one the keys keep their own meaning, the page's scroll included.
      if (!selected) return
      if (mod && !event.shiftKey && letterOf(event) === 'd') {
        event.preventDefault()
        onDuplicate()
        return
      }
      if (mod) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        onRemove()
        return
      }
      const nudge = ARROWS[event.key]
      if (!nudge) return
      event.preventDefault()
      if (event.shiftKey) onResize(nudge)
      else onNudge(nudge)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    active,
    dirty,
    onSave,
    onDeselect,
    onAdd,
    onUndo,
    onRedo,
    selected,
    onRemove,
    onDuplicate,
    onNudge,
    onResize,
    onToggleShortcuts,
  ])

  useEffect(() => {
    if (!active || !dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [active, dirty])
}
