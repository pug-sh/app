import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  ClipboardCopy,
  Copy,
  MoreHorizontal,
  PanelsTopLeft,
  Pencil,
  RefreshCw,
  Share,
  Trash2,
  TrendingUp,
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { trackFeature } from '@/analytics/pug'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { type Granularity, QueryRequestSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import { canAtom } from '@/auth/permissions'
import type { TimeRange } from '@/components/date-range-picker'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { useSentProperties } from '@/components/event-filters/hooks'
import { NotLoadedPrint } from '@/components/not-loaded-print'
import { ShareChartButton } from '@/components/share-chart-button'
import { TwemojiIcon } from '@/components/twemoji-icon'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { themeStyleAtom } from '@/data/theme.atoms'
import { activeProjectTimezoneAtom } from '@/data/workspace.atoms'
import { useNearScreen } from '@/hooks/use-near-screen'
import { useSavedEvents } from '@/hooks/use-saved-events'
import { fmtDateRange, resolveDashboardTimeRangePreset } from '@/lib/date-presets'
import { tileLinks } from '@/lib/insights-link'
import { renderMarkdownHTML } from '@/lib/markdown'
import { readNoteParam } from '@/lib/note-link'
import { hasSavedEvent } from '@/lib/saved-events'
import { TILE_SURFACE } from '@/lib/tile-surface'
import { stripWidth } from '@/theme/style'
import { TestItem } from '../ideas/test-item'
import { NotesMenuItem } from '../insights/charts/notes-control'
import { withWholeLimit } from '../insights/funnel-options'
import { accentStripClass } from './accent-palette'
import { AddToDashboard } from './add-to-dashboard'
import { TileAnswerAge } from './answer-age'
import { compareToFromPeriod, drawsPrior } from './compare-query'
import { copyTileAtom } from './copy.atoms'
import { applyDashboardFilters, dashboardFilterOverlap } from './dashboard-filters'
import { buildDuplicateTileInput } from './duplicate-tile'
import { FilterOverlapFlag, filteredEmptyQualifier } from './filter-overlap-flag'
import { DashboardInsightContent, type ShownAnswer } from './insight-tile-content'
import { MenuList, menuListPopup } from './menu-list'
import { getInitialGranularity, getProtoRange } from './query'
import type { AnswerAge, StoredAnswers } from './stored-answers'
import { TileHeaderEdit } from './tile-header-edit'
import { TileLinkItems } from './tile-links'
import { isKpiTile, isUnreadableTile, tileDrawsNotes, tileLook } from './tile-settings'
import { unsavableTile } from './upsert-dashboard'

const NO_FILTERS: readonly ActiveFilter[] = []

type TileContentProps = {
  tile: DashboardTile
  editing?: boolean
  onPatch?: (patch: Partial<DashboardTile>) => void
}

export const TileShell = ({
  tile,
  editing,
  onPatch,
  children,
  bodyRef,
  flag,
  twoActions = false,
}: TileContentProps & {
  children: ReactNode
  bodyRef?: RefObject<HTMLDivElement | null>
  flag?: ReactNode
  // Whether two buttons share the top right corner, Share and the tile's menu, rather than one.
  twoActions?: boolean
}) => {
  const hideTitle = tile.header?.hideTitle === true
  const accent = tile.header?.accentColor ?? ''
  const icon = tile.header?.icon ?? ''
  const borderless = tile.header?.borderless === true
  const isKpi = isKpiTile(tile)
  const { line } = useAtomValue(themeStyleAtom)

  let header: ReactNode = null
  if (editing && onPatch) {
    // Edit mode keeps the grip so the tile stays draggable, and shows a hidden title as hidden.
    header = <TileHeaderEdit tile={tile} onPatch={onPatch} hideTitle={hideTitle} flag={flag} />
  } else if (!hideTitle && (tile.displayName.trim() || tile.description.trim() || icon)) {
    header = (
      <div
        className={`flex min-w-0 shrink-0 items-start gap-2 ${twoActions ? 'pr-16' : 'pr-8'} ${isKpi ? 'mb-1' : 'mb-3'}`}
      >
        {icon ? <TwemojiIcon emoji={icon} size={16} className="mt-0.5" /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <h3
              translate="no"
              className={
                isKpi
                  ? 'min-w-16 truncate font-sans text-sm font-normal text-muted-foreground'
                  : 'min-w-16 truncate text-base'
              }
            >
              {tile.displayName}
            </h3>
            {flag}
          </div>
          {tile.description ? (
            // The smallest KPI tile has room for one line beside its figure.
            <p
              translate="no"
              className={`mt-1 text-xs text-muted-foreground ${isKpi ? 'truncate' : ''}`}
              title={isKpi ? tile.description : undefined}
            >
              {tile.description}
            </p>
          ) : null}
        </div>
      </div>
    )
  } else if (flag) {
    // Clear of the share and tile-menu buttons.
    header = <div className={`absolute top-4 z-10 ${twoActions ? 'right-20' : 'right-12'}`}>{flag}</div>
  }

  return (
    <div
      className={[
        'group @container relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg p-4',
        borderless ? '' : TILE_SURFACE,
      ].join(' ')}
    >
      {accent ? (
        <div
          className={`absolute top-0 left-0 h-full ${accentStripClass(accent)}`}
          style={{ width: stripWidth(line) }}
          aria-hidden
        />
      ) : null}
      {header}
      <div
        ref={bodyRef}
        data-tile-editing={editing || undefined}
        className={['min-h-0 flex-1 overflow-hidden pt-0.5', editing ? 'pointer-events-none select-none' : ''].join(
          ' ',
        )}
      >
        {children}
      </div>
    </div>
  )
}

export const DashboardMarkdownTile = ({ tile, editing, onPatch }: TileContentProps) => {
  const body = tile.content.case === 'markdown' ? tile.content.value.body : undefined
  const html = useMemo(() => (body === undefined ? '' : renderMarkdownHTML(body)), [body])
  if (body === undefined) return null

  return (
    <TileShell tile={tile} editing={editing} onPatch={onPatch}>
      <div
        translate="no"
        className="markdown-body h-full overflow-auto pr-1 text-sm leading-6 text-foreground"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </TileShell>
  )
}

export const DashboardUnreadableTile = ({ tile, editing, onPatch }: TileContentProps) => (
  <TileShell tile={tile} editing={editing} onPatch={onPatch}>
    {/* Centered by its margins, so that a tile too small for it scrolls from the first line on. */}
    <div className="flex h-full overflow-auto text-muted-foreground">
      <p className="m-auto max-w-sm text-center text-sm wrap-anywhere">
        <Trans>This chart can't be shown right now. It's still saved.</Trans>
      </p>
    </div>
  </TileShell>
)

const savedSpec = ({ content }: DashboardTile) => (content.case === 'insight' ? content.value.spec : undefined)

// What the event a tile's sum is divided by is known to have, and so which of the board's filters it can take. Until
// that's known the tile waits, or it would show one number and then another.
interface Spend {
  has?: readonly string[]
  waits: boolean
}

// A link to a note opens it on the first chart to read it, wherever that is, and its numbers need that chart's answer.
const opensNote = () => readNoteParam(window.location.search) !== undefined

const DashboardInsightTile = ({
  tile,
  findsStep,
  editing,
  onPatch,
  globalTimeRange,
  globalGranularity,
  globalFilters,
  storedAnswers,
  bodyRef,
  onShown,
  onMissed,
  spend,
}: TileContentProps & {
  findsStep?: boolean
  globalTimeRange?: TimeRange
  globalGranularity?: Granularity
  globalFilters?: readonly ActiveFilter[]
  storedAnswers?: StoredAnswers
  bodyRef?: RefObject<HTMLDivElement | null>
  onShown?: (shown: ShownAnswer | undefined) => void
  onMissed?: () => void
  spend: Spend
}) => {
  const filters = globalFilters ?? NO_FILTERS
  const saved = savedSpec(tile)
  const query = useMemo(() => {
    const spec = applyDashboardFilters(saved, filters, spend.has)
    return spec ? create(QueryRequestSchema, { spec }) : undefined
  }, [saved, filters, spend.has])
  const overlap = dashboardFilterOverlap(saved, filters, spend.has)
  const flagged = overlap.filters.length > 0 || overlap.splits.length > 0
  const { near, watch } = useNearScreen(opensNote)

  const [age, setAge] = useState<AnswerAge>()
  const report = storedAnswers?.report
  useEffect(() => {
    if (!report) return
    report(tile.id, age?.computedAt)
    return () => report(tile.id, undefined)
  }, [report, tile.id, age])

  return (
    <TileShell
      tile={tile}
      editing={editing}
      onPatch={onPatch}
      bodyRef={bodyRef}
      twoActions={!editing}
      flag={
        age || flagged ? (
          <span className="ml-auto flex min-w-0 items-start gap-2">
            {age ? <TileAnswerAge age={age} editing={editing} /> : null}
            {flagged ? <FilterOverlapFlag overlap={overlap} /> : null}
          </span>
        ) : null
      }
    >
      {/* A placeholder that pulsed below the screen would keep the browser drawing for as long as nobody scrolls. */}
      <div ref={watch} className={near ? 'h-full' : 'h-full **:animate-none print:hidden'}>
        <DashboardInsightContent
          tile={tile}
          query={query}
          filters={filters}
          defaultTimeRange={undefined}
          timeRangeOverride={globalTimeRange}
          granularityOverride={globalGranularity}
          queryKeyPrefix={tile.id}
          emptyQualifier={filteredEmptyQualifier(overlap, filters.length > 0)}
          spendHas={spend.has}
          refreshes={storedAnswers?.refreshes}
          onAnswerAge={storedAnswers ? setAge : undefined}
          onShown={onShown}
          onMissed={onMissed}
          editing={editing}
          compact
          findsStep={findsStep}
          held={!near || spend.waits}
        />
      </div>
      {near ? null : <NotLoadedPrint />}
    </TileShell>
  )
}

// The range a tile's chart draws, resolved as the insight content does: the global override wins, else the tile's
// embedded spec, else defaults. A text tile has none.
const tileRange = (tile: DashboardTile, globalTimeRange?: TimeRange) => {
  if (tile.content.case !== 'insight') return undefined
  const query = create(QueryRequestSchema, { spec: tile.content.value.spec })
  return globalTimeRange ?? resolveDashboardTimeRangePreset(undefined, getProtoRange(query.timeRange))
}

// The range ("May 13" to "Jun 12") in the shared card's corner, marked Filtered while dashboard filters apply.
const formatTileMeta = (tile: DashboardTile, globalTimeRange?: TimeRange, filtered = false) => {
  const range = tileRange(tile, globalTimeRange)
  if (!range) return ''
  const dates = fmtDateRange(range)
  return filtered ? t`${dates} · Filtered` : dates
}

// Where a tile leads, over the range and with the filters the board draws it with.
const DashboardTileLinks = ({
  tile,
  editing,
  globalTimeRange,
  globalGranularity,
  globalFilters,
  spend,
}: {
  tile: DashboardTile
  editing?: boolean
  globalTimeRange?: TimeRange
  globalGranularity?: Granularity
  globalFilters?: readonly ActiveFilter[]
  spend: Spend
}) => {
  const timeZone = useAtomValue(activeProjectTimezoneAtom)
  const spec = applyDashboardFilters(savedSpec(tile), globalFilters ?? NO_FILTERS, spend.has)
  const { events: saved } = useSavedEvents(hasSavedEvent(spec))
  if (!spec || spend.waits) return null
  const query = create(QueryRequestSchema, { spec })
  const range = globalTimeRange ?? resolveDashboardTimeRangePreset(undefined, getProtoRange(query.timeRange))
  const granularity = globalGranularity ?? getInitialGranularity(query)
  // The address has the dates without their name, by which a month that grows gets its limit.
  const links = tileLinks(withWholeLimit(spec, range), {
    range,
    granularity,
    timeZone,
    saved,
    look: tileLook(spec, tile),
    comparePrior: drawsPrior(compareToFromPeriod(tile.compare), tile.viewMode, spec),
  })
  if (editing) return <TileLinkItems links={{ insights: links.insights }} place="dashboard" />
  return (
    <>
      <TileLinkItems links={links} place="dashboard" />
      <TestItem spec={spec} place="dashboard" />
    </>
  )
}

// oxlint-disable-next-line lingui/no-unlocalized-strings -- our analytics stay English
const COPY_FEATURE = { featureId: 'dashboard.tile_copy', featureName: 'Copy tile to dashboard' }

const CORNER_BUTTON =
  // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
  'absolute top-4 z-20 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[popup-open]:opacity-100 any-pointer-coarse:opacity-100 print:hidden'

export const DashboardTileBody = ({
  tile,
  findsStep,
  editing,
  onPatch,
  onDuplicate,
  onRemove,
  onEdit,
  globalTimeRange,
  globalGranularity,
  globalFilters,
  storedAnswers,
}: {
  tile: DashboardTile
  // Whether its funnel's split has no step yet.
  findsStep?: boolean
  editing?: boolean
  onPatch?: (patch: Partial<DashboardTile>) => void
  onDuplicate?: (tile: DashboardTile) => void
  onRemove?: (tileId: string) => void
  // Outside edit mode, for someone who can edit: edit the board with this tile selected.
  onEdit?: (tileId: string) => void
  globalTimeRange?: TimeRange
  globalGranularity?: Granularity
  globalFilters?: readonly ActiveFilter[]
  storedAnswers?: StoredAnswers
}) => {
  // Points at just the chart region so the share button snapshots the chart as-is,
  // then draws its own card chrome (editable title + time range) around it.
  const chartRef = useRef<HTMLDivElement>(null)
  const insight = tile.content.case === 'insight'
  const canShare = !editing && insight
  const readable = !isUnreadableTile(tile)
  const canDuplicate = !!editing && !!onDuplicate && readable
  const copyTile = useSetAtom(copyTileAtom)

  // This tile's own Refreshes, on top of the board's, and the range and buckets the last one moved it to while the
  // board's stand.
  const [refreshes, setRefreshes] = useState(0)
  const [refreshed, setRefreshed] = useState<{
    board: [TimeRange | undefined, Granularity | undefined]
    range?: TimeRange
    granularity?: Granularity
  }>()
  const stands = !!refreshed && refreshed.board[0] === globalTimeRange && refreshed.board[1] === globalGranularity
  const timeRange = stands ? refreshed.range : globalTimeRange
  const granularity = stands ? refreshed.granularity : globalGranularity
  // The chart on screen stays up while the next one loads, so Share names it and the menu's links open it.
  const [shown, setShown] = useState<ShownAnswer>()
  const drawn = shown ?? { range: timeRange, granularity, filters: globalFilters }
  const answers = useMemo(
    () => storedAnswers && { ...storedAnswers, refreshes: storedAnswers.refreshes + refreshes },
    [storedAnswers, refreshes],
  )
  const canRefresh = !editing && insight && !!storedAnswers
  const refresh = () => {
    setRefreshed({ board: [globalTimeRange, globalGranularity], ...storedAnswers?.refreshed(tile) })
    setRefreshes(count => count + 1)
  }

  // Asked for here, since a menu that asked by itself would lead to other numbers until it knew.
  const { properties: has, loading } = useSentProperties(savedSpec(tile)?.retentionSpend?.event?.kind)
  const spend = { has, waits: loading && !!globalFilters?.length }

  // The demo's viewer can edit, but never saves.
  const canCopy = useAtomValue(canAtom)('update', 'dashboard') && canDuplicate
  const [menuOpen, setMenuOpen] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const copying = copyOpen && canCopy
  const handleCopy = () => {
    const unsavable = unsavableTile({ tiles: [tile] })
    if (unsavable) {
      toast.error(unsavable.error)
      return
    }
    setCopyOpen(true)
  }

  const notes = tileDrawsNotes(tile)
  const menu = readable || !!(editing ? onRemove : onEdit)

  return (
    <div className="group @container relative h-full min-h-0">
      <div className="h-full min-h-0">
        {tile.content.case === 'markdown' ? (
          <DashboardMarkdownTile tile={tile} editing={editing} onPatch={onPatch} />
        ) : isUnreadableTile(tile) ? (
          <DashboardUnreadableTile tile={tile} editing={editing} onPatch={onPatch} />
        ) : (
          <DashboardInsightTile
            tile={tile}
            findsStep={findsStep}
            editing={editing}
            onPatch={onPatch}
            globalTimeRange={timeRange}
            globalGranularity={granularity}
            globalFilters={globalFilters}
            storedAnswers={answers}
            bodyRef={chartRef}
            onShown={setShown}
            onMissed={storedAnswers ? refresh : undefined}
            spend={spend}
          />
        )}
      </div>
      {canShare ? (
        <ShareChartButton
          targetRef={chartRef}
          defaultTitle={tile.displayName}
          meta={formatTileMeta(tile, drawn.range, (drawn.filters?.length ?? 0) > 0)}
          fallbackName={`chart-${tile.id}`}
          trigger={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t`Share chart`}
              title={t`Share chart`}
              data-no-drag="true"
              onMouseDown={event => event.stopPropagation()}
              // Both buttons would cover the title of a tile this narrow.
              className={`${CORNER_BUTTON} ${menu ? 'right-11 any-pointer-coarse:@max-[11rem]:hidden' : 'right-4'}`}
            >
              <Share className="size-4" />
            </Button>
          }
        />
      ) : null}
      {menu ? (
        <DropdownMenu
          open={menuOpen}
          onOpenChange={open => {
            setMenuOpen(open)
            if (open) setCopyOpen(false)
          }}
        >
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t`Tile menu`}
                className={`${CORNER_BUTTON} right-4`}
                onMouseDown={event => event.stopPropagation()}
              />
            }
          >
            <MoreHorizontal className="size-3.5" />
          </DropdownMenuTrigger>
          {/* The tile is around the menu for React, and a press that reached it would select it. */}
          <DropdownMenuContent
            align="end"
            className="w-auto min-w-44"
            onMouseDown={event => event.stopPropagation()}
            {...(copying ? menuListPopup(t`Copy to dashboard`) : {})}
          >
            {copying ? (
              <MenuList>
                <AddToDashboard
                  tile={buildDuplicateTileInput(tile)}
                  range={tileRange(tile, drawn.range)}
                  feature={COPY_FEATURE}
                  excludeId={tile.dashboardId}
                  onClose={() => setMenuOpen(false)}
                />
              </MenuList>
            ) : (
              <>
                {canDuplicate ? (
                  <DropdownMenuItem onClick={() => onDuplicate(tile)}>
                    <Copy className="size-4" />
                    <Trans>Duplicate</Trans>
                  </DropdownMenuItem>
                ) : null}
                {canCopy ? (
                  <DropdownMenuItem closeOnClick={false} onClick={handleCopy}>
                    <PanelsTopLeft className="size-4" />
                    <Trans>Copy to dashboard</Trans>
                  </DropdownMenuItem>
                ) : null}
                <DashboardTileLinks
                  tile={tile}
                  editing={editing}
                  globalTimeRange={drawn.range}
                  globalGranularity={drawn.granularity}
                  globalFilters={drawn.filters}
                  spend={spend}
                />
                {canRefresh ? (
                  <DropdownMenuItem
                    onClick={() => {
                      trackFeature({ featureId: 'dashboard.tile_refresh', featureName: 'Refresh tile' })
                      refresh()
                    }}
                  >
                    <RefreshCw className="size-4" />
                    <Trans>Refresh this tile</Trans>
                  </DropdownMenuItem>
                ) : null}
                {readable ? (
                  <DropdownMenuItem onClick={() => copyTile(tile)}>
                    <ClipboardCopy className="size-4" />
                    <Trans>Copy tile</Trans>
                  </DropdownMenuItem>
                ) : null}
                {!editing && onEdit ? (
                  <DropdownMenuItem onClick={() => onEdit(tile.id)}>
                    <Pencil className="size-4" />
                    <Trans>Edit tile</Trans>
                  </DropdownMenuItem>
                ) : null}
                {notes ? <NotesMenuItem /> : null}
                {editing && onRemove ? (
                  <DropdownMenuItem variant="destructive" onClick={() => onRemove(tile.id)}>
                    <Trash2 className="size-4" />
                    <Trans>Delete</Trans>
                  </DropdownMenuItem>
                ) : null}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

export const DashboardEmptyState = ({ title, description }: { title: string; description?: string }) => (
  <div className="flex flex-col items-center justify-center py-16 text-center">
    <TrendingUp className="mb-4 h-10 w-10 opacity-15" />
    <p className="mb-1 text-sm font-medium">{title}</p>
    {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
  </div>
)
