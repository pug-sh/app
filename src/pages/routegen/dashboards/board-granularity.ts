import { type DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { tileAnalysis, VIEW_ANALYSIS } from '../insights/analysis'
import { EMPTY_ARRAY } from '../insights/constants'
import { type FormulaNode, parseFormula, rowsRead } from '../insights/formula'
import { useDrawnFormulas } from '../insights/formula-series'
import { SERIES_COLLAPSE } from '../insights/helpers'
import { dashboardTileViewModeToViewMode, drawnViewMode } from './tile-settings'

const { KPI, PIE, SUNBURST } = DashboardTileViewMode

type Formulas = readonly { node: FormulaNode }[]
type Keeps = (spec: InsightQuerySpec, tile: DashboardTile, formulas: Formulas) => boolean

const always: Keeps = () => true
const never: Keeps = () => false

// Whether a number or a pie is an average of the bars, as people per week are. A formula is one as soon as it reads a
// row that has no number for the whole range (formulaTotal). Hidden rows show while no formula can be drawn.
const averagesBars = (spec: InsightQuerySpec, view: DashboardTileViewMode, formulas: Formulas) => {
  const collapses = spec.events.map(({ aggregation }) => SERIES_COLLAPSE[aggregation])
  const isAverage = ({ node }: Formulas[number]) =>
    rowsRead(node).some(row => collapses[row] !== 'sum' && collapses[row] !== 'given')
  // A number is its first formula alone.
  if (view === KPI && formulas.length > 0) return isAverage(formulas[0])
  const shown = collapses.filter((_, row) => formulas.length === 0 || !spec.events[row].hidden)
  return formulas.some(isAverage) || shown.some(collapse => collapse === 'avg' || collapse === 'avg-count')
}

// A goal is a number per bar, and a 4-week average is one of four bars.
const hasBarOption = (spec: InsightQuerySpec, { visualization, viewMode }: DashboardTile) => {
  const { goals, rolling, runningTotal } = tileAnalysis(visualization, spec)
  const takes = VIEW_ANALYSIS[dashboardTileViewModeToViewMode(drawnViewMode(spec, viewMode))]
  return (takes.goals === true && goals.length > 0) || (rolling !== undefined && !runningTotal)
}

const trendKeeps: Keeps = (spec, tile, formulas) => {
  const view = drawnViewMode(spec, tile.viewMode)
  if (view === KPI || view === PIE) return averagesBars(spec, view, formulas)
  // Sums for the whole range, and it takes no option.
  if (view === SUNBURST) return false
  return hasBarOption(spec, tile)
}

const KEEPS = {
  [InsightType.UNSPECIFIED]: always,
  [InsightType.TRENDS]: trendKeeps,
  [InsightType.SEGMENTATION]: never,
  // Only one over time has bars.
  [InsightType.FUNNEL]: (spec, tile) => spec.includePoints && hasBarOption(spec, tile),
  // Who came back a week later isn't who came back a day later. 24-hour days need a dashboard by day, which the tile
  // would ask for.
  [InsightType.RETENTION]: spec => !spec.retentionRollingDays || spec.retentionDayRanges.length > 0,
  [InsightType.USER_FLOW]: never,
  [InsightType.TOP_K]: never,
  [InsightType.MAP]: never,
  [InsightType.HOW_OFTEN]: never,
  [InsightType.WEEKDAY_HOUR]: never,
  // New this week isn't new today.
  [InsightType.NEW_AND_LOST]: always,
  // No tile can be of these.
  [InsightType.SESSION_STATS]: always,
  [InsightType.USUAL_RANGE]: always,
} as const satisfies Record<InsightType, Keeps>

const specOf = ({ content }: DashboardTile) => (content.case === 'insight' ? content.value.spec : undefined)

const readableFormulas = ({ formulas, events }: InsightQuerySpec) =>
  formulas.flatMap(({ expression }) => {
    const parsed = parseFormula(expression, events.length)
    return 'node' in parsed ? [parsed] : []
  })

/**
 * Whether a tile keeps the weeks or months of its dashboard on a range that is too short for them, as its number would
 * mean something else by day.
 */
export const keepsGranularity = (tile: DashboardTile, formulas?: Formulas) => {
  const spec = specOf(tile)
  if (!spec) return true
  // None for a type that is newer than this app.
  const keeps: Keeps | undefined = KEEPS[spec.insightType]
  return keeps ? keeps(spec, tile, formulas ?? readableFormulas(spec)) : true
}

type Board = { granularity: Granularity | undefined; byDay: boolean }

/** What a tile is drawn by. `byDay` is for a range that is too short for `granularity`. */
export const tileGranularity = (tile: DashboardTile, { granularity, byDay }: Board, formulas?: Formulas) =>
  byDay && !keepsGranularity(tile, formulas) ? Granularity.DAY : granularity

/**
 * The same for a tile that somebody may be editing. While a formula can't be read, its last version that could counts,
 * as it does for the tile's number.
 */
export const useTileGranularity = (tile: DashboardTile, board: Board) => {
  const spec = specOf(tile)
  return tileGranularity(tile, board, useDrawnFormulas(spec?.formulas ?? EMPTY_ARRAY, spec?.events.length ?? 0))
}
