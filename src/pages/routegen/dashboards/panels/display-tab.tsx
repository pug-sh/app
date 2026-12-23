import { create } from '@bufbuild/protobuf'
import { SmilePlusIcon } from 'lucide-react'
import {
  type DashboardTile,
  type DashboardTileViewMode,
  type TileHeader,
  TileHeaderSchema,
  type VisualizationOptions,
  VisualizationOptions_LegendPosition,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { EmojiPopover } from '@/components/emoji-picker/emoji-button'
import { OptionChip } from '@/components/option-chip'
import { TwemojiIcon } from '@/components/twemoji-icon'
import { Checkbox } from '@/components/ui/checkbox'
import { AnalysisControls } from '../../insights/analysis-controls'
import { ACCENT_TOKENS, accentStripClass } from '../accent-palette'
import { tilePosition } from '../draft-state'
import { storedPositionToDisplay } from '../grid-layout'
import { TILE_ICON_PALETTE, tileIcon } from '../tile-icons'
import {
  DASHBOARD_TILE_VIEW_MODES,
  DEFAULT_DASHBOARD_TILE_VIEW_MODE,
  dashboardTileViewModeToViewMode,
  MAP_TILE_VIEW_MODES,
  resolveDashboardLegendPosition,
  USER_FLOW_TILE_VIEW_MODES,
} from '../tile-settings'
import { tileOptionApplicability } from './option-applicability'
import { Section } from './section'

const ICON_CELL_CLASS = 'flex h-7 w-7 items-center justify-center rounded-md border transition-colors'
const iconCellState = (selected: boolean) =>
  selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/60'

const LEGEND_POSITION_OPTIONS = [
  { label: 'Top', value: VisualizationOptions_LegendPosition.TOP },
  { label: 'Bottom', value: VisualizationOptions_LegendPosition.BOTTOM },
  { label: 'Right', value: VisualizationOptions_LegendPosition.RIGHT },
]

// Of the board's 12 columns.
const WIDTHS = [
  { w: 3, label: '¼', name: 'Quarter width' },
  { w: 4, label: '⅓', name: 'Third width' },
  { w: 6, label: '½', name: 'Half width' },
  { w: 8, label: '⅔', name: 'Two thirds width' },
  { w: 12, label: 'Full', name: 'Full width' },
]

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
  let viewModeOptions: readonly { label: string; value: DashboardTileViewMode }[] = DASHBOARD_TILE_VIEW_MODES
  if (insightType === InsightType.USER_FLOW) viewModeOptions = USER_FLOW_TILE_VIEW_MODES
  if (insightType === InsightType.MAP) viewModeOptions = MAP_TILE_VIEW_MODES
  // viewMode and insightType are independent fields on one persisted message, so a tile saved by
  // an older build (or written straight to the API) can hold a combination this list has no entry
  // for. OptionChip falls back to String(value) on a miss, which puts a bare enum number ("view
  // 7") on screen. Show what the tile actually renders as instead; the Data tab reconciles the
  // stored value the next time any editor state changes.
  const viewModeValue = viewModeOptions.some(option => option.value === tile.viewMode)
    ? tile.viewMode
    : (viewModeOptions[0]?.value ?? DEFAULT_DASHBOARD_TILE_VIEW_MODE)
  const { showViewMode, showKpiOptions, showLegendOption, showPieLabelOption, showAnalysis } =
    tileOptionApplicability(tile)
  const legendShown = showLegendOption && tile.visualization?.hideLegend !== true
  const icon = tile.header?.icon ?? ''
  const iconFromPicker = !TILE_ICON_PALETTE.some(each => each === icon)
  const width = storedPositionToDisplay(tilePosition(tile)).w

  return (
    <div className="space-y-4">
      {showViewMode || legendShown ? (
        <div className="flex flex-wrap items-center gap-2">
          {showViewMode ? (
            <OptionChip
              label="view"
              options={viewModeOptions}
              value={viewModeValue}
              onChange={next => onPatch({ viewMode: next })}
            />
          ) : null}
          {legendShown ? (
            <OptionChip
              label="legend"
              options={LEGEND_POSITION_OPTIONS}
              value={resolveDashboardLegendPosition(tile.visualization?.legendPosition)}
              onChange={legendPosition => setViz({ legendPosition })}
            />
          ) : null}
        </div>
      ) : null}

      {showAnalysis ? (
        <Section label="Analysis">
          <AnalysisControls
            viz={tile.visualization}
            view={dashboardTileViewModeToViewMode(tile.viewMode)}
            granularity={granularity}
            spec={spec}
            onChange={setViz}
          />
        </Section>
      ) : null}

      {onWidth ? (
        <Section label="Width">
          <div className="flex flex-wrap gap-1.5">
            {WIDTHS.map(({ w, label, name }) => (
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
      ) : null}

      <Section label="Icon">
        <div className="flex flex-wrap gap-1.5">
          {TILE_ICON_PALETTE.map(each => (
            <button
              key={each || 'none'}
              type="button"
              className={`${ICON_CELL_CLASS} ${iconCellState(icon === each)}`}
              onClick={() => setHeader({ icon: each })}
              aria-label={each ? `Set icon ${each}` : 'Clear icon'}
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
                aria-label="More emoji"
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

      <Section label="Accent color">
        <div className="flex flex-wrap gap-1.5">
          {ACCENT_TOKENS.map(token => {
            const selected = (tile.header?.accentColor ?? '') === token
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
                aria-label={token ? `Set accent ${token}` : 'Clear accent'}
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
            <label htmlFor="tile-show-legend">Show legend</label>
          </div>
        ) : null}
        {showPieLabelOption ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="tile-show-pie-labels"
              checked={tile.visualization?.hidePieLabels !== true}
              onCheckedChange={checked => setViz({ hidePieLabels: checked !== true })}
            />
            <label htmlFor="tile-show-pie-labels">Show labels</label>
          </div>
        ) : null}
        {showKpiOptions ? (
          <div className="flex items-center gap-2">
            <Checkbox
              id="tile-hide-sparkline"
              checked={tile.visualization?.hideSparkline === true}
              onCheckedChange={checked => setViz({ hideSparkline: checked === true })}
            />
            <label htmlFor="tile-hide-sparkline">Hide sparkline</label>
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <Checkbox
            id="tile-hide-title"
            checked={tile.header?.hideTitle === true}
            onCheckedChange={checked => setHeader({ hideTitle: checked === true })}
          />
          <label htmlFor="tile-hide-title">Hide title</label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="tile-borderless"
            checked={tile.header?.borderless === true}
            onCheckedChange={checked => setHeader({ borderless: checked === true })}
          />
          <label htmlFor="tile-borderless">Borderless</label>
        </div>
      </div>
    </div>
  )
}
