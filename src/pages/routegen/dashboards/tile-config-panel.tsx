import { PanelRightClose, PanelRightOpen, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Button } from '@/components/ui/button'
import { InlineEditableText } from './editor-shared'
import { DataTab } from './panels/data-tab'
import { DisplayTab } from './panels/display-tab'
import { FormatTab } from './panels/format-tab'

type Tab = 'data' | 'display' | 'format'

export type TileConfigPanelProps = {
  tile: DashboardTile | null
  collapsed: boolean
  // Goes up when a refused save needs the Data tab: the tile may already be open on Display or Format.
  dataTabRequests: number
  onToggleCollapse: () => void
  onClose: () => void
  onPatch: (patch: Partial<DashboardTile>) => void
  // Insight-spec edits (the Data tab) bypass undo history: that tab owns its own
  // editor state, so a recorded undo would desync it. See patchSelectedTileSilent.
  onPatchSpec: (patch: Partial<DashboardTile>) => void
  onDelete: () => void
  onDuplicate: () => void
}

export const TileConfigPanel = ({
  tile,
  collapsed,
  dataTabRequests,
  onToggleCollapse,
  onClose,
  onPatch,
  onPatchSpec,
  onDelete,
  onDuplicate,
}: TileConfigPanelProps) => {
  const [tab, setTab] = useState<Tab>('data')
  useEffect(() => {
    if (dataTabRequests > 0) setTab('data')
  }, [dataTabRequests])

  if (collapsed) {
    return (
      <aside className="sticky top-16 flex max-h-[calc(100svh-6rem)] w-10 shrink-0 flex-col items-center self-start border-border/60 border-l bg-background py-3">
        <Button size="icon-xs" variant="ghost" onClick={onToggleCollapse} aria-label="Expand panel">
          <PanelRightOpen className="size-4" />
        </Button>
      </aside>
    )
  }

  return (
    <aside className="sticky top-16 flex max-h-[calc(100svh-6rem)] w-80 shrink-0 flex-col self-start border-border/60 border-l bg-background">
      <div className="flex items-center justify-between gap-2 border-border/60 border-b px-4 py-3">
        {tile ? (
          <div className="min-w-0 flex-1">
            <InlineEditableText
              value={tile.displayName}
              onChange={next => onPatch({ displayName: next })}
              placeholder="Untitled tile"
              className="font-medium text-sm outline-hidden"
            />
          </div>
        ) : (
          <div className="min-w-0 flex-1 truncate font-medium text-sm">Tile settings</div>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <Button size="icon-xs" variant="ghost" onClick={onToggleCollapse} aria-label="Collapse panel">
            <PanelRightClose className="size-4" />
          </Button>
          {tile ? (
            <Button size="icon-xs" variant="ghost" onClick={onClose} aria-label="Deselect tile">
              <X className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>

      {tile ? (
        <>
          <div className="flex border-border/60 border-b px-2">
            {(['data', 'display', 'format'] as const).map(t => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={[
                  'px-3 py-2 font-medium text-xs uppercase tracking-wider transition-colors',
                  tab === t
                    ? 'border-primary border-b-2 text-foreground'
                    : 'border-transparent border-b-2 text-muted-foreground hover:text-foreground',
                ].join(' ')}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 overflow-auto p-4">
            {tab === 'data' ? <DataTab tile={tile} onPatch={onPatchSpec} /> : null}
            {tab === 'display' ? <DisplayTab tile={tile} onPatch={onPatch} /> : null}
            {tab === 'format' ? <FormatTab tile={tile} onPatch={onPatch} /> : null}
          </div>

          <div className="flex items-center justify-between gap-2 border-border/60 border-t px-4 py-2">
            <Button size="sm" variant="ghost" onClick={onDuplicate}>
              Duplicate
            </Button>
            <Button size="sm" variant="ghost" className="text-negative" onClick={onDelete}>
              Delete
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-muted-foreground text-sm">
          Select a tile to edit its data, display, and format.
        </div>
      )}
    </aside>
  )
}
