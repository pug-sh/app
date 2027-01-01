import { type DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { Granularity, type InsightQuerySpec, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { tileAnalysis, VIEW_ANALYSIS } from '../insights/analysis'
import { parseFormula, rowsRead } from '../insights/formula'
import { SERIES_COLLAPSE } from '../insights/helpers'
import { dashboardTileViewModeToViewMode, drawnViewMode } from './tile-settings'

const { KPI, PIE, SUNBURST } = DashboardTileViewMode

type Keeps = (spec: InsightQuerySpec, tile: DashboardTile) => boolean

const always: Keeps = () => true
const never: Keeps = () => false

// Whether a number or a pie is an average of the bars, as people per week are. A formula is one as soon as it reads a
// row that has no number for the whole range (formulaTotal). Hidden rows show while no formula can be drawn.
const averagesBars = (spec: InsightQuerySpec, view: DashboardTileViewMode) => {
  const collapses = spec.events.map(({ aggregation }) => SERIES_COLLAPSE[aggregation])
  const formulas = spec.formulas.flatMap(({ expression }) => {
    const parsed = parseFormula(expression, collapses.length)
    return 'node' in parsed ? [rowsRead(parsed.node)] : []
  })
  const isAverage = (rows: number[]) => rows.some(row => collapses[row] !== 'sum' && collapses[row] !== 'given')
  // A number is its first formula alone.
  if (view === KPI && formulas.length > 0) return isAverage(formulas[0])
  const shown = collapses.filter((_, row) => formulas.length === 0 || !spec.events[row].hidden)
  return formulas.some(isAverage) || shown.some(collapse => collapse === 'avg' || collapse === 'avg-count')
}

// A goal is a number per bar, and a 4-week average is one of four bars.
const hasBarOption: Keeps = (spec, { visualization, viewMode }) => {
  const { goals, rolling, runningTotal } = tileAnalysis(visualization, spec)
  const takes = VIEW_ANALYSIS[dashboardTileViewModeToViewMode(drawnViewMode(spec, viewMode))]
  return (takes.goals === true && goals.length > 0) || (rolling !== undefined && !runningTotal)
}

const trendKeeps: Keeps = (spec, tile) => {
  const view = drawnViewMode(spec, tile.viewMode)
  if (view === KPI || view === PIE) return averagesBars(spec, view)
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

/**
 * Whether a tile keeps the weeks or months of its dashboard on a range that is too short for them, as its number would
 * mean something else by day.
 */
export const keepsGranularity = (tile: DashboardTile) => {
  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  if (!spec) return true
  // None for a type that is newer than this app.
  const keeps: Keeps | undefined = KEEPS[spec.insightType]
  return keeps ? keeps(spec, tile) : true
}

/** What a tile is drawn by. `byDay` is for a range that is too short for `granularity`. */
export const tileGranularity = (
  tile: DashboardTile,
  { granularity, byDay }: { granularity: Granularity | undefined; byDay: boolean },
) => (byDay && !keepsGranularity(tile) ? Granularity.DAY : granularity)
