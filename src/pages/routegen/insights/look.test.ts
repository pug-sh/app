import { create, type DescField, type MessageInitShape, ScalarType, toJson } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  VisualizationOptions_YAxisFormat as Format,
  type VisualizationOptions,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  TopKQuery_Dimension,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { filterQuerySearch, readFilterQueryParams } from '@/hooks/use-filter-query-params'
import { validator } from '@/network/validator'
import { viewModes } from './constants'
import { isMeasuredAs, type Look, lookOf, measuresOf, PLAIN_LOOK } from './look'

const { TRENDS, SESSION_STATS, WEEKDAY_HOUR, FUNNEL, RETENTION, NEW_AND_LOST, HOW_OFTEN, USER_FLOW, TOP_K, MAP } =
  InsightType

const options = (init: MessageInitShape<typeof VisualizationOptionsSchema>) => create(VisualizationOptionsSchema, init)
const fields = VisualizationOptionsSchema.fields

type Written = Parameters<typeof filterQuerySearch>[1]
const written = (look: Partial<Look>, more: Partial<Written> = {}) =>
  filterQuerySearch(new URL('/insights', window.location.origin), {
    eventFilters: [],
    propFilters: [],
    insightType: TRENDS,
    look: { ...PLAIN_LOOK, ...look },
    ...more,
  })
const keysOf = (search: string) => [...new URLSearchParams(search).keys()]
const withOptions = (json: unknown) => `?it=${TRENDS}&vo=${encodeURIComponent(JSON.stringify(json))}`
const asJson = (message: VisualizationOptions) =>
  toJson(VisualizationOptionsSchema, message, { enumAsInteger: true }) as object

// Insights has room for all of these, and no control to bring a hidden legend back.
const SAVES_ROOM = ['hideLegend', 'hidePieLabels', 'hideSparkline', 'legendPosition']
const GOALS = [{ value: 500, label: 'Target' }, { value: -0.5 }]
const GOOD: Record<string, unknown> = {
  yAxisFormat: Format.CURRENCY_USD,
  decimals: 0,
  prefix: '~',
  suffix: ' orders',
  goalLines: GOALS,
  trendLine: true,
  rollingWindow: 7,
  runningTotal: true,
  percentStack: true,
  logScale: true,
  zeroBaseline: true,
}

describe('the options of a chart in its address', () => {
  // A new one of the server's is in neither list, until somebody has said whether a link carries it.
  it('are all either carried or left behind on purpose', () => {
    expect(fields.map(({ localName }) => localName).sort()).toEqual([...Object.keys(GOOD), ...SAVES_ROOM].sort())
  })

  it.each(Object.entries(GOOD))('are as they were: %s', (name, value) => {
    const picked = options({ [name]: value })
    const { look, parseWarning } = readFilterQueryParams(written({ options: picked }))
    expect(look).toEqual({ ...PLAIN_LOOK, options: picked })
    expect(parseWarning).toBeNull()
  })

  it.each(SAVES_ROOM)('leave out what only saves room in a small tile: %s', name => {
    const value = name === 'legendPosition' ? 2 : true
    expect(keysOf(written({ options: options({ [name]: value }) }))).toEqual(['it'])
    expect(readFilterQueryParams(withOptions({ [name]: value }))).toMatchObject({
      look: PLAIN_LOOK,
      parseWarning: null,
    })
  })

  it('leave out a default that somebody has picked, but not no decimals, which the server takes for its own', () => {
    const off = options({
      yAxisFormat: 0,
      prefix: '',
      suffix: '',
      runningTotal: false,
      trendLine: false,
      goalLines: [],
    })
    expect(keysOf(written({ options: off }))).toEqual(['it'])
    expect(readFilterQueryParams(withOptions(asJson(off)))).toMatchObject({ look: PLAIN_LOOK, parseWarning: null })
    expect(new URLSearchParams(written({ options: options({ decimals: 0 }) })).get('vo')).toBe('{"decimals":0}')
  })

  it('have a target line that nobody has named as its value alone', () => {
    const typed = options({ goalLines: [{ value: 0, label: '' }] })
    expect(new URLSearchParams(written({ options: typed })).get('vo')).toBe('{"goalLines":[{"value":0}]}')
  })
})

// The pages can't wait for the rules engine, so the address is read without it. Here it says what is right.
const isTaken = (message: VisualizationOptions) => {
  const result = validator.validate(VisualizationOptionsSchema, message)
  if (result.kind === 'error') throw result.error
  return result.kind === 'valid'
}
const LOST = 'Could not restore chart options from URL'

const emoji = (n: number) => String.fromCodePoint(0x1f600).repeat(n)
const goals = (n: number) => Array.from({ length: n }, (_, value) => ({ value, label: '' }))
const triedFor = (field: DescField): unknown[] => {
  if (field.fieldKind === 'enum') return [-1, ...field.enum.values.map(({ number }) => number), 99]
  if (field.fieldKind === 'list') {
    const labels = ['x'.repeat(40), 'x'.repeat(41), emoji(40), emoji(41)].map(label => [{ value: 1, label }])
    return [goals(1), goals(5), goals(6), [{ label: 'No value' }], [{ value: Infinity }], ...labels]
  }
  if (field.fieldKind === 'scalar' && field.scalar === ScalarType.BOOL) return [true, false]
  if (field.fieldKind === 'scalar' && field.scalar === ScalarType.INT32) return [-1, 0, 1, 2, 8, 9, 90, 91]
  if (field.fieldKind === 'scalar' && field.scalar === ScalarType.STRING) {
    return ['', '$', 'x'.repeat(12), 'x'.repeat(13), emoji(12), emoji(13)]
  }
  throw new Error(`nothing to try for ${field.name}`)
}

describe('an address with options that the server would refuse', () => {
  it.each(fields.map(field => [field.localName, field] as const))('is read as the server would: %s', (name, field) => {
    const tried = triedFor(field).map(value => options({ [name]: value }))
    const read = tried.map(message => readFilterQueryParams(withOptions(asJson(message))).parseWarning)
    expect(read).toEqual(tried.map(message => (isTaken(message) ? null : LOST)))
  })

  it('has neither of two that exclude each other, and has every other two', () => {
    const names = Object.keys(GOOD)
    const pairs = names.flatMap((name, i) => names.slice(i + 1).map(other => [name, other]))
    const read = pairs.map(([name, other]) => {
      const both = options({ [name]: GOOD[name], [other]: GOOD[other] })
      return { both, ...readFilterQueryParams(withOptions(asJson(both))) }
    })
    expect(read.map(({ look, parseWarning }) => [look.options, parseWarning])).toEqual(
      read.map(({ both }) => (isTaken(both) ? [both, null] : [undefined, LOST])),
    )
    expect(read.filter(({ parseWarning }) => parseWarning)).toHaveLength(2)
  })

  it.each([
    ['a number that is too large', { decimals: 99 }],
    ['a word for a number', { decimals: 'two' }],
    ['a name that no version of ours knows', { blink: true }],
    ['a goal line that is none', { goalLines: ['high'] }],
  ])('keeps the others beside %s', (_, broken) => {
    const { look, parseWarning } = readFilterQueryParams(withOptions({ prefix: '~', ...broken }))
    expect(look.options).toEqual(options({ prefix: '~' }))
    expect(parseWarning).toBe(LOST)
  })

  // Both of a list's names would fill it twice, and a sixth line is one more than a tile can be saved with.
  it('has a list only under the name that we write', () => {
    const { look, parseWarning } = readFilterQueryParams(withOptions({ goalLines: goals(5), goal_lines: goals(1) }))
    expect(look.options?.goalLines.map(({ value }) => value)).toEqual([0, 1, 2, 3, 4])
    expect(parseWarning).toBe(LOST)
  })

  it.each(['[]', '7', '"bars"', '{', 'null'])('is a plain chart where they are no options at all: %s', raw => {
    const { look, parseWarning } = readFilterQueryParams(`?it=${TRENDS}&vo=${encodeURIComponent(raw)}`)
    expect(look).toEqual(PLAIN_LOOK)
    expect(parseWarning).toBe(LOST)
  })
})

describe('the view of a chart in its address', () => {
  const everyView = [TRENDS, SESSION_STATS].flatMap(insightType =>
    viewModes(insightType === SESSION_STATS).map(
      ({ value }) => [InsightType[insightType], value, insightType] as const,
    ),
  )

  it.each(everyView)('is as it was, for %s: %s', (_, view, insightType) => {
    const { look, parseWarning } = readFilterQueryParams(written({ view }, { insightType }))
    expect(look).toEqual({ ...PLAIN_LOOK, view })
    expect(parseWarning).toBeNull()
  })

  // As they already were in an address before it held a view.
  it.each([
    ['a line', 'line', {}, `?it=${TRENDS}`],
    ['a sunburst, whose splits are within each other', 'sunburst', { nestBreakdowns: true }, `?it=${TRENDS}&nb=1`],
    [
      'the hours of a week, which are a question of their own',
      'weekday-hour',
      { insightType: WEEKDAY_HOUR },
      `?it=${WEEKDAY_HOUR}`,
    ],
  ] as const)('is not written where the rest says it: %s', (_, view, more, search) => {
    expect(written({ view }, more)).toBe(search)
    expect(readFilterQueryParams(search).look.view).toBe(view)
  })

  it.each([
    ['that no chart has', TRENDS, 'candles'],
    ['that sessions lack', SESSION_STATS, 'weekday-hour'],
  ])('is a line in place of one %s, and the page says so', (_, insightType, view) => {
    expect(readFilterQueryParams(`?it=${insightType}&vw=${view}`)).toMatchObject({
      look: PLAIN_LOOK,
      parseWarning: 'Could not restore view from URL',
    })
  })

  it('is read for a chart that opens as a trend without saying so', () => {
    expect(readFilterQueryParams('?vw=area', { defaultInsightType: TRENDS }).look.view).toBe('area')
  })
})

describe('the rest of a look in its address', () => {
  it('has how a funnel shows its times', () => {
    const look = { funnelView: 'timing', timingPlot: 'box' } as const
    const search = written(look, { insightType: FUNNEL })
    expect(search).toBe(`?it=${FUNNEL}&fv=timing&fl=box`)
    expect(readFilterQueryParams(search).look).toEqual({ ...PLAIN_LOOK, ...look })
  })

  it('has whether the timeline of notes is open', () => {
    const search = written({ timelineOpen: true })
    expect(search).toBe(`?it=${TRENDS}&tl=1`)
    expect(readFilterQueryParams(search).look).toEqual({ ...PLAIN_LOOK, timelineOpen: true })
  })

  it.each(['fv=sideways', 'fl=pie', 'tl=yes', 'tl=0', 'vw=', 'vo='])('is plain at %s', param => {
    const plain = { look: PLAIN_LOOK, parseWarning: null }
    expect(readFilterQueryParams(`?it=${FUNNEL}&fo=1&${param}`)).toMatchObject(plain)
    expect(readFilterQueryParams(`?it=${TRENDS}&${param}`)).toMatchObject(plain)
  })
})

describe('what a chart has of a look', () => {
  const EVERYTHING: Look = {
    view: 'bar-stacked',
    options: options({ ...GOOD, hideLegend: true, legendPosition: 2, hidePieLabels: true, hideSparkline: true }),
    funnelView: 'timing',
    timingPlot: 'box',
    timelineOpen: true,
  }
  const FORMAT = ['decimals', 'prefix', 'suffix', 'yAxisFormat']
  const OVER_TIME = ['goalLines', 'trendLine']
  const TREND = Object.keys(GOOD).sort()
  const NOTHING = { view: 'line', options: [], funnelView: 'conversion', timingPlot: 'violin', timelineOpen: false }
  const IN_BARS = { ...NOTHING, view: 'bar-stacked', options: TREND, timelineOpen: true }
  const TIMES = { ...NOTHING, funnelView: 'timing', timingPlot: 'box' }

  it.each([
    ['a trend', TRENDS, false, IN_BARS],
    ['sessions', SESSION_STATS, false, IN_BARS],
    // A view of a trend, which has the rest again once another view is picked.
    ['the hours of a week', WEEKDAY_HOUR, false, IN_BARS],
    ['a funnel', FUNNEL, false, TIMES],
    ['a funnel over time', FUNNEL, true, { ...TIMES, options: OVER_TIME, timelineOpen: true }],
    ['who is new and who is lost', NEW_AND_LOST, false, { ...NOTHING, timelineOpen: true }],
    ['how often', HOW_OFTEN, false, { ...NOTHING, options: FORMAT }],
    ['a ranking', TOP_K, false, { ...NOTHING, options: FORMAT }],
    ['a map', MAP, false, { ...NOTHING, options: FORMAT }],
    ['retention', RETENTION, false, NOTHING],
    ['a user flow', USER_FLOW, false, NOTHING],
  ])('is what it can draw, for %s', (_, insightType, includePoints, expected) => {
    const chart = { insightType, includePoints }
    const look = lookOf(chart, EVERYTHING)
    expect({ ...look, options: Object.keys(look.options ? asJson(look.options) : {}).sort() }).toEqual(expected)
    // Its address has that and no more.
    expect(written(EVERYTHING, chart)).toBe(written(look, chart))
  })
})

describe('what the numbers of a chart are of', () => {
  const { SUM, TOTAL, PERCENTILE } = AggregationType
  type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
  const spec = (init: Spec) => create(InsightQuerySpecSchema, { insightType: TRENDS, ...init })
  const row = (kind: string, more: object = {}) => ({ event: { kind }, aggregation: TOTAL, ...more })
  const AMOUNT = { aggregation: SUM, aggregationProperty: 'amount' }
  const REVENUE = { events: [row('purchase', AMOUNT)] }
  const filters = [{ property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }]
  const ratio = (expression: string) => ({
    events: [row('purchase', { ...AMOUNT, hidden: true }), row('signup', { hidden: true })],
    formulas: [{ expression, name: '' }],
  })
  const ranked = (metricProperty: string, dimension = TopKQuery_Dimension.PROPERTY) => ({
    insightType: TOP_K,
    topK: { scope: { kind: 'purchase' }, dimension, metric: SUM, metricProperty },
  })
  const sessions = (metric: SessionMetric) => ({ session: { metric, scope: { kind: '' } } })
  const stays = (opened: Spec, now: Spec) => isMeasuredAs(spec(now), measuresOf(spec(opened)))

  it.each<[string, Spec, Spec]>([
    ['its splits', REVENUE, { ...REVENUE, breakdowns: [{ property: '$os' }] }],
    [
      "its event's filters",
      REVENUE,
      { events: [row('purchase', { ...AMOUNT, event: { kind: 'purchase', filters } })] },
    ],
    ['one event fewer', { events: [...REVENUE.events, row('signup')] }, REVENUE],
    ['its weekdays and hours', REVENUE, { ...REVENUE, insightType: WEEKDAY_HOUR }],
    ['the name of a formula', ratio('A / B'), { ...ratio('A / B'), formulas: [{ expression: 'A / B', name: 'Each' }] }],
    ['what a ranking ranks', ranked('amount'), ranked('amount', TopKQuery_Dimension.EVENT_KIND)],
  ])('is the same whatever %s', (_, opened, now) => {
    expect(stays(opened, now)).toBe(true)
  })

  it.each<[string, Spec, Spec]>([
    ['another event', REVENUE, { events: [row('refund', AMOUNT)] }],
    ['one more event', REVENUE, { events: [...REVENUE.events, row('signup')] }],
    ['another measure', REVENUE, { events: [row('purchase')] }],
    ['another property', REVENUE, { events: [row('purchase', { ...AMOUNT, aggregationProperty: 'seconds' })] }],
    [
      'another percentile',
      { events: [row('purchase', { ...AMOUNT, aggregation: PERCENTILE, percentile: 50 })] },
      { events: [row('purchase', { ...AMOUNT, aggregation: PERCENTILE, percentile: 90 })] },
    ],
    ['another formula', ratio('A / B'), ratio('A * B')],
    [
      'another event in a formula',
      ratio('A / B'),
      { ...ratio('A / B'), events: [row('refund', AMOUNT), row('signup')] },
    ],
    ['the events of a formula', ratio('A / B'), REVENUE],
    ['another number of a ranking', ranked('amount'), ranked('seconds')],
    ['another number of sessions', sessions(SessionMetric.SESSIONS), sessions(SessionMetric.BOUNCE_RATE)],
    ['sessions', { events: [row('')] }, sessions(SessionMetric.SESSIONS)],
  ])('is not the same with %s', (_, opened, now) => {
    expect(stays(opened, now)).toBe(false)
  })
})
