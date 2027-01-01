import { clearField, clone, create } from '@bufbuild/protobuf'
import { type Timestamp, timestampFromDate } from '@bufbuild/protobuf/wkt'
import { useMemo, useRef } from 'react'
import {
  AggregationType,
  FormulaSchema,
  type Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  type SessionMetric,
  type TrendSeries,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { TimeRange } from '@/components/date-range-picker'
import { fadedSeriesColor, getIndexedColor, OTHERS_SERIES_COLOR, type SeriesColor } from '@/lib/event-colors'
import type { ChartPart } from '@/lib/insights-link'
import type { NameOf } from '@/lib/saved-events'
import { type Analysis, rowTransform } from './analysis'
import type { ChartComparison } from './charts/common'
import type { ChartPoint } from './charts/types'
import { EMPTY_ARRAY } from './constants'
import { evaluateFormula, type FormulaNode, parseFormula, rowsRead } from './formula'
import type { WrittenFormula } from './formula-state'
import {
  aggregationReadsAsZero,
  alignComparisonValues,
  breakdownLabel,
  buildChartData,
  collapseValues,
  disambiguateLabels,
  hasBreakdown,
  isOthersBreakdown,
  lacksTotal,
  needsTotal,
  rangeTotal,
  SERIES_COLLAPSE,
  type SeriesAggregationResolver,
  seriesEventIndex,
  seriesTotal,
  sessionMetricReadsAsZero,
  specAggregationResolver,
  trendSeriesColor,
  trendSeriesNames,
} from './helpers'
import { sessionMeasureName } from './sessions'

// `index` is the formula's place among those written, which its colour follows. `expression` is the one it draws.
export type DrawnFormula = { index: number; label: string; node: FormulaNode } & WrittenFormula

// How to draw a trends answer: the asking spec's rows, in order, with the on-screen spec's hidden flags and formulas.
export type TrendsDraw = {
  kinds: readonly string[]
  rows: readonly { aggregation: AggregationType; hidden: boolean; combineKinds?: boolean; unseen?: boolean }[]
  formulas: readonly DrawnFormula[]
  aggregationFor: SeriesAggregationResolver
  // Names a saved event.
  nameOf?: NameOf
  // What a chart of sessions measures. It has no rows.
  session?: SessionMetric
}

// Each row's values per bucket, and what it comes to over the whole range.
type RowGroup = { breakdown: Record<string, string>; rows: number[][]; totals: number[] }

type RowSeries = { values: number[]; series: TrendSeries[] }

const breakdownKey = (breakdown: Record<string, string>) => {
  const keys = Object.keys(breakdown).sort()
  return JSON.stringify(keys.map(key => [key, breakdown[key]]))
}

// A row with no series for a value reads as it would in an empty bucket. Several that only the server can total have
// no value together.
const settleRow = ({ values, series }: RowSeries, aggregation: AggregationType) => {
  if (needsTotal(aggregation) && series.length > 1) {
    return { values: values.map(() => Number.NaN), total: Number.NaN }
  }
  const empty = aggregationReadsAsZero(aggregation) ? 0 : Number.NaN
  const settled = values.map(value => (Number.isNaN(value) ? empty : value))
  if (needsTotal(aggregation)) {
    return { values: settled, total: series.length > 0 ? seriesTotal(series[0], aggregation) : empty }
  }
  const present = settled.filter(value => !Number.isNaN(value))
  return {
    values: settled,
    total: present.length > 0 ? collapseValues(present, SERIES_COLLAPSE[aggregation]) : empty,
  }
}

// Each row for one breakdown value, or with `merged` for all of them at once. A row's series of one value are added up:
// an all-events row can have one per kind.
const groupRows = (series: readonly TrendSeries[], grid: ChartPoint[], draw: TrendsDraw, merged: boolean) => {
  const groups = new Map<string, { breakdown: Record<string, string>; rows: RowSeries[] }>()
  const group = (key: string, breakdown: Record<string, string>) => {
    let found = groups.get(key)
    if (!found) {
      found = { breakdown, rows: draw.rows.map(() => ({ values: grid.map(() => Number.NaN), series: [] })) }
      groups.set(key, found)
    }
    return found
  }
  series.forEach((entry, si) => {
    const row = seriesEventIndex(entry, draw.kinds)
    if (row < 0 || row >= draw.rows.length) return
    const found = merged ? group('', {}) : group(breakdownKey(entry.breakdown), entry.breakdown)
    const { values, series: own } = found.rows[row]
    own.push(entry)
    grid.forEach((point, t) => {
      const value = point.values[si]
      if (!Number.isNaN(value)) values[t] = Number.isNaN(values[t]) ? value : values[t] + value
    })
  })
  if (merged) group('', {})
  return [...groups.values()].map(({ breakdown, rows }): RowGroup => {
    const settled = rows.map((row, r) => settleRow(row, draw.rows[r].aggregation))
    return { breakdown, rows: settled.map(({ values }) => values), totals: settled.map(({ total }) => total) }
  })
}

const formulaAt = (node: FormulaNode, { rows }: RowGroup, t: number) =>
  evaluateFormula(
    node,
    rows.map(values => values[t]),
  )

// The formula of its rows' totals when every row it reads adds up or has its total from the server. Any other row's
// total is a bucket's (unique users average over the window), which beside a sum would make a ratio many times any of
// its buckets, so the formula's buckets are averaged instead.
const formulaTotal = (node: FormulaNode, group: RowGroup, draw: TrendsDraw) => {
  const hasWholeTotal = (row: number) => {
    const collapse = SERIES_COLLAPSE[draw.rows[row]?.aggregation]
    return collapse === 'sum' || collapse === 'given'
  }
  if (rowsRead(node).every(hasWholeTotal)) return evaluateFormula(node, group.totals)
  const buckets = (group.rows[0] ?? []).map((_, t) => formulaAt(node, group, t)).filter(value => !Number.isNaN(value))
  return buckets.length > 0 ? collapseValues(buckets, 'avg') : Number.NaN
}

// A formula's lines add up as counts do, unless it reads a row whose own don't, such as a median: then it goes by that.
const formulaAggregation = (node: FormulaNode, { rows }: TrendsDraw) =>
  rowsRead(node)
    .map(row => rows[row]?.aggregation)
    .find(needsTotal) ?? AggregationType.TOTAL

const valueGrid = (
  series: readonly TrendSeries[],
  draw: TrendsDraw,
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
) => {
  const readsAsZero = series.map(entry => aggregationReadsAsZero(draw.aggregationFor(entry)))
  return buildChartData(series, granularity, timeZone, range, index => (readsAsZero[index] ? 0 : Number.NaN))
}

// What a series counts: its row of the query, and its kind where that row takes any event.
const partOf = (entry: TrendSeries, kinds: readonly string[]): ChartPart => {
  const row = seriesEventIndex(entry, kinds)
  const part = { events: row < 0 ? [] : [row], values: entry.breakdown }
  return kinds[row] === '' ? { ...part, kind: entry.eventKind } : part
}

// A chart of sessions is named by what it measures: its event only says which sessions.
const seriesNames = (series: readonly TrendSeries[], { kinds, nameOf, session }: TrendsDraw) => {
  const measure = session === undefined ? undefined : sessionMeasureName(session)
  if (measure) return series.map(entry => breakdownLabel(entry.breakdown, measure))
  return trendSeriesNames(series, kinds, nameOf)
}

/**
 * Leaves out the lines of the events that haven't come in, which would be zeros: the words below the chart say so.
 * A formula still reads them. Apart from `hidden`, which a note keeps, and the event would stay hidden there.
 */
export const withoutUnseen = (draw: TrendsDraw, unseen: readonly string[]): TrendsDraw => {
  if (!draw.kinds.some(kind => unseen.includes(kind))) return draw
  return { ...draw, rows: draw.rows.map((row, index) => ({ ...row, unseen: unseen.includes(draw.kinds[index]) })) }
}

/** How many lines it would leave out. */
export const countUnseen = (series: readonly TrendSeries[], { kinds, rows }: TrendsDraw, unseen: readonly string[]) =>
  series.filter(entry => {
    const index = seriesEventIndex(entry, kinds)
    return unseen.includes(kinds[index]) && !rows[index]?.hidden
  }).length

// The rows that aren't hidden, then each formula once per breakdown value. A row draws as it always has, with an
// empty bucket at 0; a formula has no value where a row it reads has none. A rolling average or a running total is
// taken of the rows and the formulas run on those, so a 7-day conversion is 7 days of signups over 7 days of visits.
// An average of sessions has none in a bucket that nobody came in, and draws a gap there, over all the answer covers.
export const drawTrends = (
  series: readonly TrendSeries[],
  draw: TrendsDraw,
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
  analysis?: Pick<Analysis, 'rolling' | 'runningTotal'>,
  covered = range,
) => {
  const hasGaps = draw.session !== undefined && !sessionMetricReadsAsZero(draw.session)
  const drawn = hasGaps ? covered : range
  const grid = valueGrid(series, draw, granularity, timeZone, drawn)
  const rowNames = seriesNames(series, draw)
  const shown = series.flatMap((entry, index) => {
    const row = draw.rows[seriesEventIndex(entry, draw.kinds)]
    return row?.hidden || row?.unseen ? [] : [index]
  })
  const groupsOver = (buckets: ChartPoint[]) =>
    draw.formulas.length > 0 ? groupRows(series, buckets, draw, false) : []
  const groups = groupsOver(grid)
  const split = groups.some(group => hasBreakdown(group.breakdown))
  const formulas = draw.formulas.flatMap(formula => groups.map(group => ({ formula, group })))

  const layOut = (
    buckets: ChartPoint[],
    rowGroups: RowGroup[],
    change: (values: number[]) => number[],
  ): ChartPoint[] => {
    const lines = shown.map(si => change(buckets.map(point => point.values[si])))
    const read = rowGroups.map(group => ({ ...group, rows: group.rows.map(change) }))
    return buckets.map((point, t) => ({
      date: point.date,
      values: [
        ...lines.map(values => values[t]),
        ...draw.formulas.flatMap(({ node }) => read.map(group => formulaAt(node, group, t))),
      ],
    }))
  }
  const tablePoints = layOut(grid, groups, values => values)
  const missingRow = (value: number, index: number) => !hasGaps && index < shown.length && Number.isNaN(value)
  // The chart's own rows draw gaps at zero. The data table and CSV distinguish an unavailable measure from a zero.
  const points = tablePoints.map(point =>
    point.values.some(missingRow)
      ? { ...point, values: point.values.map((value, index) => (missingRow(value, index) ? 0 : value)) }
      : point,
  )

  // An average counts every empty bucket the answer covers, and the chart can start after some of them.
  const whole = covered === drawn ? grid : valueGrid(series, draw, granularity, timeZone, covered)
  const dates = whole.map(point => point.date)
  const transform = rowTransform(analysis, dates, granularity, timeZone, covered, grid.length)
  let chartData = points
  if (transform) {
    const times = new Set(grid.map(point => point.date.getTime()))
    chartData = layOut(whole, groupsOver(whole), transform).filter(point => times.has(point.date.getTime()))
  }

  return {
    // Each bucket's own values, which the legend and the pie add up, and what the chart draws of them.
    points,
    chartData,
    tableData: transform ? chartData : tablePoints,
    // The same own values, with a bucket that has none left without one, which a trend line goes through.
    tablePoints,
    names: [
      ...shown.map(si => rowNames[si]),
      ...formulas.map(({ formula, group }) =>
        split ? `${formula.label} · ${breakdownLabel(group.breakdown, '')}` : formula.label,
      ),
    ],
    // What each line counts. A formula's is every row it reads.
    parts: [
      ...shown.map(si => partOf(series[si], draw.kinds)),
      ...formulas.map(({ formula, group }): ChartPart => ({ events: rowsRead(formula.node), values: group.breakdown })),
    ],
    // A split formula's colours follow every series' own, which a split row takes by its place in `series`.
    colors: [
      ...shown.map(si => trendSeriesColor(series[si], si, draw.kinds)),
      ...formulas.map(({ formula, group }, j) => {
        if (isOthersBreakdown(group.breakdown)) return OTHERS_SERIES_COLOR
        return getIndexedColor(split ? series.length + j : formula.index)
      }),
    ],
    aggregations: [
      ...shown.map(si => draw.aggregationFor(series[si])),
      ...formulas.map(({ formula }) => formulaAggregation(formula.node, draw)),
    ],
    // The number for the whole range, where it isn't the buckets' own collapsed: a formula's, and a row's that the
    // server sent with it.
    totals: [
      ...shown.map(si => rangeTotal(series[si])),
      ...formulas.map(({ formula, group }) => formulaTotal(formula.node, group, draw)),
    ],
    // Whether a server too old for a row's measure answered, whose values are counts of its events.
    lacksTotals: series.some(entry => lacksTotal(entry, draw.aggregationFor(entry))),
    // Whether any row, hidden ones included, has a value: a formula can be 0 or have none where its rows do. For an
    // average of sessions 0 is one too, as when nobody bounced.
    recorded: grid.some(point => point.values.some(value => !Number.isNaN(value) && (hasGaps || value !== 0))),
  }
}

export type FormulaFigure = { total: number; points: { time: Timestamp; value: number }[] }

type PriorTrends = {
  series: readonly TrendSeries[]
  label: string
  granularity: Granularity
  fillRange?: TimeRange
  coveredRange?: TimeRange
}

// Use the same transforms and formula for both periods. A dashed series needs a single counterpart on the live chart.
export const drawTrendComparison = (
  prior: PriorTrends,
  current: {
    granularity: Granularity
    timeZone: string
    draw: TrendsDraw
    bucketCount: number
    colors: readonly SeriesColor[]
    analysis: Pick<Analysis, 'rolling' | 'runningTotal'>
  },
): ChartComparison | undefined => {
  const { granularity, timeZone, draw, bucketCount, colors, analysis } = current
  if (prior.granularity !== granularity || bucketCount === 0 || colors.length !== 1) return
  const { series, fillRange, coveredRange } = prior
  const drawing = drawTrends(series, draw, granularity, timeZone, fillRange, analysis, coveredRange)
  if (drawing.names.length !== 1 || drawing.lacksTotals) return
  const values = alignComparisonValues(
    drawing.chartData.slice(0, bucketCount).map(point => point.values[0]),
    bucketCount,
  )
  if (values.every(Number.isNaN)) return
  return { label: prior.label, values, color: fadedSeriesColor(colors[0]) }
}

// A KPI's formula over every breakdown value at once: each row's values added up, then the formula, over the window
// and for each bucket where it has a value.
export const formulaFigure = (
  series: readonly TrendSeries[],
  draw: TrendsDraw,
  formula: DrawnFormula,
  granularity: Granularity,
  timeZone: string,
  range?: TimeRange,
): FormulaFigure => {
  const grid = valueGrid(series, draw, granularity, timeZone, range)
  const [group] = groupRows(series, grid, draw, true)
  return {
    total: formulaTotal(formula.node, group, draw),
    points: grid.flatMap((point, t) => {
      const value = formulaAt(formula.node, group, t)
      return Number.isNaN(value) ? [] : [{ time: timestampFromDate(point.date), value }]
    }),
  }
}

type LastValid = { expressions: string[]; rows: number; drawn: (DrawnFormula | undefined)[] }

// A formula written, removed or emptied moves the others along: each is found again by its text, in order.
const carried = (before: LastValid, formulas: readonly WrittenFormula[]) => {
  let from = 0
  return formulas.map(({ expression }) => {
    const at = before.expressions.indexOf(expression, from)
    if (at < 0) return undefined
    from = at + 1
    return before.drawn[at]
  })
}

// The formulas a chart draws, named: each that parses against the chart's rows, or while one doesn't, the last version
// that did, so its line stays while it's typed. A new count of rows forgets those, as letters may have moved.
export const useDrawnFormulas = (formulas: readonly WrittenFormula[], rows: number) => {
  const lastValid = useRef<LastValid>({ expressions: [], rows: 0, drawn: [] })
  return useMemo(() => {
    const before = lastValid.current
    let drawn: (DrawnFormula | undefined)[] = []
    if (before.rows === rows) {
      drawn = before.expressions.length === formulas.length ? before.drawn : carried(before, formulas)
    }
    lastValid.current = { expressions: formulas.map(formula => formula.expression), rows, drawn }
    const named = formulas.flatMap((formula, index) => {
      const parsed = parseFormula(formula.expression, rows)
      if ('node' in parsed) {
        const { expression, name } = formula
        drawn[index] = { index, label: expression.trim(), node: parsed.node, expression, name }
      }
      const last = drawn[index]
      return last ? [{ ...last, index, label: formula.name.trim() || last.label, name: formula.name }] : []
    })
    const labels = disambiguateLabels(named.map(({ label }) => label))
    return named.map((formula, index) => ({ ...formula, label: labels[index] }))
  }, [formulas, rows])
}

type DrawSource = { formulas: readonly WrittenFormula[]; events: readonly { hidden?: boolean }[] }

// `answered` is the spec the answer came from, and `current` whether it was asked for the rows on screen as they are.
// `own` is the one on screen, whose formulas and hidden events draw over that answer, since a query leaves them out. A
// hidden event shows while no formula draws.
export const useTrendsDraw = (
  answered: InsightQuerySpec | undefined,
  own: DrawSource | undefined,
  nameOf: NameOf,
  current = true,
): TrendsDraw => {
  const formulas = useDrawnFormulas(own?.formulas ?? EMPTY_ARRAY, own?.events.length ?? 0)
  const last = useRef<{ answered: InsightQuerySpec | undefined; draw: TrendsDraw }>(undefined)
  return useMemo(() => {
    const events = answered?.events ?? []
    // A row changed since the answer: the screen's letters and flags may no longer line up with its rows, even at the
    // same count (removing a row re-letters the formulas after it, and adding one restores the count), so the answer
    // draws as it last did until the next one lands. Only its events can get another name by then.
    const lined = !own || (current && own.events.length === events.length)
    const kept = last.current
    if (!lined && kept && kept.answered === answered) {
      if (kept.draw.nameOf !== nameOf) kept.draw = { ...kept.draw, nameOf }
      return kept.draw
    }
    const drawn = lined ? formulas : EMPTY_ARRAY
    const draw = {
      kinds: events.map(entry => entry.event?.kind ?? ''),
      rows: events.map((entry, index) => ({
        aggregation: entry.aggregation,
        hidden: drawn.length > 0 && own?.events[index]?.hidden === true,
        combineKinds: entry.combineKinds,
      })),
      formulas: drawn,
      aggregationFor: specAggregationResolver(answered),
      nameOf,
      session: answered?.session?.metric,
    }
    last.current = { answered, draw }
    return draw
  }, [answered, own, formulas, nameOf, current])
}

/** A query with the formulas of the chart on screen, and the events that they hide. */
export const withFormulas = (spec: InsightQuerySpec, { formulas, events }: DrawSource) => {
  const own = clone(InsightQuerySpecSchema, spec)
  own.formulas = formulas.map(({ expression, name }) => create(FormulaSchema, { expression, name }))
  own.events.forEach((entry, index) => {
    entry.hidden = formulas.length > 0 && events[index]?.hidden === true
  })
  return own
}

// The chart a note is written on: the answer's spec with the formulas `draw` draws over it, and the events they hide.
export const drawnSpec = (answered: InsightQuerySpec | undefined, { formulas, rows }: TrendsDraw) =>
  answered && formulas.length > 0 ? withFormulas(answered, { formulas, events: rows }) : answered

/**
 * A query without its usual range. The flag is taken out, not turned off: the server keeps the answers of slow tiles
 * ready, and would take one that is off for another question.
 */
export const withoutUsualRange = (spec: InsightQuerySpec) => {
  const plain = clone(InsightQuerySpecSchema, spec)
  clearField(plain, InsightQuerySpecSchema.field.includeUsualRange)
  return plain
}

// What a query sends. Only a formula's usual range is worked out from the formula: Query ignores formulas and hidden
// events otherwise. A half-typed one would fail validation, so until it is written the chart has no usual range.
export const sentSpec = (spec: InsightQuerySpec) => {
  if (spec.formulas.length === 0 && !spec.events.some(entry => entry.hidden)) return spec
  const isWritten = spec.formulas.every(({ expression }) => 'node' in parseFormula(expression, spec.events.length))
  if (spec.includeUsualRange && isWritten) return spec
  const sent = spec.includeUsualRange ? withoutUsualRange(spec) : clone(InsightQuerySpecSchema, spec)
  sent.formulas = []
  for (const entry of sent.events) entry.hidden = false
  return sent
}
