import {
  type ComponentProps,
  Fragment,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useContainerWidth } from 'react-grid-layout'
import { type LayoutItem, Responsive, type ResponsiveLayouts } from 'react-grid-layout/legacy'
import { type DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import type { Granularity } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { useIsMobile } from '@/hooks/use-mobile'
import { BREAKPOINTS, TILE_MIN_H } from './constants'
import { tilePosition } from './draft-state'
import { DISPLAY_GRID_COLUMNS, displayPositionToStored, storedPositionToDisplay } from './grid-layout'
import type { StoredAnswers } from './stored-answers'
import { DashboardTileBody } from './tiles'
import type { TileType } from './types'

import 'react-grid-layout/css/styles.css'
import './grid.css'

// Without measureBeforeMount the grid lays out at a default 1280px, then slides every tile to the real width.
const ResponsiveGridLayoutWithWidth = (props: Omit<ComponentProps<typeof Responsive>, 'width'>) => {
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: true })
  return <div ref={containerRef}>{mounted ? <Responsive {...props} width={width} /> : null}</div>
}

// The editor renders a familiar 12-column grid with fixed gutters while the API
// continues to store positions in its existing 72-unit coordinate system.
const GRID_PITCH = 18
const GRID_HORIZONTAL_GAP = 16
const GRID_VERTICAL_GAP = 16
const GRID_MIN_WIDTH = 2

export type DashboardLayouts = ResponsiveLayouts<keyof typeof BREAKPOINTS>

export type DashboardMode = 'view' | 'edit'

const getTileType = (tile: DashboardTile): TileType => (tile.content.case === 'markdown' ? 'markdown' : 'insight')

// Min heights in fine rows (~18px each). Charts need real height; KPI tiles are
// compact (single number ± sparkline); markdown sits in between.
const getKindMinHeight = (kind: TileType) => (kind === 'insight' ? 15 : TILE_MIN_H)
const KPI_MIN_H = 9
const isKpiTile = (tile: DashboardTile) =>
  tile.content.case === 'insight' && tile.viewMode === DashboardTileViewMode.KPI

const getTileMinHeight = (tile: DashboardTile) => (isKpiTile(tile) ? KPI_MIN_H : getKindMinHeight(getTileType(tile)))

// Build react-grid-layout's single-breakpoint layout from each tile's stored
// position. Min width/height come from the tile kind, not storage, so a tile whose
// kind min shrank (e.g. a KPI tile) can still be resized down past a stale min.
const getLayoutsForTiles = (tiles: DashboardTile[]): DashboardLayouts => ({
  lg: tiles.map(tile => {
    const pos = storedPositionToDisplay(tilePosition(tile))
    const minH = getTileMinHeight(tile)
    return {
      i: tile.id,
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: Math.max(pos.h, minH),
      minW: GRID_MIN_WIDTH,
      minH,
      static: false,
    }
  }),
})

const SETTINGS_ID = '__settings__'
const rowsFor = (px: number) => Math.ceil((px + GRID_VERTICAL_GAP) / GRID_PITCH)

// The bottom of the visual row a tile sits in: every tile its rows overlap, and theirs in turn.
export const rowBottom = (items: readonly LayoutItem[], tileId: string) => {
  const tile = items.find(item => item.i === tileId)
  if (!tile) return undefined
  let bottom = tile.y + tile.h
  let grew = true
  while (grew) {
    grew = false
    for (const item of items) {
      if (item.y < bottom && item.y + item.h > tile.y && item.y + item.h > bottom) {
        bottom = item.y + item.h
        grew = true
      }
    }
  }
  return bottom
}

// The settings open in a full-width item under the tile's row, so the tiles keep the widths they're viewed at.
export const withSettingsRow = (items: readonly LayoutItem[], tileId: string, rows: number) => {
  const at = rowBottom(items, tileId)
  if (at === undefined) return [...items]
  return [
    ...items.map(item => (item.y >= at ? { ...item, y: item.y + rows } : item)),
    { i: SETTINGS_ID, x: 0, y: at, w: DISPLAY_GRID_COLUMNS, h: rows, isDraggable: false, isResizable: false },
  ]
}

// The strip's pointer, in percent across the board: over the tile's centre, or none when another tile stands between
// the two, which it would point at instead.
export const settingsAnchor = (items: readonly LayoutItem[], tileId: string) => {
  const tile = items.find(item => item.i === tileId)
  const strip = items.find(item => item.i === SETTINGS_ID)
  if (!tile || !strip) return null
  const centre = tile.x + tile.w / 2
  const between = items.some(
    item => item.y >= tile.y + tile.h && item.y < strip.y && item.x < centre && item.x + item.w > centre,
  )
  return between ? null : (centre / DISPLAY_GRID_COLUMNS) * 100
}

export const withoutSettingsRow = (items: readonly LayoutItem[]) => {
  const row = items.find(item => item.i === SETTINGS_ID)
  const rest = items.filter(item => item.i !== SETTINGS_ID)
  if (!row) return rest
  return rest.map(item => (item.y >= row.y + row.h ? { ...item, y: item.y - row.h } : item))
}

// An edit to the board or to another tile leaves this one's chart alone.
const GridTileBody = memo(function GridTileBody({
  tile,
  onPatchTile,
  ...props
}: Omit<ComponentProps<typeof DashboardTileBody>, 'onPatch'> & {
  onPatchTile?: (tileId: string, patch: Partial<DashboardTile>) => void
}) {
  const onPatch = useCallback((patch: Partial<DashboardTile>) => onPatchTile?.(tile.id, patch), [onPatchTile, tile.id])
  return <DashboardTileBody tile={tile} onPatch={onPatchTile ? onPatch : undefined} {...props} />
})

// Shaded tracks make each transparent gutter visible instead of representing
// the grid with twelve misleading start lines.
const GridGuides = () => {
  return (
    <div aria-hidden className="dashboard-grid-guides pointer-events-none absolute inset-0">
      <div
        className="grid h-full"
        style={{
          gridTemplateColumns: `repeat(${DISPLAY_GRID_COLUMNS}, minmax(0, 1fr))`,
          columnGap: GRID_HORIZONTAL_GAP,
        }}
      >
        {Array.from({ length: DISPLAY_GRID_COLUMNS }, (_, index) => (
          <span key={index} className="dashboard-grid-guide-column" />
        ))}
      </div>
    </div>
  )
}

export const DashboardGrid = ({
  tiles,
  mode = 'view',
  selectedTileId,
  highlightTileId,
  onDuplicateTile,
  onSelectTile,
  onPatchTile,
  onLayoutsChange,
  globalTimeRange,
  globalGranularity,
  globalFilters,
  storedAnswers,
  renderTile,
  settingsTileId,
  renderSettings,
}: {
  tiles: DashboardTile[]
  mode?: DashboardMode
  // The currently-selected tile id (drives a focus ring in edit mode).
  selectedTileId?: string | null
  // A just-added tile to briefly highlight and scroll into view.
  highlightTileId?: string | null
  onDuplicateTile?: (tile: DashboardTile) => void
  onSelectTile?: (tileId: string) => void
  onPatchTile?: (tileId: string, patch: Partial<DashboardTile>) => void
  onLayoutsChange?: (layouts: DashboardLayouts) => void
  globalTimeRange?: TimeRange
  globalGranularity?: Granularity
  globalFilters?: readonly ActiveFilter[]
  storedAnswers?: StoredAnswers
  // Override how each tile's body renders. Defaults to the editable DashboardTileBody;
  // the public/read-only viewer passes a body that renders pre-computed results.
  renderTile?: (tile: DashboardTile) => ReactNode
  // The tile whose settings show under its row, and the strip, given the tile's centre across the board in percent.
  settingsTileId?: string | null
  renderSettings?: (anchor: number | null) => ReactNode
}) => {
  const editable = mode === 'edit'
  const settingsOpen = Boolean(settingsTileId && renderSettings && tiles.some(tile => tile.id === settingsTileId))
  // The grid mounts a new item a render after its layout, so the strip is measured when its node arrives.
  const [settingsNode, setSettingsNode] = useState<HTMLDivElement | null>(null)
  const [settingsHeight, setSettingsHeight] = useState(360)
  useLayoutEffect(() => {
    if (!settingsNode) return
    const observer = new ResizeObserver(() => setSettingsHeight(settingsNode.offsetHeight))
    observer.observe(settingsNode)
    setSettingsHeight(settingsNode.offsetHeight || 360)
    return () => observer.disconnect()
  }, [settingsNode])
  useEffect(() => {
    if (!settingsNode) return
    // After react-grid-layout's 200ms move, so it scrolls to where the strip lands.
    const timer = window.setTimeout(() => settingsNode.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 220)
    return () => window.clearTimeout(timer)
  }, [settingsNode, settingsTileId])

  const layouts = useMemo(() => {
    const base = getLayoutsForTiles(tiles)
    if (!settingsOpen || !settingsTileId) return base
    return { lg: withSettingsRow(base.lg ?? [], settingsTileId, rowsFor(settingsHeight)) }
  }, [tiles, settingsOpen, settingsTileId, settingsHeight])
  const anchor = settingsTileId ? settingsAnchor(layouts.lg ?? [], settingsTileId) : null
  const isMobile = useIsMobile()
  const highlightRef = useRef<HTMLDivElement>(null)

  // Bring a just-added/duplicated tile into view so it never lands off-screen.
  useEffect(() => {
    if (highlightTileId && highlightRef.current) {
      highlightRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [highlightTileId])

  // Persist only on an explicit drag/resize stop, never on mount/reflow, so loading
  // a dashboard never triggers spurious writes. RGL hands the stop callback the
  // final layout array directly; we deliberately do NOT read it from onLayoutChange
  // via a ref, because RGL fires the stop callback *before* that final onLayoutChange,
  // so the ref would still hold the pre-edit layout.
  const persistLayout = (layout: readonly LayoutItem[]) => {
    if (!editable) return
    onLayoutsChange?.({
      lg: withoutSettingsRow(layout).map(item => ({ ...item, ...displayPositionToStored(item) })),
    })
  }

  const handleTileSelect = (tile: DashboardTile) => (event: React.MouseEvent) => {
    if (!editable || !onSelectTile) return
    const target = event.target as HTMLElement | null
    // Don't steal presses on the grip, the resize handle, controls, or editable text.
    if (
      target?.closest(
        '.tile-drag-handle, .react-resizable-handle, button, a, input, textarea, [contenteditable="true"], [data-no-drag="true"]',
      )
    )
      return
    onSelectTile(tile.id)
  }

  // The inner tile node, shared by the desktop grid and the mobile stack.
  // Selection, the highlight ref, and the click handler live here, not on the
  // grid-item root: react-grid-layout clones the root (wrapping it in
  // <DraggableCore>/<Resizable>) and overwrites its onMouseDown and ref with its
  // own. Props nested here are never clobbered.
  const renderTileContent = (tile: DashboardTile) => (
    <div
      ref={highlightTileId === tile.id ? highlightRef : undefined}
      onMouseDown={handleTileSelect(tile)}
      className={[
        'min-h-0 flex-1',
        selectedTileId === tile.id ? 'rounded-lg outline outline-2 outline-primary/40 outline-offset-2' : '',
        highlightTileId === tile.id ? 'rounded-lg outline outline-2 outline-amber-400 outline-offset-2' : '',
      ].join(' ')}
    >
      {renderTile ? (
        renderTile(tile)
      ) : (
        <GridTileBody
          tile={tile}
          editing={editable}
          onPatchTile={editable ? onPatchTile : undefined}
          globalTimeRange={globalTimeRange}
          globalGranularity={globalGranularity}
          globalFilters={globalFilters}
          storedAnswers={storedAnswers}
          onDuplicate={editable ? onDuplicateTile : undefined}
        />
      )}
    </div>
  )

  // Narrow viewports can't honor the proportional dashboard layout: a half-width
  // tile would be ~180px, a KPI ~60px. Stack every tile full-width in reading
  // order (top-to-bottom, then left-to-right) at its authored height, bypassing
  // react-grid-layout entirely. Keyed off the viewport; drag/resize is desktop-only.
  if (isMobile) {
    const ordered = [...tiles].sort((a, b) => {
      const pa = tilePosition(a)
      const pb = tilePosition(b)
      return pa.y - pb.y || pa.x - pb.x
    })
    return (
      <div className="flex flex-col gap-4">
        {ordered.map(tile => {
          const pos = tilePosition(tile)
          const height = Math.max(pos.h, getTileMinHeight(tile)) * GRID_PITCH
          return (
            <Fragment key={tile.id}>
              <div data-tile-stack-item className="group flex flex-col" style={{ height }}>
                {renderTileContent(tile)}
              </div>
              {settingsOpen && tile.id === settingsTileId ? (
                <div ref={setSettingsNode}>{renderSettings?.(50)}</div>
              ) : null}
            </Fragment>
          )
        })}
      </div>
    )
  }

  return (
    <div className="relative">
      {editable ? <GridGuides /> : null}
      <ResponsiveGridLayoutWithWidth
        className="layout dashboard-grid"
        breakpoints={BREAKPOINTS}
        cols={{ lg: DISPLAY_GRID_COLUMNS }}
        layouts={layouts}
        rowHeight={GRID_PITCH - GRID_VERTICAL_GAP}
        margin={[GRID_HORIZONTAL_GAP, GRID_VERTICAL_GAP]}
        containerPadding={[0, 0]}
        compactType="vertical"
        isDraggable={editable}
        isResizable={editable}
        draggableCancel="button, a, input, textarea, [contenteditable='true'], [data-no-drag='true'], .react-resizable-handle"
        draggableHandle=".tile-drag-handle"
        onDragStop={layout => persistLayout(layout)}
        onResizeStop={layout => persistLayout(layout)}
      >
        {tiles.map(tile => (
          // Cards fill their cell; react-grid-layout supplies the fixed gutter.
          <div key={tile.id} className="group flex h-full min-h-0 flex-col">
            {renderTileContent(tile)}
          </div>
        ))}
        {settingsOpen ? (
          <div key={SETTINGS_ID} className="z-10">
            <div ref={setSettingsNode}>{renderSettings?.(anchor)}</div>
          </div>
        ) : null}
      </ResponsiveGridLayoutWithWidth>
    </div>
  )
}
