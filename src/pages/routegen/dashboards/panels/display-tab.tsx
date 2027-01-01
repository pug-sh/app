import { clone, create } from '@bufbuild/protobuf'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { SmilePlusIcon } from 'lucide-react'
import {
  type DashboardTile,
  DashboardTileViewMode,
  InsightTileContentSchema,
  type TileHeader,
  TileHeaderSchema,
  type VisualizationOptions,
  VisualizationOptions_LegendPosition,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { EmojiPopover } from '@/components/emoji-picker/emoji-button'
import { OptionChip } from '@/components/option-chip'
import { TwemojiIcon } from '@/components/twemoji-icon'
import { Checkbox } from '@/components/ui/checkbox'
import { i18n } from '@/lib/language'
import { AnalysisControls } from '../../insights/analysis-controls'
import { nestBlockedReason } from '../../insights/nested-totals'
import { weekdayHourBlockedReason } from '../../insights/weekday-hour-view'
import { ACCENT_TOKENS, type AccentToken, accentStripClass } from '../accent-palette'
import { tilePosition } from '../draft-state'
import { storedPositionToDisplay } from '../grid-layout'
import { buildInsightSpec, getInsightEditorDefaults } from '../query'
import { TILE_ICON_PALETTE, tileIcon } from '../tile-icons'
import {
  DEFAULT_DASHBOARD_TILE_VIEW_MODE,
  dashboardTileViewModes,
  dashboardTileViewModeToViewMode,
  drawnViewMode,
  howOftenTileViewModes,
  mapTileViewModes,
  newAndLostTileViewModes,
  resolveDashboardLegendPosition,
  specForView,
  userFlowTileViewModes,
  weekdayHourTileViewMode,
} from '../tile-settings'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

// oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
const ICON_CELL_CLASS = 'flex h-7 w-7 items-center justify-center rounded-md border transition-colors'
const iconCellState = (selected: boolean) =>
  selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/60'

const legendPositions = () => [
  { label: t`Top`, value: VisualizationOptions_LegendPosition.TOP },
  { label: t`Bottom`, value: VisualizationOptions_LegendPosition.BOTTOM },
  { label: t`Right`, value: VisualizationOptions_LegendPosition.RIGHT },
]

// Of the board's 12 columns.
const widths = () => [
  { w: 3, label: '¼', name: t`Quarter width` },
  { w: 4, label: '⅓', name: t`Third width` },
  { w: 6, label: '½', name: t`Half width` },
  { w: 8, label: '⅔', name: t`Two thirds width` },
  { w: 12, label: t`Full`, name: t`Full width` },
]

const ACCENT_LABELS: Record<AccentToken, MessageDescriptor> = {
  '': msg`Clear accent`,
  blue: msg`Set accent blue`,
  green: msg`Set accent green`,
  red: msg`Set accent red`,
  amber: msg`Set accent amber`,
  purple: msg`Set accent purple`,
  gray: msg`Set accent gray`,
}

const tileViews = (spec: InsightQuerySpec | undefined): { label: string; value: DashboardTileViewMode }[] => {
  if (spec?.insightType === InsightType.USER_FLOW) return [...userFlowTileViewModes()]
  if (spec?.insightType === InsightType.MAP) return [...mapTileViewModes()]
  if (spec?.insightType === InsightType.HOW_OFTEN) return [...howOftenTileViewModes()]
  if (spec?.insightType === InsightType.NEW_AND_LOST) return [...newAndLostTileViewModes()]
  // The server has no hours of a week for sessions.
  return [...dashboardTileViewModes(), ...(spec?.session ? [] : [weekdayHourTileViewMode()])]
}

export const WidthSection = ({ tile, onWidth }: { tile: DashboardTile; onWidth: (w: number) => void }) => {
  const width = storedPositionToDisplay(tilePosition(tile)).w
  return (
    <Section label={t`Width`}>
      <div className="flex flex-wrap gap-1.5">
        {widths().map(({ w, label, name }) => (
          <button
            key={w}
            type="button"
            aria-label={name}
            aria-pressed={width === w}
            title={name}
            className={`${ICON_CELL_CLASS} ${iconCellState(width === w)} ${w === 12 ? 'w-auto px-2 text-xs' : 'text-sm'}`}
            onClick={() => onWidth(w)}
          >
            {label}
          </button>
        ))}
      </div>
    </Section>
  )
}

type DisplayTabProps = {
  tile: DashboardTile
  onPatch: (patch: Partial<DashboardTile>) => void
  onWidth?: (w: number) => void
  // The board's, which names the windows of a rolling average.
  granularity?: Granularity
}

export const DisplayTab = ({ tile, onPatch, onWidth, granularity = Granularity.DAY }: DisplayTabProps) => {
  // Spread the existing message so a patch from this tab preserves fields owned by
  // the Format tab (and vice versa): both tabs edit the same tile. create()
  // clones-or-defaults so the base is always a complete message.
  const setHeader = (next: Partial<TileHeader>) =>
    onPatch({ header: { ...create(TileHeaderSchema, tile.header), ...next } })

  const setViz = (next: Partial<VisualizationOptions>) =>
    onPatch({ visualization: { ...create(VisualizationOptionsSchema, tile.visualization), ...next } })

  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  const insightType = spec?.insightType
  const viewModeOptions = tileViews(spec)
  // viewMode and insightType are independent fields on one persisted message, so a tile saved by
  // an older build (or written straight to the API) can hold a combination this list has no entry
  // for. OptionChip falls back to String(value) on a miss, which puts a bare enum number ("view
  // 7") on screen. Show what the tile actually renders as instead; the Data tab reconciles the
  // stored value the next time any editor state changes.
  const drawnView = drawnViewMode(spec, tile.viewMode)
  const viewModeValue =
    viewModeOptions.find(({ value }) => value === drawnView)?.value ??
    viewModeOptions[0]?.value ??
    DEFAULT_DASHBOARD_TILE_VIEW_MODE
  // The hours of a week and a sunburst each ask another query than the views beside them. It goes with the view, so that
  // one step back undoes both.
  const setView = (viewMode: DashboardTileViewMode) => {
    const isWeekdayHour = viewMode === DashboardTileViewMode.WEEKDAY_HOUR
    let asked = spec && specForView(spec, viewMode)
    if (isWeekdayHour || insightType === InsightType.WEEKDAY_HOUR) {
      const { eventEntries: entries, ...defaults } = getInsightEditorDefaults(tile)
      asked = buildInsightSpec({
        ...defaults,
        entries,
        insightType: isWeekdayHour ? InsightType.WEEKDAY_HOUR : InsightType.TRENDS,
      })
    }
    if (asked === spec) return onPatch({ viewMode })
    onPatch({ viewMode, content: { case: 'insight', value: create(InsightTileContentSchema, { spec: asked }) } })
  }
  // With the view that is drawn, as the stored one can be of a sunburst that is a line by now, which has no usual range.
  const setUsualRange = (includeUsualRange: boolean) => {
    if (!spec) return
    const asked = clone(InsightQuerySpecSchema, spec)
    asked.includeUsualRange = includeUsualRange
    onPatch({
      viewMode: viewModeValue,
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec: asked }) },
    })
  }
  const viewBlockedReason = (view: DashboardTileViewMode) => {
    if (!spec) return null
    if (view === DashboardTileViewMode.SUNBURST) return nestBlockedReason(spec)
    return view === DashboardTileViewMode.WEEKDAY_HOUR ? weekdayHourBlockedReason(spec) : null
  }
  const { showViewMode, showKpiOptions, showLegendOption, showPieLabelOption, showAnalysis } =
    tileOptionApplicability(tile)
  const legendShown = showLegendOption && tile.visualization?.hideLegend !== true
  const icon = tile.header?.icon ?? ''
  const iconFromPicker = !TILE_ICON_PALETTE.some(each => each === icon)

  return (
    <div className="space-y-4">
      {showViewMode || legendShown ? (
        <div className="flex flex-wrap items-center gap-2">
          {showViewMode ? (
            <OptionChip
              label={t`view`}
              options={viewModeOptions}
              value={viewModeValue}
              onChange={setView}
              isOptionDisabled={viewBlockedReason}
            />
          ) : null}
          {legendShown ? (
            <OptionChip
              label={t`legend`}
              options={legendPositions()}
              value={resolveDashboardLegendPosition(tile.visualization?.legendPosition)}
              onChange={legendPosition => setViz({ legendPosition })}
            />
          ) : null}
        </div>
      ) : null}

      {showAnalysis ? (
        <Section label={t`Analysis`}>
          <AnalysisControls
            viz={tile.visualization}
            view={dashboardTileViewModeToViewMode(drawnView)}
            granularity={granularity}
            spec={spec}
            onChange={setViz}
            onUsualRange={setUsualRange}
          />
        </Section>
      ) : null}

      {onWidth ? <WidthSection tile={tile} onWidth={onWidth} /> : null}

      <Section label={t`Icon`}>
        <div className="flex flex-wrap gap-1.5">
          {TILE_ICON_PALETTE.map(each => (
            <button
              key={each || 'none'}
              type="button"
              className={`${ICON_CELL_CLASS} ${iconCellState(icon === each)}`}
              onClick={() => setHeader({ icon: each })}
              aria-label={each ? t`Set icon ${each}` : t`Clear icon`}
            >
              {each ? <TwemojiIcon emoji={each} size={14} /> : '∅'}
            </button>
          ))}
          <EmojiPopover
            value={icon}
            onSelect={picked => setHeader({ icon: tileIcon(picked) })}
            trigger={
              <button
                type="button"
                className={`${ICON_CELL_CLASS} ${iconCellState(iconFromPicker)}`}
                aria-label={t`More emoji`}
              />
            }
          >
            {iconFromPicker ? (
              <TwemojiIcon emoji={icon} size={14} />
            ) : (
              <SmilePlusIcon className="size-3.5 text-muted-foreground" />
            )}
          </EmojiPopover>
        </div>
      </Section>

      <Section label={t`Accent color`}>
        <div className="flex flex-wrap gap-1.5">
          {ACCENT_TOKENS.map(token => {
            const selected = (tile.header?.accentColor ?? '') === token
            // oxlint-disable-next-line lingui/no-unlocalized-strings -- CSS classes
            const strip = accentStripClass(token) || 'border border-dashed border-muted'
            return (
              <button
                key={token || 'none'}
                type="button"
                className={[
                  'flex h-7 w-7 items-center justify-center rounded-md border transition-colors',
                  selected ? 'border-primary' : 'border-border hover:opacity-80',
                ].join(' ')}
                onClick={() => setHeader({ accentColor: token })}
                aria-label={i18n._(ACCENT_LABELS[token])}
              >
                <span className={`inline-block h-3 w-3 rounded-sm ${strip}`} />
              </button>
            )
          })}
        </div>
      </Section>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
        {showLegendOption ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="tile-show-legend"
              checked={tile.visualization?.hideLegend !== true}
              onCheckedChange={checked => setViz({ hideLegend: checked !== true })}
            />
            <label htmlFor="tile-show-legend">
              <Trans>Show legend</Trans>
            </label>
          </div>
        ) : null}
        {showPieLabelOption ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="tile-show-pie-labels"
              checked={tile.visualization?.hidePieLabels !== true}
              onCheckedChange={checked => setViz({ hidePieLabels: checked !== true })}
            />
            <label htmlFor="tile-show-pie-labels">
              <Trans>Show labels</Trans>
            </label>
          </div>
        ) : null}
        {showKpiOptions ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="tile-hide-sparkline"
              checked={tile.visualization?.hideSparkline === true}
              onCheckedChange={checked => setViz({ hideSparkline: checked === true })}
            />
            <label htmlFor="tile-hide-sparkline">
              <Trans>Hide sparkline</Trans>
            </label>
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <Checkbox
            id="tile-hide-title"
            checked={tile.header?.hideTitle === true}
            onCheckedChange={checked => setHeader({ hideTitle: checked === true })}
          />
          <label htmlFor="tile-hide-title">
            <Trans>Hide title</Trans>
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="tile-borderless"
            checked={tile.header?.borderless === true}
            onCheckedChange={checked => setHeader({ borderless: checked === true })}
          />
          <label htmlFor="tile-borderless">
            <Trans>Borderless</Trans>
          </label>
        </div>
      </div>
    </div>
  )
}
