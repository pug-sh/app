import { type DashboardTile, DashboardTileViewMode } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { dashboardTileViewModeToViewMode, drawnViewMode } from '../tile-settings'

// Which display/format options actually affect a tile depends on its insight type
// and view mode: see the render branches in insight-tile-view.tsx and
// insights/content.tsx. Trends drives every chart/KPI option; funnel and retention
// have fixed renderers that ignore them, but for a funnel over time, which is a line,
// and markdown is not an insight at all. The panel uses these flags so it only surfaces
// options that do something.
export const tileOptionApplicability = (tile: DashboardTile) => {
  const spec = tile.content.case === 'insight' ? tile.content.value.spec : undefined
  const insightType = spec?.insightType
  const isTrends =
    tile.content.case === 'insight' &&
    (insightType === undefined || insightType === InsightType.UNSPECIFIED || insightType === InsightType.TRENDS)
  const isUserFlow = tile.content.case === 'insight' && insightType === InsightType.USER_FLOW
  const isMap = tile.content.case === 'insight' && insightType === InsightType.MAP
  const isTopK = tile.content.case === 'insight' && insightType === InsightType.TOP_K
  const isOverTime = spec?.includePoints === true
  const isWeekdayHour = insightType === InsightType.WEEKDAY_HOUR
  const isHowOften = insightType === InsightType.HOW_OFTEN
  const isNewAndLost = insightType === InsightType.NEW_AND_LOST
  // How many times people did an event is a plain number.
  const addsUp =
    isHowOften &&
    tile.content.case === 'insight' &&
    tile.content.value.spec?.events[0]?.aggregation === AggregationType.SUM

  const isKpi = isTrends && tile.viewMode === DashboardTileViewMode.KPI
  // The view as drawn: a trend left on a user flow's or a map's draws as a line.
  const drawn = isTrends && !isKpi ? dashboardTileViewModeToViewMode(drawnViewMode(spec, tile.viewMode)) : undefined
  const isPie = drawn === 'pie'
  const isTable = drawn === 'table'
  const isSunburst = drawn === 'sunburst'
  const isChart = drawn !== undefined && !isPie && !isTable && !isSunburst
  const isLineOrArea = drawn === 'line' || drawn === 'area'

  return {
    // The view-mode picker changes the chart type for trends, the hours of a week among them; user-flow, map,
    // how-often and new-and-lost tiles pick between that type's own layouts (currently one each).
    showViewMode: isTrends || isWeekdayHour || isUserFlow || isMap || isHowOften || isNewAndLost,
    // KPI big-number tiles: thresholds and the sparkline.
    showKpiOptions: isKpi,
    // Every trends view prints its values in the tile's format, and so do a ranked list, a map and a sum per person.
    showValueFormat: isKpi || isChart || isPie || isSunburst || isTable || isWeekdayHour || isTopK || isMap || addsUp,
    // The KPI's delta, or the dashed previous period on a line or area chart.
    showCompareOption: isKpi || isLineOrArea || isOverTime,
    // The shared series legend renders for every non-KPI trends visualization, but a sunburst, which has its table.
    showLegendOption: isChart || isPie || isTable,
    // Slice labels are drawn only by the pie renderer.
    showPieLabelOption: isPie,
    // Averages, running totals, shares and goals. A pie, a sunburst and a KPI print figures for the whole range.
    showAnalysis: isChart || isTable || isOverTime,
  }
}
