import { clearField, create, isFieldSet } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  type TrendSeries,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { parseFormula } from './formula'
import {
  drawnSpec,
  drawTrendComparison,
  drawTrends,
  formulaFigure,
  sentSpec,
  type TrendsDraw,
  useTrendsDraw,
  withoutUnseen,
} from './formula-series'
import type { WrittenFormula } from './formula-state'
import { emptyReadsAsZero } from './helpers'

const KINDS = ['visit', 'signup']
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n))

// A row's series, a value per day, where undefined is a day with no point.
const series = (
  eventIndex: number,
  values: (number | undefined)[],
  breakdown: Record<string, string> = {},
  total?: number,
) =>
  create(TrendSeriesSchema, {
    eventIndex,
    eventKind: KINDS[eventIndex],
    breakdown,
    total,
    points: values.flatMap((value, n) =>
      value === undefined ? [] : [create(DataPointSchema, { time: timestampFromDate(day(n)), value })],
    ),
  })

const formulaDraw = (
  expression: string,
  aggregations = [AggregationType.TOTAL, AggregationType.TOTAL],
  hidden = true,
): TrendsDraw => {
  const parsed = parseFormula(expression, aggregations.length)
  if ('error' in parsed) throw new Error(parsed.error)
  return {
    kinds: KINDS,
    rows: aggregations.map(aggregation => ({ aggregation, hidden })),
    formulas: [{ index: 0, label: 'Rate', node: parsed.node, expression, name: 'Rate' }],
    aggregationFor: entry => aggregations[entry.eventIndex],
  }
}

const draw = (input: TrendSeries[], by: TrendsDraw) => drawTrends(input, by, Granularity.DAY, 'UTC')
const values = (drawing: ReturnType<typeof draw>, index: number) => drawing.chartData.map(point => point.values[index])

describe('drawTrends', () => {
  it("totals a formula as the formula of its rows' totals, not an average of its buckets", () => {
    const drawing = draw([series(0, [10, 30]), series(1, [1, 9])], formulaDraw('B / A'))
    expect(drawing.names).toEqual(['Rate'])
    expect(values(drawing, 0)).toEqual([0.1, 0.3])
    expect(drawing.totals).toEqual([0.25])
  })

  it("averages a formula's buckets when a row it reads doesn't add up", () => {
    const users = formulaDraw('B / A', [AggregationType.UNIQUE_USERS, AggregationType.TOTAL])
    expect(draw([series(0, [10, 30]), series(1, [1, 9])], users).totals).toEqual([0.2])
    // A row it doesn't read changes nothing.
    const unread = formulaDraw('B / A', [AggregationType.TOTAL, AggregationType.TOTAL, AggregationType.UNIQUE_USERS])
    expect(draw([series(0, [10, 30]), series(1, [1, 9])], unread).totals).toEqual([0.25])
  })

  it('has no value where the formula divides by zero or reads a row with none', () => {
    const divided = draw([series(0, [0, 10]), series(1, [5, 5])], formulaDraw('B / A'))
    expect(values(divided, 0)).toEqual([Number.NaN, 0.5])

    const averaged = formulaDraw('B / A', [AggregationType.TOTAL, AggregationType.AVG], false)
    const drawing = draw([series(0, [10, 20]), series(1, [5, undefined])], averaged)
    // The rows draw as they always have, an empty bucket at 0.
    expect(values(drawing, 1)).toEqual([5, 0])
    expect(values(drawing, 2)).toEqual([0.5, Number.NaN])
  })

  it('runs once per breakdown value, joining the rows on it', () => {
    const drawing = draw(
      [series(0, [10, 20], { $os: 'iOS' }), series(0, [4, 4], { $os: 'Android' }), series(1, [5, 5], { $os: 'iOS' })],
      formulaDraw('B / A'),
    )
    expect(drawing.names).toEqual(['Rate · iOS', 'Rate · Android'])
    expect(values(drawing, 0)).toEqual([0.5, 0.25])
    // Android sent no signups, which count as none.
    expect(values(drawing, 1)).toEqual([0, 0])
    expect(drawing.totals).toEqual([10 / 30, 0])
  })

  it('colours a formula by its place among those written, and its splits past every series', () => {
    const third = { ...formulaDraw('B / A'), formulas: [{ ...formulaDraw('B / A').formulas[0], index: 2 }] }
    expect(draw([series(0, [1]), series(1, [1])], third).colors).toEqual([getIndexedColor(2)])
    const split = draw(
      [series(0, [1], { $os: 'iOS' }), series(0, [1], { $os: '$others' }), series(1, [1], { $os: 'iOS' })],
      formulaDraw('B / A'),
    )
    expect(split.colors).toEqual([getIndexedColor(3), OTHERS_SERIES_COLOR])
    expect(split.aggregations).toEqual([AggregationType.TOTAL, AggregationType.TOTAL])
  })

  it('counts the answer as recorded where a row has a value, whatever its formula comes to', () => {
    expect(draw([series(0, [5, 5]), series(1, [0, 0])], formulaDraw('B / A')).recorded).toBe(true)
    expect(draw([series(0, [0, 0]), series(1, [0, 0])], formulaDraw('B / A')).recorded).toBe(false)
  })

  it('says what each line counts: its row, and a formula the rows it reads, in its split', () => {
    const [iOS, others] = [{ $os: 'iOS' }, { $os: '$others' }]
    const rows = [series(0, [10], iOS), series(1, [1], iOS), series(0, [5], others)]
    expect(draw(rows, formulaDraw('B / A', undefined, false)).parts).toEqual([
      { events: [0], values: iOS },
      { events: [1], values: iOS },
      { events: [0], values: others },
      { events: [1, 0], values: iOS },
      { events: [1, 0], values: others },
    ])
    expect(draw(rows, formulaDraw('B / A')).parts).toEqual([
      { events: [1, 0], values: iOS },
      { events: [1, 0], values: others },
    ])
  })

  it('names the kind that a line of a row of any event counts', () => {
    const anyEvent = { ...formulaDraw('A', undefined, false), kinds: ['', 'signup'], formulas: [] }
    const visits = create(TrendSeriesSchema, { eventIndex: 0, eventKind: 'visit' })
    const searches = create(TrendSeriesSchema, { eventIndex: 0, eventKind: 'search' })
    expect(draw([visits, searches, series(1, [1])], anyEvent).parts).toEqual([
      { events: [0], kind: 'visit', values: {} },
      { events: [0], kind: 'search', values: {} },
      { events: [1], values: {} },
    ])
  })

  it('names no row for a line of a chart that has none, as one of sessions', () => {
    const sessions = { kinds: [], rows: [], formulas: [], aggregationFor: () => AggregationType.TOTAL }
    const line = create(TrendSeriesSchema, { eventKind: 'page_view' })
    expect(draw([line], sessions).parts).toEqual([{ events: [], values: {} }])
  })

  it('runs a formula on the averages of its rows, and leaves the totals and the buckets behind them alone', () => {
    const rows = [series(0, [10, 30, 20]), series(1, [1, 9, 2])]
    const plain = draw(rows, formulaDraw('B / A', undefined, false))
    const averaged = drawTrends(rows, formulaDraw('B / A', undefined, false), Granularity.DAY, 'UTC', undefined, {
      rolling: 2,
      runningTotal: false,
    })
    expect(values(averaged, 0)).toEqual([10, 20, 25])
    // Two days of signups over two days of visits, not the mean of two days' rates.
    expect(values(averaged, 2)).toEqual([0.1, 10 / 40, 11 / 50])
    expect(averaged.points).toEqual(plain.chartData)
    expect(averaged.totals).toEqual(plain.totals)
  })

  it('adds up each row before its formula for a running total', () => {
    const drawing = drawTrends(
      [series(0, [10, undefined, 30]), series(1, [1, 4, 5])],
      formulaDraw('B / A', undefined, false),
      Granularity.DAY,
      'UTC',
      undefined,
      { runningTotal: true },
    )
    expect(values(drawing, 0)).toEqual([10, 10, 40])
    expect(values(drawing, 2)).toEqual([0.1, 0.5, 0.25])
  })

  it('draws as before with no formula', () => {
    const plain = { ...formulaDraw('A'), formulas: [], rows: [{ aggregation: AggregationType.TOTAL, hidden: false }] }
    const drawing = draw([series(0, [3, undefined, 4])], plain)
    expect(drawing.names).toEqual(['visit'])
    expect(values(drawing, 0)).toEqual([3, 0, 4])
    expect(drawing.totals).toEqual([undefined])
  })
})

// The server works these out of the events themselves, for a bucket and for the whole range apart.
describe('a measure whose buckets say nothing about the whole range', () => {
  const { TOTAL, UNIQUE_USERS, AVG, PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
  const GIVEN = [PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV]
  const [iOS, android] = [{ $os: 'iOS' }, { $os: 'Android' }]

  it.each(GIVEN)("has the server's total for %s, beside a measure that has none", aggregation => {
    const by = formulaDraw('A', [aggregation, TOTAL], false)
    const drawing = draw([series(0, [4, 90], {}, 7), series(1, [1, 2])], { ...by, formulas: [] })
    expect(drawing.totals).toEqual([7, undefined])
    expect(drawing.chartData.map(({ values }) => values[0])).toEqual([4, 90])
  })

  // A month's average is not that of its days' averages either, but they are close enough to do without.
  it('has the one that a server sends for an average of sessions, and lacks nothing without it', () => {
    const sessions = { kinds: [], rows: [], formulas: [], aggregationFor: () => AVG }
    expect(draw([series(0, [10, 30], {}, 14)], sessions).totals).toEqual([14])
    const older = draw([series(0, [10, 30])], sessions)
    expect(older.totals).toEqual([undefined])
    expect(older.lacksTotals).toBe(false)
  })

  it('has one for each split', () => {
    const by = { ...formulaDraw('A', [PERCENTILE], false), formulas: [] }
    expect(draw([series(0, [4, 90], iOS, 7), series(0, [1, 1], android, 1)], by).totals).toEqual([7, 1])
  })

  it('knows an answer that lacks one, though its row is hidden', () => {
    const by = formulaDraw('B / A', [PERCENTILE, TOTAL])
    expect(draw([series(0, [4, 90], {}, 0), series(1, [1, 2])], by).lacksTotals).toBe(false)
    expect(draw([series(0, [4, 90]), series(1, [1, 2])], by).lacksTotals).toBe(true)
    expect(draw([series(0, [4, 90]), series(1, [1, 2])], formulaDraw('B / A')).lacksTotals).toBe(false)
  })

  it('goes into a formula by its total, beside a sum or another of its kind', () => {
    const rows = [series(0, [4, 90], {}, 6), series(1, [1, 2], {}, 2)]
    const beside = (aggregation: AggregationType) => draw(rows, formulaDraw('A / B', [PERCENTILE, aggregation]))
    expect(values(beside(TOTAL), 0)).toEqual([4, 45])
    expect(beside(TOTAL).totals).toEqual([6 / 3])
    expect(beside(DISTINCT).totals).toEqual([6 / 2])
    // Those are a typical bucket's, so the formula's own buckets are averaged, as they are without a total.
    expect(beside(UNIQUE_USERS).totals).toEqual([(4 + 45) / 2])
    expect(beside(AVG).totals).toEqual([(4 + 45) / 2])
  })

  it('goes into a formula of each split by the total of that split', () => {
    const rows = [series(0, [4, 90], iOS, 6), series(0, [8, 8], android, 8), series(1, [1, 2], iOS)]
    const drawing = draw(rows, formulaDraw('A - B', [PERCENTILE, TOTAL]))
    expect(drawing.names).toEqual(['Rate · iOS', 'Rate · Android'])
    expect(drawing.totals).toEqual([3, 8])
  })

  it('gives a formula that reads it its own kind, as neither adds up', () => {
    const rows = [series(0, [1, 2], iOS), series(1, [4, 90], iOS, 6), series(0, [3, 4], android)]
    const kinds = (expression: string) => draw(rows, formulaDraw(expression, [TOTAL, DISTINCT])).aggregations
    expect(kinds('B')).toEqual([DISTINCT, DISTINCT])
    expect(kinds('A / B')).toEqual([DISTINCT, DISTINCT])
    expect(kinds('A * 2')).toEqual([TOTAL, TOTAL])
  })

  it('has none in a split without its event, but for the number of different values, which is 0', () => {
    const rows = [series(0, [10, 20], iOS), series(0, [4, 4], android), series(1, [5, 5], iOS, 5)]
    const lastSplit = (aggregation: AggregationType) => {
      const drawing = draw(rows, formulaDraw('A + B', [TOTAL, aggregation]))
      return [...values(drawing, 1), drawing.totals[1]]
    }
    expect(lastSplit(PERCENTILE)).toEqual([Number.NaN, Number.NaN, Number.NaN])
    expect(lastSplit(DISTINCT)).toEqual([4, 4, 8])
  })

  // One line for each kind. Neither their medians nor their numbers of different values add up to one of both.
  it('gives a formula nothing where its row has several series', () => {
    const anyEvent = (aggregation: AggregationType) => ({
      ...formulaDraw('A', [aggregation]),
      kinds: [''],
    })
    const kind = (eventKind: string, input: TrendSeries) => create(TrendSeriesSchema, { ...input, eventKind })
    const both = [kind('visit', series(0, [4, 6], {}, 5)), kind('signup', series(0, [1, undefined], {}, 1))]
    for (const aggregation of GIVEN) {
      const drawing = draw(both, anyEvent(aggregation))
      expect(values(drawing, 0)).toEqual([Number.NaN, Number.NaN])
      expect(drawing.totals).toEqual([Number.NaN])
      expect(draw(both.slice(0, 1), anyEvent(aggregation)).totals).toEqual([5])
    }
    expect(draw(both, anyEvent(TOTAL)).totals).toEqual([11])
  })

  it('leaves the total of a rolling average as it is', () => {
    const by = { ...formulaDraw('A', [PERCENTILE], false), formulas: [] }
    const averaged = drawTrends([series(0, [4, 90], {}, 7)], by, Granularity.DAY, 'UTC', undefined, {
      rolling: 2,
      runningTotal: false,
    })
    expect(values(averaged, 0)).toEqual([4, 47])
    expect(averaged.totals).toEqual([7])
  })

  it('is a number for a formula in one figure, unless a breakdown splits it', () => {
    const by = formulaDraw('A / B', [PERCENTILE, TOTAL])
    const figure = (input: TrendSeries[]) => formulaFigure(input, by, by.formulas[0], Granularity.DAY, 'UTC')
    const whole = figure([series(0, [4, 90], {}, 6), series(1, [1, 2])])
    expect(whole.total).toBe(2)
    expect(whole.points.map(({ value }) => value)).toEqual([4, 45])
    const split = figure([series(0, [4, 90], iOS, 6), series(0, [8, 8], android, 8), series(1, [1, 2], iOS)])
    expect(split).toEqual({ total: Number.NaN, points: [] })
  })
})

describe('formulaFigure', () => {
  it('adds each row up over every breakdown value before the formula', () => {
    const figure = formulaFigure(
      [
        series(0, [10, 30], { $os: 'iOS' }),
        series(0, [10, 30], { $os: 'Android' }),
        series(1, [2, 18], { $os: 'iOS' }),
      ],
      formulaDraw('B / A'),
      formulaDraw('B / A').formulas[0],
      Granularity.DAY,
      'UTC',
    )
    expect(figure.total).toBe(0.25)
    expect(figure.points.map(point => point.value)).toEqual([0.1, 0.3])
  })

  it('leaves a bucket with no value off the sparkline', () => {
    const rate = formulaDraw('B / A')
    const figure = formulaFigure(
      [series(0, [0, 10]), series(1, [1, 5])],
      rate,
      rate.formulas[0],
      Granularity.DAY,
      'UTC',
    )
    expect(figure.points.map(point => point.value)).toEqual([0.5])
  })
})

const asked = (...kinds: string[]) =>
  create(InsightQuerySpecSchema, { events: kinds.map(kind => ({ event: { kind } })) })
const onScreen = (rows: number, ...formulas: WrittenFormula[]) => ({
  formulas,
  events: Array.from({ length: rows }, () => ({ hidden: true })),
})
const formula = (expression: string, name = '') => ({ expression, name })
const ownName = (kind: string) => kind

describe('useTrendsDraw', () => {
  const mount = (spec: ReturnType<typeof asked>, own: ReturnType<typeof onScreen>) =>
    renderHook(props => useTrendsDraw(props.spec, props.own, ownName), { initialProps: { spec, own } })

  it('shows hidden rows until a formula parses, then keeps its last version while it is edited', () => {
    const spec = asked('visit', 'signup')
    const { result, rerender } = mount(spec, onScreen(2, formula('B /')))
    expect(result.current.formulas).toEqual([])
    expect(result.current.rows.map(row => row.hidden)).toEqual([false, false])

    rerender({ spec, own: onScreen(2, formula('B / A'), formula('A')) })
    expect(result.current.formulas.map(drawn => drawn.label)).toEqual(['B / A', 'A'])
    rerender({ spec, own: onScreen(2, formula('B / A +', 'Rate'), formula('A', 'Rate')) })
    expect(result.current.formulas.map(drawn => drawn.label)).toEqual(['Rate', 'Rate (2)'])
    expect(result.current.rows.map(row => row.hidden)).toEqual([true, true])
  })

  it('draws an answer as it last did while the screen has a row more or fewer', () => {
    const spec = asked('visit', 'signup')
    const { result, rerender } = mount(spec, onScreen(2, formula('B / A')))
    const before = result.current
    rerender({ spec, own: onScreen(1, formula('A / ?')) })
    expect(result.current).toBe(before)
  })

  it('waits for an answer to the rows on screen, even once their count is back to its own', () => {
    const spec = asked('visit', 'signup')
    const { result, rerender } = renderHook(props => useTrendsDraw(props.spec, props.own, ownName, props.current), {
      initialProps: { spec, own: onScreen(2, formula('B')), current: true },
    })
    const before = result.current
    // Visits removed, which letters signups A, then a row added before the next answer: its A is still visits.
    rerender({ spec, own: onScreen(1, formula('A')), current: false })
    rerender({ spec, own: onScreen(2, formula('A')), current: false })
    expect(result.current).toBe(before)

    rerender({ spec: asked('signup', 'click'), own: onScreen(2, formula('A')), current: true })
    expect(result.current.formulas.map(drawn => drawn.expression)).toEqual(['A'])
  })

  it('names the events of an answer as they are called by now, while the screen asks for other rows', () => {
    const spec = asked('visit', 'signup')
    const [before, now] = [() => 'Registered', () => 'Signed up']
    const { result, rerender } = renderHook(props => useTrendsDraw(spec, props.own, props.nameOf, false), {
      initialProps: { own: onScreen(2, formula('B / A')), nameOf: before },
    })
    const drawn = result.current
    rerender({ own: onScreen(1, formula('A')), nameOf: now })
    const renamed = result.current
    expect(renamed).toEqual({ ...drawn, nameOf: now })

    rerender({ own: onScreen(3, formula('C')), nameOf: now })
    expect(result.current).toBe(renamed)
  })

  it("keeps a half-typed formula's last version while another is written or removed", () => {
    const spec = asked('visit', 'signup')
    const drawn = () => result.current.formulas.map(({ index, expression }) => [index, expression])
    const { result, rerender } = mount(spec, onScreen(2, formula('B / A')))
    rerender({ spec, own: onScreen(2, formula('B /')) })
    // A blank formula above it written: the half-typed one moves down a place, and its line with it.
    rerender({ spec, own: onScreen(2, formula('A'), formula('B /')) })
    expect(drawn()).toEqual([
      [0, 'A'],
      [1, 'B / A'],
    ])
    rerender({ spec, own: onScreen(2, formula('B /')) })
    expect(drawn()).toEqual([[0, 'B / A']])
  })

  it("forgets a formula's last version once its rows change", () => {
    const { result, rerender } = mount(asked('visit', 'signup'), onScreen(2, formula('B / A')))
    rerender({ spec: asked('signup'), own: onScreen(1, formula('A / ?')) })
    expect(result.current.formulas).toEqual([])
  })
})

describe('drawnSpec', () => {
  // As a page builds it: the draw from the answer's spec and the screen, then the note's chart from that draw.
  const noted = (spec: ReturnType<typeof asked>, own: ReturnType<typeof onScreen>) =>
    renderHook(
      props => {
        const draw = useTrendsDraw(props.spec, props.own, ownName)
        return drawnSpec(props.spec, draw)
      },
      { initialProps: { spec, own } },
    )

  it('gives a note the formulas the chart draws, and the events they hide', () => {
    const spec = asked('visit', 'signup')
    const { result, rerender } = noted(spec, onScreen(2, formula('B / A', 'Rate'), formula('A')))
    expect(result.current?.formulas).toMatchObject([
      { expression: 'B / A', name: 'Rate' },
      { expression: 'A', name: '' },
    ])
    expect(result.current?.events.map(entry => entry.hidden)).toEqual([true, true])

    // Half typed, the chart keeps the line it drew, and so does a note written on it.
    rerender({ spec, own: onScreen(2, formula('B /', 'Rate'), formula('A')) })
    expect(result.current?.formulas.map(drawn => drawn.expression)).toEqual(['B / A', 'A'])
    // A row more on screen than the answer has: the answer draws as it last did.
    rerender({ spec, own: onScreen(3, formula('B / A', 'Rate'), formula('A')) })
    expect(result.current?.formulas.map(drawn => drawn.expression)).toEqual(['B / A', 'A'])
  })

  it('gives a note the plain answer while no formula draws', () => {
    const spec = asked('visit', 'signup')
    expect(noted(spec, onScreen(2, formula('B /'))).result.current).toBe(spec)
  })
})

describe('withoutUnseen', () => {
  const rows = [series(0, [4, 8]), series(1, [0, 0])]
  const plain = formulaDraw('B / A', undefined, false)

  it('leaves out the line of an event that has not come in, and a formula still reads it', () => {
    const drawing = draw(rows, withoutUnseen(plain, ['signup']))
    expect(drawing.names).toEqual(['visit', 'Rate'])
    expect(values(drawing, 0)).toEqual([4, 8])
    expect(values(drawing, 1)).toEqual([0, 0])
  })

  it('leaves the other lines the colours that they have once it is in', () => {
    const split = { ...plain, formulas: [] }
    const byCountry = [series(0, [0], { country: 'DE' }), series(1, [5], { country: 'DE' })]
    const [, colour] = draw(byCountry, split).colors
    expect(draw(byCountry, withoutUnseen(split, ['visit'])).colors).toEqual([colour])
  })

  // It would stay hidden there once the event is in.
  it('hides nothing in the chart of a note', () => {
    const spec = drawnSpec(asked('visit', 'signup'), withoutUnseen(plain, ['signup']))
    expect(spec?.events.map(({ hidden }) => hidden)).toEqual([false, false])
  })
})

describe('what a query sends', () => {
  const rate = (expression: string, includeUsualRange: boolean) =>
    create(InsightQuerySpecSchema, {
      events: KINDS.map(kind => ({ event: { kind }, hidden: true })),
      formulas: [{ expression }],
      includeUsualRange,
    })
  const plain = {
    events: [
      { event: { kind: 'visit' }, hidden: false },
      { event: { kind: 'signup' }, hidden: false },
    ],
    formulas: [],
    includeUsualRange: false,
  }

  it('has no formulas or hidden events, and the query keeps its own', () => {
    const spec = rate('A ^', false)
    expect(sentSpec(spec)).toMatchObject(plain)
    expect(spec.formulas).toHaveLength(1)
  })

  // The server keeps the answers of slow tiles ready, and takes a flag that is off for another question than none.
  it('has no word of a usual range, but the one it was saved with', () => {
    const { includeUsualRange } = InsightQuerySpecSchema.field
    const older = rate('B / A', false)
    clearField(older, includeUsualRange)
    expect(isFieldSet(sentSpec(older), includeUsualRange)).toBe(false)
    expect(isFieldSet(sentSpec(rate('B / A *', true)), includeUsualRange)).toBe(false)
    expect(isFieldSet(sentSpec(rate('B / A', false)), includeUsualRange)).toBe(true)
  })

  it('has the formula whose usual range it asks for, once that is written', () => {
    const spec = rate('B / A', true)
    expect(sentSpec(spec)).toBe(spec)
    expect(sentSpec(rate('B / A *', true))).toMatchObject(plain)
    expect(sentSpec(rate('C', true))).toMatchObject(plain)
  })

  it('is the query itself where it has no formula', () => {
    const spec = create(InsightQuerySpecSchema, { events: [{ event: { kind: 'visit' } }], includeUsualRange: true })
    expect(sentSpec(spec)).toBe(spec)
  })
})

it('averages a property over the days that have it', () => {
  const averageRow = {
    ...formulaDraw('A'),
    formulas: [],
    kinds: ['signup'],
    rows: [{ aggregation: AggregationType.AVG, hidden: false }],
    aggregationFor: () => AggregationType.AVG,
  }
  const rolling = { rolling: 2, runningTotal: false }
  const drawing = drawTrends([series(0, [10, undefined, 30])], averageRow, Granularity.DAY, 'UTC', undefined, rolling)
  expect(values(drawing, 0)).toEqual([10, 10, 30])
})

describe('an answer covering empty days the chart leaves out', () => {
  const covered = { from: day(-2), to: new Date(day(3).getTime() - 1) }
  const rolling = { rolling: 4, runningTotal: false }
  const over = (input: TrendSeries[], by: TrendsDraw, analysis?: typeof rolling, span = covered) =>
    drawTrends(input, by, Granularity.DAY, 'UTC', undefined, analysis, span)

  it('counts them in an average, and nowhere else', () => {
    const users = formulaDraw('A - B', [AggregationType.UNIQUE_USERS, AggregationType.UNIQUE_USERS], false)
    const rows = [series(0, [40, 80, 80]), series(1, [20, 20, 20])]
    const plain = draw(rows, users)
    expect(over(rows, users)).toEqual(plain)

    const averaged = over(rows, users, rolling)
    expect(values(averaged, 0)).toEqual([40 / 3, 30, 50])
    expect(values(averaged, 2)).toEqual([20 / 3, 20, 35])
    expect(averaged.tableData).toEqual(averaged.chartData)
    expect({ ...averaged, chartData: undefined, tableData: undefined }).toEqual({
      ...plain,
      chartData: undefined,
      tableData: undefined,
    })
  })

  it('keeps the second of the only two days it draws, though that one is still filling', () => {
    const midday = { from: day(-2), to: new Date(day(1).getTime() + 43_200_000) }
    const drawing = over([series(0, [40, 80])], formulaDraw('A', undefined, false), rolling, midday)
    expect(values(drawing, 0)).toEqual([40 / 3, 30])
  })
})

it('has no average for the day a range stops in, here or in the formula', () => {
  const range = { from: new Date(Date.UTC(2026, 11, 1)), to: new Date(Date.UTC(2026, 11, 3, 9)) }
  const rows = [series(0, [10, 30, 20]), series(1, [1, 9, 2])]
  const drawing = drawTrends(rows, formulaDraw('B / A', undefined, false), Granularity.DAY, 'UTC', range, {
    rolling: 2,
    runningTotal: false,
  })
  expect(values(drawing, 0)).toEqual([10, 20, Number.NaN])
  expect(values(drawing, 2)).toEqual([0.1, 0.25, Number.NaN])
})

it('ends a day at midnight in the reporting zone', () => {
  // Midnight in Kolkata is 18:30 the day before in UTC, so at 09:00 UTC the 3rd has hours to run there.
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 3, 9) })
  const points = [1, 2, 3].map(day => ({
    time: timestampFromDate(new Date(Date.UTC(2026, 10, 29 + day, 18, 30))),
    value: 10,
  }))
  const drawing = drawTrends(
    [create(TrendSeriesSchema, { eventKind: 'signup', points })],
    {
      ...formulaDraw('A'),
      formulas: [],
      kinds: ['signup'],
      rows: [{ aggregation: AggregationType.TOTAL, hidden: false }],
    },
    Granularity.DAY,
    'Asia/Kolkata',
    undefined,
    { rolling: 2, runningTotal: false },
  )
  vi.useRealTimers()
  expect(values(drawing, 0)).toEqual([10, 10, Number.NaN])
})

describe('a chart of sessions', () => {
  const { SESSIONS, AVG_DURATION, BOUNCE_RATE } = SessionMetric
  const covered = { from: day(0), to: new Date(day(5).getTime() - 1) }
  const some = [undefined, 40, undefined, 0, undefined]
  const { NaN: none } = Number

  // Drawn as a page or a tile does it.
  const drawing = (metric: SessionMetric, lines: TrendSeries[], rolling?: number) => {
    const spec = create(InsightQuerySpecSchema, {
      insightType: InsightType.TRENDS,
      session: { metric, scope: { kind: 'visit' } },
    })
    const by = renderHook(() => useTrendsDraw(spec, spec, ownName)).result.current
    const filled = emptyReadsAsZero(spec) ? covered : undefined
    const analysis = { rolling, runningTotal: false }
    return { by, ...drawTrends(lines, by, Granularity.DAY, 'UTC', filled, analysis, covered) }
  }
  const inAll = (points: { values: number[] }[]) => points.map(point => point.values[0])

  it('has no rate for a day that nobody came, over the whole range', () => {
    const { points, chartData, tableData } = drawing(BOUNCE_RATE, [series(0, some)])
    for (const drawn of [points, chartData, tableData]) expect(inAll(drawn)).toEqual([none, 40, none, 0, none])
    expect(chartData.map(point => point.date)).toEqual([0, 1, 2, 3, 4].map(day))
  })

  it('counts none on such a day', () => {
    expect(inAll(drawing(SESSIONS, [series(0, some)]).chartData)).toEqual([0, 40, 0, 0, 0])
  })

  it('leaves such a day out of the average of several', () => {
    expect(inAll(drawing(BOUNCE_RATE, [series(0, some)], 2).chartData)).toEqual([none, 40, 40, 0, 0])
  })

  it('is named by what it measures, and a split by its value', () => {
    const anyEvent = create(TrendSeriesSchema, { eventKind: '$session', points: series(0, [1]).points })
    expect(drawing(BOUNCE_RATE, [series(0, [1])]).names).toEqual(['Bounce rate'])
    expect(drawing(SESSIONS, [anyEvent]).names).toEqual(['Sessions'])
    const split = ['iOS', '$others'].map($os => series(0, [1], { $os }))
    expect(drawing(AVG_DURATION, split).names).toEqual(['iOS', '(others)'])
  })

  it("has the server's own number for the whole range, a 0 included, or none", () => {
    const sent = (total: number) => Object.assign(series(0, [40, 10]), { total })
    expect(drawing(BOUNCE_RATE, [sent(13), sent(0), series(0, [40, 10])]).totals).toEqual([13, 0, undefined])
  })

  it('has something to draw once anybody came, at a rate of 0 too', () => {
    expect(drawing(BOUNCE_RATE, [series(0, [0, undefined, 0])]).recorded).toBe(true)
    expect(drawing(BOUNCE_RATE, []).recorded).toBe(false)
    expect(drawing(SESSIONS, [series(0, [0, 0])]).recorded).toBe(false)
  })

  // The period before starts and ends with days that nobody came. Drawn from its first session on, it would be
  // stretched, and each day of it stand under another.
  it('is compared day by day, whichever of them nobody came', () => {
    const { by, chartData } = drawing(BOUNCE_RATE, [series(0, [50, 40, 30, 20, 10])])
    const prior = { series: [series(0, some)], label: 'before', granularity: Granularity.DAY, coveredRange: covered }
    const comparison = drawTrendComparison(prior, {
      draw: by,
      granularity: Granularity.DAY,
      timeZone: 'UTC',
      bucketCount: chartData.length,
      colors: [getIndexedColor(0)],
      analysis: { runningTotal: false },
    })
    expect(comparison?.values).toEqual([none, 40, none, 0, none])
  })
})
