import { clone } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  type DashboardTile,
  DashboardTileViewMode,
  VisualizationOptions_LegendPosition,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ViewMode, viewDrawsNotes } from '../insights/constants'
import { formatOnly, type Look, PLAIN_LOOK } from '../insights/look'
import { nestBlockedReason } from '../insights/nested-totals'

export const DEFAULT_DASHBOARD_TILE_VIEW_MODE = DashboardTileViewMode.LINE

export const resolveDashboardLegendPosition = (position: VisualizationOptions_LegendPosition | undefined) => {
  if (position === VisualizationOptions_LegendPosition.BOTTOM) {
    return VisualizationOptions_LegendPosition.BOTTOM
  }
  if (position === VisualizationOptions_LegendPosition.RIGHT) {
    return VisualizationOptions_LegendPosition.RIGHT
  }
  return VisualizationOptions_LegendPosition.TOP
}

export const dashboardTileViewModes = () =>
  [
    { label: t`KPI`, value: DashboardTileViewMode.KPI },
    { label: t`Line`, value: DashboardTileViewMode.LINE },
    { label: t`Area`, value: DashboardTileViewMode.AREA },
    { label: t`Bar (grouped)`, value: DashboardTileViewMode.BAR_GROUPED },
    { label: t`Bar (stacked)`, value: DashboardTileViewMode.BAR_STACKED },
    { label: t`Pie`, value: DashboardTileViewMode.PIE },
    { label: t`Sunburst`, value: DashboardTileViewMode.SUNBURST },
    { label: t`Table`, value: DashboardTileViewMode.TABLE },
  ] as const

// The hours of a week are one more view of a trend here, and a question of their own to the server. So a tile's view
// and the type of its query change together.
export const weekdayHourTileViewMode = () => ({
  label: t`Weekday and hour`,
  value: DashboardTileViewMode.WEEKDAY_HOUR,
})

// Sankey is deliberately absent from the list above: it is the only view a user-flow tile can
// take, and no other insight type can render it. Offering it beside the trends views let a
// trends tile be set to Sankey, which silently drew a bar chart. A one-option picker looks
// redundant, but it names the tile's view the same way every other tile's does, and it is where
// further flow layouts would land.
export const userFlowTileViewModes = () => [{ label: t`Sankey`, value: DashboardTileViewMode.SANKEY }] as const

// Same reasoning as Sankey above: the only view a map tile can take, kept as a named picker rather
// than no picker at all. A second entry lands here if the ranked country table ever becomes a view.
export const mapTileViewModes = () => [{ label: t`Map`, value: DashboardTileViewMode.MAP }] as const

export const howOftenTileViewModes = () => [{ label: t`How often`, value: DashboardTileViewMode.HOW_OFTEN }] as const

export const newAndLostTileViewModes = () =>
  [{ label: t`New and lost`, value: DashboardTileViewMode.NEW_AND_LOST }] as const

export const getInitialDashboardTileViewMode = (mode: DashboardTileViewMode | undefined): DashboardTileViewMode => {
  switch (mode) {
    case DashboardTileViewMode.LINE:
    case DashboardTileViewMode.AREA:
    case DashboardTileViewMode.BAR_GROUPED:
    case DashboardTileViewMode.BAR_STACKED:
    case DashboardTileViewMode.PIE:
    case DashboardTileViewMode.SUNBURST:
    case DashboardTileViewMode.TABLE:
      return mode
    case DashboardTileViewMode.SANKEY:
    case DashboardTileViewMode.MAP:
    case DashboardTileViewMode.HOW_OFTEN:
    case DashboardTileViewMode.WEEKDAY_HOUR:
    case DashboardTileViewMode.NEW_AND_LOST:
      return mode
    default:
      return DEFAULT_DASHBOARD_TILE_VIEW_MODE
  }
}

export const dashboardTileViewModeToViewMode = (mode: DashboardTileViewMode | undefined): ViewMode => {
  switch (getInitialDashboardTileViewMode(mode)) {
    case DashboardTileViewMode.AREA:
      return 'area'
    case DashboardTileViewMode.BAR_GROUPED:
      return 'bar-grouped'
    case DashboardTileViewMode.BAR_STACKED:
      return 'bar-stacked'
    case DashboardTileViewMode.PIE:
      return 'pie'
    case DashboardTileViewMode.SUNBURST:
      return 'sunburst'
    case DashboardTileViewMode.TABLE:
      return 'table'
    // SANKEY and MAP have no ViewMode of their own: a user-flow or map tile is dispatched on its
    // insight type (or result case) *before* the chart switch is reached, so the mapping never
    // selects the chart for one. It is still read: insight-tile-view computes effectiveViewMode for
    // every tile, and content.tsx uses it for sizing and legend placement above that dispatch.
    // Mapping to the default is what makes a tile left on one of these after switching insight type
    // degrade to a line chart rather than falling through the switch into bars. So do the three after them.
    case DashboardTileViewMode.SANKEY:
    case DashboardTileViewMode.MAP:
    case DashboardTileViewMode.HOW_OFTEN:
    case DashboardTileViewMode.WEEKDAY_HOUR:
    case DashboardTileViewMode.NEW_AND_LOST:
    case DashboardTileViewMode.LINE:
    default:
      return 'line'
  }
}

// The views a tile can have as well. The server has no mode to keep a treemap in.
export type DashboardInsightView = Exclude<ViewMode, 'treemap'>

const TILE_VIEW_OF: Record<DashboardInsightView, DashboardTileViewMode> = {
  line: DashboardTileViewMode.LINE,
  area: DashboardTileViewMode.AREA,
  'bar-grouped': DashboardTileViewMode.BAR_GROUPED,
  'bar-stacked': DashboardTileViewMode.BAR_STACKED,
  pie: DashboardTileViewMode.PIE,
  sunburst: DashboardTileViewMode.SUNBURST,
  table: DashboardTileViewMode.TABLE,
  'weekday-hour': DashboardTileViewMode.WEEKDAY_HOUR,
}

// The types whose only view no other type can draw.
export const PINNED_VIEW_MODE: Partial<Record<InsightType, DashboardTileViewMode>> = {
  [InsightType.USER_FLOW]: DashboardTileViewMode.SANKEY,
  [InsightType.MAP]: DashboardTileViewMode.MAP,
  [InsightType.HOW_OFTEN]: DashboardTileViewMode.HOW_OFTEN,
  [InsightType.WEEKDAY_HOUR]: DashboardTileViewMode.WEEKDAY_HOUR,
  [InsightType.NEW_AND_LOST]: DashboardTileViewMode.NEW_AND_LOST,
}

const PINNED_VIEW_MODES: ReadonlySet<DashboardTileViewMode | undefined> = new Set(Object.values(PINNED_VIEW_MODE))

export const isPinnedViewMode = (viewMode: DashboardTileViewMode | undefined) => PINNED_VIEW_MODES.has(viewMode)

// Every type but trends is drawn one way, whatever view the page last had. The server picks the same ones for an agent.
const TILE_VIEW_OF_TYPE: Partial<Record<InsightType, DashboardTileViewMode>> = {
  ...PINNED_VIEW_MODE,
  [InsightType.FUNNEL]: DashboardTileViewMode.BAR_GROUPED,
  [InsightType.RETENTION]: DashboardTileViewMode.TABLE,
  [InsightType.TOP_K]: DashboardTileViewMode.TABLE,
}

export const isDashboardView = (viewMode: ViewMode): viewMode is DashboardInsightView => viewMode in TILE_VIEW_OF

export const tileViewModeFor = (insightType: InsightType, viewMode: DashboardInsightView) =>
  TILE_VIEW_OF_TYPE[insightType] ?? TILE_VIEW_OF[viewMode]

// The view a query is drawn in. A tile switched from trends keeps the view it had there, for when it is switched back, so
// its `viewMode` alone doesn't say that it is a number. A trend left on the view of another type is a line.
export const drawnViewMode = (spec: InsightQuerySpec | undefined, viewMode: DashboardTileViewMode | undefined) => {
  // A funnel over time.
  if (spec?.includePoints) return DashboardTileViewMode.LINE
  const own = TILE_VIEW_OF_TYPE[spec?.insightType ?? InsightType.UNSPECIFIED]
  if (own) return own
  // Nested totals are drawn no other way. A sunburst that can't have them is a line, and so is the answer that a tile
  // shows until its first ones are there.
  if (spec?.nestBreakdowns) return DashboardTileViewMode.SUNBURST
  const isLine = viewMode === DashboardTileViewMode.SUNBURST || isPinnedViewMode(viewMode)
  return isLine ? DEFAULT_DASHBOARD_TILE_VIEW_MODE : viewMode
}

/**
 * How Insights draws a tile's chart. It has no view for a single number, which is a line there. Such a tile can still
 * have the targets or the average of a chart that it once was, so that line has none of them.
 */
export const tileLook = (
  spec: InsightQuerySpec | undefined,
  { viewMode, visualization }: Partial<Pick<DashboardTile, 'viewMode' | 'visualization'>>,
): Look => {
  const drawn = drawnViewMode(spec, viewMode)
  const options = drawn === DashboardTileViewMode.KPI ? formatOnly(visualization) : visualization
  return { ...PLAIN_LOOK, view: dashboardTileViewModeToViewMode(drawn), options }
}

// A tile without a view is a line.
const LINE_VIEWS: ReadonlySet<DashboardTileViewMode> = new Set([
  DashboardTileViewMode.UNSPECIFIED,
  DashboardTileViewMode.LINE,
  DashboardTileViewMode.AREA,
])

/**
 * A tile's query, asking for what its view draws. The server does the same with every tile it saves, so without this
 * a draft would seem to differ from the saved one.
 */
export const specForView = (spec: InsightQuerySpec, viewMode: DashboardTileViewMode): InsightQuerySpec => {
  const nestBreakdowns = viewMode === DashboardTileViewMode.SUNBURST && !nestBlockedReason(spec)
  const includeUsualRange = spec.includeUsualRange && LINE_VIEWS.has(viewMode)
  if (spec.nestBreakdowns === nestBreakdowns && spec.includeUsualRange === includeUsualRange) return spec
  const asked = clone(InsightQuerySpecSchema, spec)
  asked.nestBreakdowns = nestBreakdowns
  asked.includeUsualRange = includeUsualRange
  return asked
}

export const isKpiTile = ({ content, viewMode }: DashboardTile) =>
  content.case === 'insight' && drawnViewMode(content.value.spec, viewMode) === DashboardTileViewMode.KPI

// Of a kind the server doesn't know, which it says instead of sending the chart. An app older than the kind, or than
// that answer, finds no content in the tile, and a tab still open on it can write a draft back so. All of it is stored.
export const isUnreadableTile = ({ content }: DashboardTile) =>
  content.case === 'unreadable' || content.case === undefined

// Whether a tile's chart has notes. A trend's number, pie, sunburst and table have none.
export const tileDrawsNotes = ({ content, viewMode }: DashboardTile) => {
  const spec = content.case === 'insight' ? content.value.spec : undefined
  if (spec?.insightType === InsightType.NEW_AND_LOST) return true
  if (spec?.insightType !== InsightType.TRENDS && !spec?.includePoints) return false
  const drawn = drawnViewMode(spec, viewMode)
  return drawn !== DashboardTileViewMode.KPI && viewDrawsNotes(dashboardTileViewModeToViewMode(drawn))
}
