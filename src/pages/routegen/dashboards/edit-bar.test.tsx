import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { EditBar, FloatingEditBar } from './edit-bar'

const bar = (props: Partial<Parameters<typeof EditBar>[0]>) => (
  <EditBar
    dirtyCount={1}
    saving={false}
    canSave
    onSave={vi.fn()}
    onDiscard={vi.fn()}
    lastChange={null}
    canUndo={false}
    canRedo={false}
    onUndo={vi.fn()}
    onRedo={vi.fn()}
    onAdd={vi.fn()}
    shortcutsOpen={false}
    onShortcutsOpenChange={vi.fn()}
    {...props}
  />
)

describe('EditBar', () => {
  it('offers to undo the change it names, then to redo it', () => {
    const onUndo = vi.fn()
    const onRedo = vi.fn()
    const { rerender } = render(
      bar({ lastChange: { label: 'Deleted Revenue', undone: false, seq: 1 }, canUndo: true, onUndo, onRedo }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onUndo).toHaveBeenCalledOnce()

    rerender(bar({ lastChange: { label: 'Deleted Revenue', undone: true, seq: 2 }, canRedo: true, onUndo, onRedo }))
    expect(screen.getByText('Undone: Deleted Revenue')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onRedo).toHaveBeenCalledOnce()
  })

  it('offers Undo and Redo together while history is left both ways', () => {
    const onUndo = vi.fn()
    const onRedo = vi.fn()
    render(
      bar({
        lastChange: { label: 'Moved Orders', undone: true, seq: 2 },
        canUndo: true,
        canRedo: true,
        onUndo,
        onRedo,
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onUndo).toHaveBeenCalledOnce()
    expect(onRedo).toHaveBeenCalledOnce()
  })

  it('names an undone change with nothing left to redo, and offers nothing', () => {
    render(bar({ lastChange: { label: 'Moved Orders', undone: true, seq: 2 } }))
    expect(screen.getByText('Undone: Moved Orders')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Undo|Redo/ })).toBeNull()
  })
})

describe('EditBar in the demo', () => {
  it('asks to sign up where Save would be, and says the changes are not kept', () => {
    render(bar({ canSave: false }))
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign up to save' })).toBeTruthy()
    expect(screen.getByText("The demo doesn't keep changes")).toBeTruthy()
  })
})

describe('FloatingEditBar', () => {
  const props = {
    dirtyCount: 0,
    saving: false,
    canSave: true,
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    lastChange: null,
    canUndo: false,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onAdd: vi.fn(),
    shortcutsOpen: false,
    onShortcutsOpenChange: vi.fn(),
  }

  it('stays out of the way while the header holds the bar, and shows when nothing does', () => {
    const { rerender } = render(<FloatingEditBar anchor={null} {...props} />)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    rerender(<FloatingEditBar {...props} />)
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
  })

  it("shows once the header's bar scrolls out of view, and steps aside when it's back", () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    render(<FloatingEditBar anchor={document.createElement('div')} {...props} />)
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

    act(() => report([{ isIntersecting: false }]))
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()

    act(() => report([{ isIntersecting: true }]))
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    vi.unstubAllGlobals()
  })
})
