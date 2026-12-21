import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  AggregationType,
  DataPointSchema,
  Granularity,
  InsightQuerySpecSchema,
  type TrendSeries,
  TrendSeriesSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { getIndexedColor, OTHERS_SERIES_COLOR } from '@/lib/event-colors'
import { parseFormula } from './formula'
import { drawnSpec, drawTrends, formulaFigure, type TrendsDraw, useTrendsDraw, withoutFormulas } from './formula-series'
import type { WrittenFormula } from './formula-state'

const KINDS = ['visit', 'signup']
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n))

// A row's series, a value per day, where undefined is a day with no point.
const series = (eventIndex: number, values: (number | undefined)[], breakdown: Record<string, string> = {}) =>
  create(TrendSeriesSchema, {
    eventIndex,
    eventKind: KINDS[eventIndex],
    breakdown,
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

  it('draws as before with no formula', () => {
    const plain = { ...formulaDraw('A'), formulas: [], rows: [{ aggregation: AggregationType.TOTAL, hidden: false }] }
    const drawing = draw([series(0, [3, undefined, 4])], plain)
    expect(drawing.names).toEqual(['visit'])
    expect(values(drawing, 0)).toEqual([3, 0, 4])
    expect(drawing.totals).toEqual([undefined])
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

describe('useTrendsDraw', () => {
  const mount = (spec: ReturnType<typeof asked>, own: ReturnType<typeof onScreen>) =>
    renderHook(props => useTrendsDraw(props.spec, props.own), { initialProps: { spec, own } })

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
    const { result, rerender } = renderHook(props => useTrendsDraw(props.spec, props.own, props.current), {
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
        const draw = useTrendsDraw(props.spec, props.own)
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

describe('withoutFormulas', () => {
  it('leaves formulas and hidden events out of what a query sends', () => {
    const spec = create(InsightQuerySpecSchema, {
      events: [{ event: { kind: 'visit' }, hidden: true }],
      formulas: [{ expression: 'A ^' }],
    })
    const sent = withoutFormulas(spec)
    expect(sent.formulas).toEqual([])
    expect(sent.events[0].hidden).toBe(false)
    expect(spec.formulas).toHaveLength(1)
  })
})
