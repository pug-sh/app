import { Check, Loader2, Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DemoSignUpLink } from '@/components/demo-banner'
import { Button, buttonVariants } from '@/components/ui/button'

import { McpGuideLink } from './mcp-guide-link'

import './edit-bar.css'

// The last step taken, or undone.
export type LastChange = { label: string; undone: boolean; seq: number }

const HistoryButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" onClick={onClick} className="shrink-0 text-link underline-offset-4 hover:underline">
    {label}
  </button>
)

const LastChangeLine = ({
  change,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  change: LastChange | null
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}) => (
  // Only the label's column shrinks, so Undo and Redo keep their room.
  <span className="grid auto-cols-max grid-flow-col grid-cols-[minmax(0,auto)] items-center gap-2 text-xs">
    <span aria-live="polite" className="flex min-w-0 items-center">
      {change ? (
        <span
          key={change.seq}
          className="flex min-w-0 items-center gap-2 duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1"
        >
          <span aria-hidden className="text-faint">
            ·
          </span>
          <span className="truncate text-muted-foreground">
            {change.undone ? `Undone: ${change.label}` : change.label}
          </span>
        </span>
      ) : null}
    </span>
    {canUndo ? <HistoryButton label="Undo" onClick={onUndo} /> : null}
    {canRedo ? <HistoryButton label="Redo" onClick={onRedo} /> : null}
  </span>
)

type EditBarProps = {
  dirtyCount: number
  saving: boolean
  canSave: boolean
  onSave: () => void
  onDiscard: () => void
  lastChange: LastChange | null
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}

// Inline, it takes Edit's place in the header, so entering edit mode doesn't push the board down.
export const EditBar = ({
  variant = 'floating',
  dirtyCount,
  saving,
  canSave,
  onSave,
  onDiscard,
  lastChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: EditBarProps & { variant?: 'inline' | 'floating' }) => {
  const [confirming, setConfirming] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)

  // Auto-revert the discard confirmation on any pointerdown outside the bar.
  useEffect(() => {
    if (!confirming) return
    const onPointerDown = (event: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) setConfirming(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [confirming])

  const handleDiscardClick = () => {
    // No changes → nothing to lose, exit immediately without confirming.
    if (dirtyCount === 0) {
      onDiscard()
      return
    }
    if (!confirming) {
      setConfirming(true)
      return
    }
    setConfirming(false)
    onDiscard()
  }

  const changes = `${dirtyCount} ${dirtyCount === 1 ? 'change' : 'changes'}`
  const floating = variant === 'floating'

  return (
    <div
      ref={barRef}
      className={
        floating
          ? 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-4 py-2 shadow-sm dark:border-foreground/15'
          : 'flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2'
      }
    >
      {floating ? (
        <span className="flex shrink-0 items-center gap-2 font-medium text-foreground text-sm">
          <Pencil className="size-3.5 text-muted-foreground" />
          Editing
        </span>
      ) : null}
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {dirtyCount === 0 ? 'No changes' : changes}
      </span>
      <span className={floating ? 'flex flex-1' : 'flex max-w-80 flex-1'}>
        <LastChangeLine change={lastChange} canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
      </span>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {confirming ? (
          <span className="text-muted-foreground text-xs">Discard {changes}?</span>
        ) : canSave ? (
          <span className="mr-1">
            <McpGuideLink>Set up with AI</McpGuideLink>
          </span>
        ) : (
          <span className="mr-1 text-muted-foreground text-xs">The demo doesn't keep changes</span>
        )}
        <Button
          size="sm"
          variant="ghost"
          className={confirming ? 'text-negative' : undefined}
          onClick={handleDiscardClick}
          disabled={saving}
        >
          {confirming ? 'Confirm discard' : 'Discard'}
        </Button>
        {canSave ? (
          <Button size="sm" onClick={onSave} disabled={saving || dirtyCount === 0}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Save
          </Button>
        ) : (
          <DemoSignUpLink className={buttonVariants({ size: 'sm' })}>Sign up to save</DemoSignUpLink>
        )}
      </div>
    </div>
  )
}

// Shown while the header's bar is out of view: null until that bar mounts, and with no anchor (undefined) always.
export const FloatingEditBar = ({ anchor, ...props }: EditBarProps & { anchor?: HTMLElement | null }) => {
  const [anchorShown, setAnchorShown] = useState(true)
  useEffect(() => {
    if (!anchor || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setAnchorShown(entry?.isIntersecting ?? true))
    observer.observe(anchor)
    return () => observer.disconnect()
  }, [anchor])
  if (anchor !== undefined && anchorShown) return null
  return (
    <div className="sticky top-2 z-30 h-0">
      <div className="duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2">
        <EditBar {...props} />
      </div>
    </div>
  )
}

export const SavedMark = () => (
  <span role="status" className="dashboard-saved-mark flex items-center gap-1 text-muted-foreground text-xs">
    <Check className="size-3.5" />
    Saved
  </span>
)
