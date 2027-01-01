import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { Copy, Trash2, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import { Button } from '@/components/ui/button'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { cn } from '@/lib/utils'
import { untitledTile } from './constants'
import { InlineEditableText } from './editor-shared'
import { DataTab } from './panels/data-tab'
import { DisplayTab, WidthSection } from './panels/display-tab'
import { FormatTab } from './panels/format-tab'
import { tileOptionApplicability } from './panels/option-applicability'
import { isUnreadableTile } from './tile-settings'

export type TileConfigPanelProps = {
  tile: DashboardTile
  // Where the tile sits across the board, in percent, for the pointer on the strip's top edge.
  anchor: number | null
  granularity: Granularity | undefined
  onClose: () => void
  onPatch: (patch: Partial<DashboardTile>, opening?: boolean, found?: boolean) => void
  onWidth: (w: number) => void
  onDelete: () => void
  onDuplicate: () => void
}

const Column = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <div className="mb-3 flex items-center gap-2">
      <span className="font-medium text-muted-foreground text-xs uppercase tracking-wider">{label}</span>
      <div className="h-px flex-1 bg-border" />
    </div>
    {children}
  </div>
)

export const TileConfigPanel = ({
  tile,
  anchor,
  granularity,
  onClose,
  onPatch,
  onWidth,
  onDelete,
  onDuplicate,
}: TileConfigPanelProps) => {
  const { showKpiOptions, showValueFormat } = tileOptionApplicability(tile)
  const hasFormat = showKpiOptions || showValueFormat
  const unreadable = isUnreadableTile(tile)

  // Any press in the app outside the strip and the tiles closes it. Tiles select themselves, and popups portal
  // outside #root. It waits for the press's click, as closing moves Add tile from under a finger (see useTakeBack).
  // But it closes before Add tile hears that click, or the new tile would go beside the one still selected.
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    let pressedOutside = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const onPointerDown = (event: PointerEvent) => {
      // An earlier press that got no click has left its timer, and this one may be inside or on the next tile.
      clearTimeout(timer)
      timer = undefined
      const target = event.target as Element | null
      pressedOutside =
        !!target &&
        !ref.current?.contains(target) &&
        !!document.getElementById('root')?.contains(target) &&
        !target.closest('.react-grid-item, [data-tile-stack-item], [data-keeps-tile], [data-sonner-toaster]')
    }
    const onPointerUp = () => {
      if (pressedOutside) timer = setTimeout(onClose, 400)
      pressedOutside = false
    }
    const onClick = () => {
      if (timer === undefined) return
      clearTimeout(timer)
      onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('click', onClick, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('click', onClick, true)
    }
  }, [onClose])

  return (
    <section ref={ref} aria-label={t`Tile settings`} className={cn('relative rounded-lg', TILE_SURFACE)}>
      {anchor === null ? null : (
        <span
          aria-hidden
          className="absolute -top-[7px] size-3 rotate-45 border-border border-t border-l bg-background dark:border-foreground/15 card-tiles:border-transparent"
          style={{ left: `clamp(1rem, calc(${anchor}% - 6px), calc(100% - 1.75rem))` }}
        />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-border/60 border-b px-4 py-2.5">
        <div className="min-w-20 flex-1">
          <InlineEditableText
            value={tile.displayName}
            onChange={next => onPatch({ displayName: next })}
            placeholder={untitledTile()}
            className="font-medium text-sm outline-hidden"
          />
        </div>
        <div className="flex items-center gap-2">
          {unreadable ? null : (
            <Button size="sm" variant="ghost" className="font-normal text-sm" onClick={onDuplicate}>
              <Copy className="size-4" />
              <Trans>Duplicate</Trans>
            </Button>
          )}
          <Button size="sm" variant="ghost" className="font-normal text-negative text-sm" onClick={onDelete}>
            <Trash2 className="size-4" />
            <Trans>Delete</Trans>
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label={t`Close tile settings`}>
            <X className="size-4" />
          </Button>
        </div>
      </div>
      {unreadable ? (
        <div className="p-4">
          <Column label={t`Display`}>
            <WidthSection tile={tile} onWidth={onWidth} />
          </Column>
        </div>
      ) : (
        <div className="grid gap-x-8 gap-y-6 p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Column label={tile.content.case === 'markdown' ? t`Text` : t`Data`}>
            <DataTab tile={tile} onPatch={onPatch} granularity={granularity} />
          </Column>
          <div className="min-w-0 space-y-6">
            <Column label={t`Display`}>
              <DisplayTab tile={tile} onPatch={onPatch} onWidth={onWidth} granularity={granularity} />
            </Column>
            {hasFormat ? (
              <Column label={t`Format`}>
                <FormatTab tile={tile} onPatch={onPatch} />
              </Column>
            ) : null}
          </div>
        </div>
      )}
    </section>
  )
}
