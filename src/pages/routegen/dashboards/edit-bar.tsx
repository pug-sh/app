import { plural, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Check, Keyboard, Pencil, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import BusyLabel from '@/components/busy-label'
import { DemoSignUpLink } from '@/components/demo-banner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import { McpGuideLink } from './mcp-guide-link'

import './edit-bar.css'

// The last step taken, or undone.
export type LastChange = { label: string; undone: boolean; seq: number }

const changeText = ({ label, undone }: LastChange) => (undone ? t`Undone: ${label}` : label)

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
          <span className="truncate text-muted-foreground">{changeText(change)}</span>
        </span>
      ) : null}
    </span>
    {canUndo ? <HistoryButton label={t`Undo`} onClick={onUndo} /> : null}
    {canRedo ? <HistoryButton label={t`Redo`} onClick={onRedo} /> : null}
  </span>
)

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent)
const mod = (key: string, shift = false) => {
  if (MAC) return `${shift ? '⇧' : ''}⌘${key}`
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- the names of keys
  return `Ctrl+${shift ? 'Shift+' : ''}${key}`
}

const shortcuts = () => [
  [t`Undo`, mod('Z')],
  [t`Redo`, mod('Z', true)],
  [t`Save`, mod('S')],
  [t`Add a tile`, mod('K')],
  [t`Duplicate the tile`, mod('D')],
  [t`Delete the tile`, t({ message: 'Delete', context: 'the key' })],
  [t`Move the tile`, t`Arrow keys`],
  [t`Resize the tile`, MAC ? t`⇧ Arrow keys` : t`Shift+Arrow keys`],
  [t`Deselect`, t`Esc`],
  [t`Edit the dashboard`, 'E'],
  [t`These shortcuts`, '?'],
]

const ShortcutsButton = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => (
  <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger
      render={
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t`Keyboard shortcuts`}
          title={t`Keyboard shortcuts`}
          data-keeps-tile
        >
          <Keyboard className="size-4" />
        </Button>
      }
    />
    <PopoverContent align="end" className="w-64">
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-xs">
        {shortcuts().map(([action, keys]) => (
          <div key={action} className="contents">
            <dt className="text-muted-foreground">{action}</dt>
            <dd>
              <kbd className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-sans text-xs">{keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-faint text-xs">
        <Trans>The tile ones act on the selected tile. E works outside edit mode.</Trans>
      </p>
    </PopoverContent>
  </Popover>
)

// Whether the element is on screen; true while unwatched or where that can't be told.
const useInView = (node: HTMLElement | null, watch: boolean) => {
  const [inView, setInView] = useState(true)
  useEffect(() => {
    if (!watch || !node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting ?? true))
    observer.observe(node)
    return () => observer.disconnect()
  }, [node, watch])
  return inView
}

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
  onAdd: () => void
  shortcutsOpen: boolean
  onShortcutsOpenChange: (open: boolean) => void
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
  onAdd,
  shortcutsOpen,
  onShortcutsOpenChange,
}: EditBarProps & { variant?: 'inline' | 'floating' }) => {
  const [confirming, setConfirming] = useState(false)
  const [barNode, setBarNode] = useState<HTMLDivElement | null>(null)
  // The header's bar holds the shortcuts only while it's on screen: the floating one has them otherwise.
  const inView = useInView(barNode, variant === 'inline')

  // Auto-revert the discard confirmation on any pointerdown outside the bar.
  useEffect(() => {
    if (!confirming) return
    const onPointerDown = (event: PointerEvent) => {
      if (barNode && !barNode.contains(event.target as Node)) setConfirming(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [confirming, barNode])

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

  const floating = variant === 'floating'

  return (
    <div
      ref={setBarNode}
      className={
        floating
          ? 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-4 py-2 shadow-sm dark:border-foreground/15'
          : 'flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2'
      }
    >
      {floating ? (
        <span className="flex shrink-0 items-center gap-2 font-medium text-foreground text-sm">
          <Pencil className="size-3.5 text-muted-foreground" />
          <Trans>Editing</Trans>
        </span>
      ) : null}
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {dirtyCount === 0 ? t`No changes` : plural(dirtyCount, { one: '# change', other: '# changes' })}
      </span>
      {/* With longer words, the buttons take a second row to leave this room. The demo's would in English too. */}
      <span className={cn('flex flex-1', !floating && 'max-w-80', canSave && 'md:min-w-52')}>
        <LastChangeLine change={lastChange} canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
      </span>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {/* Pressing it leaves the selected tile selected, for the new one to go beside. */}
        <Button size="sm" variant="ghost" data-keeps-tile onClick={onAdd} disabled={saving}>
          <Plus className="size-4" />
          <Trans>Add tile</Trans>
        </Button>
        <ShortcutsButton open={shortcutsOpen && inView} onOpenChange={onShortcutsOpenChange} />
        {confirming ? (
          <span className="text-muted-foreground text-xs">
            {plural(dirtyCount, { one: 'Discard # change?', other: 'Discard # changes?' })}
          </span>
        ) : canSave ? (
          <span className="mr-1">
            <McpGuideLink>
              <Trans>Set up with AI</Trans>
            </McpGuideLink>
          </span>
        ) : (
          <span className="mr-1 text-muted-foreground text-xs">
            <Trans>The demo doesn't keep changes</Trans>
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          className={confirming ? 'text-negative' : undefined}
          onClick={handleDiscardClick}
          disabled={saving}
        >
          {confirming ? t`Confirm discard` : t`Discard`}
        </Button>
        {canSave ? (
          <Button size="sm" onClick={onSave} disabled={saving || dirtyCount === 0}>
            <BusyLabel busy={saving}>
              <Trans>Save</Trans>
            </BusyLabel>
          </Button>
        ) : (
          <DemoSignUpLink className={buttonVariants({ size: 'sm' })}>
            <Trans>Sign up to save</Trans>
          </DemoSignUpLink>
        )}
      </div>
    </div>
  )
}

// Shown while the header's bar is out of view: null until that bar mounts, and with no anchor (undefined) always.
// It sticks within its parent, so it goes above the page. In the canvas it would cover the top of the first tile.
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
    <div className="sticky top-2 z-30 mx-page-gutter h-0">
      <div className="duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2">
        <EditBar {...props} />
      </div>
    </div>
  )
}

export const SavedMark = () => (
  <span role="status" className="dashboard-saved-mark flex items-center gap-1 text-muted-foreground text-xs">
    <Check className="size-3.5" />
    <Trans>Saved</Trans>
  </span>
)
