import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  DashboardTileSchema,
  DashboardTileViewMode,
  InsightTileContentSchema,
  VisualizationOptions_LegendPosition,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { INSIGHT_TYPE_VALUES } from '../insights/constants'
import { tileOptionApplicability } from './panels/option-applicability'
import {
  dashboardTileViewModes,
  dashboardTileViewModeToViewMode,
  drawnViewMode,
  getInitialDashboardTileViewMode,
  resolveDashboardLegendPosition,
  specForView,
  tileDrawsNotes,
  tileViewModeFor,
} from './tile-settings'

describe('dashboard legend position', () => {
  it('falls back to top and preserves every explicit position', () => {
    expect(resolveDashboardLegendPosition(undefined)).toBe(VisualizationOptions_LegendPosition.TOP)
    expect(resolveDashboardLegendPosition(VisualizationOptions_LegendPosition.UNSPECIFIED)).toBe(
      VisualizationOptions_LegendPosition.TOP,
    )
    expect(resolveDashboardLegendPosition(VisualizationOptions_LegendPosition.TOP)).toBe(
      VisualizationOptions_LegendPosition.TOP,
    )
    expect(resolveDashboardLegendPosition(VisualizationOptions_LegendPosition.BOTTOM)).toBe(
      VisualizationOptions_LegendPosition.BOTTOM,
    )
    expect(resolveDashboardLegendPosition(VisualizationOptions_LegendPosition.RIGHT)).toBe(
      VisualizationOptions_LegendPosition.RIGHT,
    )
  })
})

// The display picker stops a *new* tile reaching this combination, but viewMode and insightType
// are independent fields on one persisted message, so a tile saved before the picker was split,
// or written straight to the API, still arrives here.
describe('dashboard sankey view mode', () => {
  it('is preserved on read but never selects a chart of its own', () => {
    // On the value, not the whole entry: a deep match against { label, value } also pins the label,
    // so re-adding Sankey under a different one would leave this green while the tile is selectable
    // again. Widened first because the list is `as const`: TS narrows its value union to the seven
    // members it holds, which makes a direct comparison against SANKEY a provably-false TS2367. That
    // compile error is the real guarantee; this assertion is what survives the list losing `as
    // const`, which would take the compile-time proof with it.
    const options: readonly { value: DashboardTileViewMode }[] = dashboardTileViewModes()
    expect(options.some(option => option.value === DashboardTileViewMode.SANKEY)).toBe(false)
    expect(getInitialDashboardTileViewMode(DashboardTileViewMode.SANKEY)).toBe(DashboardTileViewMode.SANKEY)
    // Degrades to a line chart rather than falling through the chart switch into grouped bars,
    // which is what a trends tile left on SANKEY used to draw under a chip reading "Sankey".
    expect(dashboardTileViewModeToViewMode(DashboardTileViewMode.SANKEY)).toBe('line')
  })
})

// Same contract as Sankey above, for the same reason: Map is the only view a map insight takes,
// and no other insight type can draw it.
describe('dashboard map view mode', () => {
  it('is preserved on read but never selects a chart of its own', () => {
    const options: readonly { value: DashboardTileViewMode }[] = dashboardTileViewModes()
    expect(options.some(option => option.value === DashboardTileViewMode.MAP)).toBe(false)
    expect(getInitialDashboardTileViewMode(DashboardTileViewMode.MAP)).toBe(DashboardTileViewMode.MAP)
    expect(dashboardTileViewModeToViewMode(DashboardTileViewMode.MAP)).toBe('line')
  })

  it('offers a view-mode picker and a number format, but no chart display options', () => {
    const tile = create(DashboardTileSchema, {
      viewMode: DashboardTileViewMode.MAP,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, { insightType: InsightType.MAP }),
        }),
      },
    })

    expect(tileOptionApplicability(tile)).toEqual({
      showViewMode: true,
      showKpiOptions: false,
      showValueFormat: true,
      showCompareOption: false,
      showLegendOption: false,
      showPieLabelOption: false,
      showAnalysis: false,
    })
  })
})

describe('the views that belong to one type', () => {
  const { TRENDS, HOW_OFTEN, WEEKDAY_HOUR, NEW_AND_LOST } = InsightType
  const { TOTAL, SUM } = AggregationType
  const View = DashboardTileViewMode

  it.each([
    [HOW_OFTEN, View.HOW_OFTEN],
    [WEEKDAY_HOUR, View.WEEKDAY_HOUR],
    [NEW_AND_LOST, View.NEW_AND_LOST],
  ])('are of no use to a trend, and one left on them is a line', (insightType, view) => {
    expect(getInitialDashboardTileViewMode(view)).toBe(view)
    expect(dashboardTileViewModeToViewMode(view)).toBe('line')
    const drawn = (type: InsightType, stored: DashboardTileViewMode) =>
      drawnViewMode(create(InsightQuerySpecSchema, { insightType: type }), stored)
    expect([View.LINE, View.KPI, view].map(stored => drawn(insightType, stored))).toEqual([view, view, view])
    expect(drawn(TRENDS, view)).toBe(View.LINE)
  })

  it.each([
    ['the hours of a week', WEEKDAY_HOUR, TOTAL, true],
    ['how often people did an event', HOW_OFTEN, TOTAL, false],
    ['what a property adds up to for each of them', HOW_OFTEN, SUM, true],
    ['who is new and who is lost', NEW_AND_LOST, TOTAL, false],
  ])('offer a number format to %s where it has one, and nothing else', (_, insightType, aggregation, hasFormat) => {
    const spec = create(InsightQuerySpecSchema, { insightType, events: [{ aggregation }] })
    const tile = create(DashboardTileSchema, {
      viewMode: drawnViewMode(spec, View.LINE),
      content: { case: 'insight', value: { spec } },
    })
    expect(tileOptionApplicability(tile)).toEqual({
      showViewMode: true,
      showKpiOptions: false,
      showValueFormat: hasFormat,
      showCompareOption: false,
      showLegendOption: false,
      showPieLabelOption: false,
      showAnalysis: false,
    })
  })
})

describe('dashboard pie view mode', () => {
  it('is selectable, preserved, and mapped to the pie renderer', () => {
    expect(dashboardTileViewModes()).toContainEqual({ label: 'Pie', value: DashboardTileViewMode.PIE })
    expect(getInitialDashboardTileViewMode(DashboardTileViewMode.PIE)).toBe(DashboardTileViewMode.PIE)
    expect(dashboardTileViewModeToViewMode(DashboardTileViewMode.PIE)).toBe('pie')
  })

  it('offers legend and number format controls, and no compare', () => {
    const tile = create(DashboardTileSchema, {
      viewMode: DashboardTileViewMode.PIE,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, {
          spec: create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS }),
        }),
      },
    })

    expect(tileOptionApplicability(tile)).toEqual({
      showViewMode: true,
      showKpiOptions: false,
      showValueFormat: true,
      showCompareOption: false,
      showLegendOption: true,
      showPieLabelOption: true,
      showAnalysis: false,
    })
  })
})

describe('format and compare options on a trends tile', () => {
  const View = DashboardTileViewMode
  it.each([
    ['line', View.LINE, true, true],
    ['area', View.AREA, true, true],
    ['grouped bar', View.BAR_GROUPED, true, false],
    ['stacked bar', View.BAR_STACKED, true, false],
    ['table', View.TABLE, true, false],
    ['KPI', View.KPI, true, true],
    ['pie', View.PIE, true, false],
    // Each draws a trend as a line.
    ['Sankey', View.SANKEY, true, true],
    ['map', View.MAP, true, true],
    ['how often', View.HOW_OFTEN, true, true],
    ['weekday and hour', View.WEEKDAY_HOUR, true, true],
    ['new and lost', View.NEW_AND_LOST, true, true],
  ])('on a %s view', (_, viewMode, format, compare) => {
    const tile = create(DashboardTileSchema, {
      viewMode,
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, { spec: { insightType: InsightType.TRENDS } }),
      },
    })
    const { showValueFormat, showCompareOption } = tileOptionApplicability(tile)
    expect({ showValueFormat, showCompareOption }).toEqual({ showValueFormat: format, showCompareOption: compare })
  })
})

describe('tileDrawsNotes', () => {
  const tile = (insightType: InsightType, viewMode: DashboardTileViewMode) =>
    create(DashboardTileSchema, {
      viewMode,
      content: { case: 'insight', value: create(InsightTileContentSchema, { spec: { insightType } }) },
    })
  const { TRENDS, FUNNEL, MAP, NEW_AND_LOST } = InsightType
  const View = DashboardTileViewMode

  // A view that belongs to another kind of insight draws a trend as a line.
  it.each([
    ['a line', TRENDS, View.LINE, true],
    ['an area', TRENDS, View.AREA, true],
    ['grouped bars', TRENDS, View.BAR_GROUPED, true],
    ['stacked bars', TRENDS, View.BAR_STACKED, true],
    ['a trend without a view', TRENDS, View.UNSPECIFIED, true],
    ['a trend left on the view of a user flow', TRENDS, View.SANKEY, true],
    ['who is new and who is lost', NEW_AND_LOST, View.NEW_AND_LOST, true],
    ['the same, saved as a number', NEW_AND_LOST, View.KPI, true],
    ['a number', TRENDS, View.KPI, false],
    ['a pie', TRENDS, View.PIE, false],
    ['a table', TRENDS, View.TABLE, false],
    ['a funnel', FUNNEL, View.LINE, false],
    ['a map', MAP, View.MAP, false],
  ])('knows whether %s has any', (_name, insightType, viewMode, has) => {
    expect(tileDrawsNotes(tile(insightType, viewMode))).toBe(has)
  })

  it('knows that text has none', () => {
    expect(tileDrawsNotes(create(DashboardTileSchema, { content: { case: 'markdown', value: { body: 'Hi' } } }))).toBe(
      false,
    )
  })
})

describe('the view a tile is drawn in', () => {
  // A new type fails this until it has a view of its own, or draws a number.
  it('is a number for a trend alone, of events or of sessions', () => {
    const { KPI } = DashboardTileViewMode
    const { TRENDS, SESSION_STATS } = InsightType
    const drawn = (insightType: InsightType) => drawnViewMode(create(InsightQuerySpecSchema, { insightType }), KPI)
    expect(INSIGHT_TYPE_VALUES.filter(type => drawn(type) === KPI)).toEqual([TRENDS, SESSION_STATS])
    expect(drawnViewMode(undefined, KPI)).toBe(KPI)
  })
})

describe('a tile of a funnel over time', () => {
  const { BAR_GROUPED, KPI, LINE } = DashboardTileViewMode
  const steps = ['signup', 'purchase'].map(kind => ({ event: { kind } }))
  const spec = create(InsightQuerySpecSchema, { insightType: InsightType.FUNNEL, events: steps, includePoints: true })

  it('is a line, whatever view was stored', () => {
    expect([BAR_GROUPED, KPI, LINE].map(view => drawnViewMode(spec, view))).toEqual([LINE, LINE, LINE])
  })

  it('has notes, and of a line’s options those that go with a rate', () => {
    const tile = create(DashboardTileSchema, {
      viewMode: BAR_GROUPED,
      content: { case: 'insight', value: { spec } },
    })
    expect(tileDrawsNotes(tile)).toBe(true)
    expect(tileOptionApplicability(tile)).toEqual({
      showViewMode: false,
      showKpiOptions: false,
      showValueFormat: false,
      showCompareOption: true,
      showLegendOption: false,
      showPieLabelOption: false,
      showAnalysis: true,
    })
  })
})

// The server takes it off every other tile it saves, and the board would call the tile changed otherwise.
it('asks for its usual range only while the tile draws a line', () => {
  const { UNSPECIFIED, LINE, AREA } = DashboardTileViewMode
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'purchase' } }],
    includeUsualRange: true,
  })
  const views = Object.values(DashboardTileViewMode).filter(view => typeof view === 'number')
  expect(views.filter(view => specForView(spec, view).includeUsualRange)).toEqual([UNSPECIFIED, LINE, AREA])
  expect(specForView(spec, AREA)).toBe(spec)
})

describe('a tile of nested totals', () => {
  const { SUNBURST, LINE, PIE, KPI } = DashboardTileViewMode
  const split = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'purchase' } }],
    breakdowns: [{ property: 'country' }, { property: 'city' }],
  })
  const flagged = { ...split, nestBreakdowns: true }

  // The server does it with every tile it saves, and the board would call the tile changed otherwise.
  it('asks for them exactly while it is a sunburst that can have them', () => {
    expect(specForView(split, SUNBURST).nestBreakdowns).toBe(true)
    expect(specForView(flagged, PIE).nestBreakdowns).toBe(false)
    expect(specForView({ ...flagged, breakdowns: split.breakdowns.slice(1) }, SUNBURST).nestBreakdowns).toBe(false)
    expect(specForView(flagged, SUNBURST)).toBe(flagged)
    expect(specForView(split, PIE)).toBe(split)
  })

  it('is a sunburst by its query, whatever view was stored, and a line without them', () => {
    expect([SUNBURST, LINE, KPI].map(view => drawnViewMode(flagged, view))).toEqual([SUNBURST, SUNBURST, SUNBURST])
    expect(drawnViewMode(split, SUNBURST)).toBe(LINE)
  })

  it('has a number format, and no option of a line or a pie', () => {
    const tile = create(DashboardTileSchema, {
      viewMode: SUNBURST,
      content: { case: 'insight', value: { spec: flagged } },
    })
    expect(tileOptionApplicability(tile)).toEqual({
      showViewMode: true,
      showKpiOptions: false,
      showValueFormat: true,
      showCompareOption: false,
      showLegendOption: false,
      showPieLabelOption: false,
      showAnalysis: false,
    })
    expect(tileDrawsNotes(tile)).toBe(false)
  })
})

describe('the view a chart from Insights takes as a tile', () => {
  it('is the one on screen for trends, and the only one the type has otherwise', () => {
    const views = ['line', 'area', 'bar-grouped', 'bar-stacked', 'pie', 'sunburst', 'table'] as const
    expect(views.map(view => dashboardTileViewModeToViewMode(tileViewModeFor(InsightType.TRENDS, view)))).toEqual(views)
    expect(tileViewModeFor(InsightType.FUNNEL, 'line')).toBe(DashboardTileViewMode.BAR_GROUPED)
    expect(tileViewModeFor(InsightType.RETENTION, 'line')).toBe(DashboardTileViewMode.TABLE)
    expect(tileViewModeFor(InsightType.TOP_K, 'pie')).toBe(DashboardTileViewMode.TABLE)
    expect(tileViewModeFor(InsightType.USER_FLOW, 'line')).toBe(DashboardTileViewMode.SANKEY)
    expect(tileViewModeFor(InsightType.MAP, 'line')).toBe(DashboardTileViewMode.MAP)
    expect(tileViewModeFor(InsightType.HOW_OFTEN, 'line')).toBe(DashboardTileViewMode.HOW_OFTEN)
    expect(tileViewModeFor(InsightType.WEEKDAY_HOUR, 'weekday-hour')).toBe(DashboardTileViewMode.WEEKDAY_HOUR)
    expect(tileViewModeFor(InsightType.NEW_AND_LOST, 'line')).toBe(DashboardTileViewMode.NEW_AND_LOST)
  })
})
