import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { GripVertical } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { untitledTile } from './constants'
import { InlineEditableText } from './editor-shared'

// Shown on the tile under the pointer or selected, and always where there's no hover. Unselectable, or a drag's text
// selection reaches the title beside it and leaves it focused, taking the next Delete.
const GRIP_CLASS =
  'cursor-grab select-none text-faint opacity-0 transition-opacity active:cursor-grabbing group-hover/tile:opacity-100 group-data-selected/tile:opacity-100 any-pointer-coarse:opacity-100'

// Edit-mode tile header: the grip is the *only* drag handle (matched by
// react-grid-layout's dragConfig.handle), and the title/description are
// inline-editable in place. When the title is hidden, collapse to just the grip
// plus a muted hint so the editor reflects the hidden state.
export const TileHeaderEdit = ({
  tile,
  onPatch,
  hideTitle,
  flag,
}: {
  tile: DashboardTile
  onPatch: (patch: Partial<DashboardTile>) => void
  hideTitle?: boolean
  flag?: ReactNode
}) => {
  const [focused, setFocused] = useState(false)
  // A tile with nothing in its header draws none when viewed, so the grip keeps out of the body's way. Not while a
  // field has focus: emptying the title would take the field away mid-edit.
  if (!focused && !hideTitle && !tile.displayName.trim() && !tile.description.trim() && !tile.header?.icon) {
    return (
      <div className="absolute top-4 right-10 z-10 flex items-start gap-2">
        {flag}
        <span className={`tile-drag-handle ${GRIP_CLASS}`} aria-label={t`Drag to move tile`}>
          <GripVertical className="size-4" />
        </span>
      </div>
    )
  }
  return (
    <div
      className="mb-2 flex items-start gap-2 pr-8"
      onFocus={() => setFocused(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      <span className={`tile-drag-handle mt-0.5 shrink-0 ${GRIP_CLASS}`} aria-label={t`Drag to move tile`}>
        <GripVertical className="size-4" />
      </span>
      {hideTitle ? (
        <span className="mt-0.5 text-faint text-xs italic">
          <Trans>Title hidden</Trans>
        </span>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <div className="min-w-16 flex-1">
              <InlineEditableText
                value={tile.displayName}
                onChange={next => onPatch({ displayName: next })}
                placeholder={untitledTile()}
                className="font-medium text-sm outline-hidden"
              />
            </div>
            {flag}
          </div>
          <InlineEditableText
            value={tile.description}
            onChange={next => onPatch({ description: next })}
            placeholder={t`Add a description`}
            className="text-muted-foreground text-xs outline-hidden"
          />
        </div>
      )}
      {hideTitle ? flag : null}
    </div>
  )
}
