import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilterSchema, FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  VisualizationOptions_YAxisFormat as Format,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { insightsSearchFromSpec } from '@/lib/insights-link'
import { asks, opened } from '@/test/insights-address'
import { buildInsightSpec, getInsightEditorDefaults, parseSpec } from '../dashboards/query'
import { formatTrafficStatValue, type TrafficStatId } from '../overview/traffic-queries'
import { cookielessAffectsQuery } from './cookieless'
import { rowsFor } from './event-rows'
import { createFormula } from './formula-state'
import { DEFAULT_MAP } from './map'
import { sessionFormat, sessionMeasures } from './sessions'
import { DEFAULT_TOP_K } from './top-k'
import { formatValue, tileValueFormat } from './value-format'

const { TRENDS, SESSION_STATS, FUNNEL } = InsightType
const { SESSIONS, AVG_DURATION, BOUNCE_RATE, AVG_EVENTS_PER_SESSION, ENTRY } = SessionMetric

const inGoa: ActiveFilter = {
  kind: 'single',
  property: '$region',
  source: PropertySource.AUTO,
  operator: FilterOperator.EQUALS,
  value: 'Goa',
}

const defaults = getInsightEditorDefaults()
const built = (entries: EventFilterEntry[], over: Partial<Parameters<typeof buildInsightSpec>[0]> = {}) =>
  buildInsightSpec({ ...defaults, insightType: SESSION_STATS, entries, ...over })

type Asked = { scope?: MessageInitShape<typeof EventFilterSchema>; breakdowns?: string[] }

const inSession = (metric: SessionMetric, { scope = { kind: 'page_view' }, breakdowns = [] }: Asked = {}) =>
  create(InsightQuerySpecSchema, {
    insightType: TRENDS,
    session: { metric, scope },
    breakdowns: breakdowns.map(property => ({ property })),
    breakdownLimit: breakdowns.length > 0 ? 25 : 0,
    filterGroupsOperator: LogicalOperator.AND,
    includeCookieless: true,
  })

describe('what a chart of sessions asks for', () => {
  it.each([
    ['how many there were', undefined, SESSIONS],
    ['how many there were, once picked', SESSIONS, SESSIONS],
    ['how long they took', AVG_DURATION, AVG_DURATION],
    ['how many bounced', BOUNCE_RATE, BOUNCE_RATE],
    ['how much happened in them', AVG_EVENTS_PER_SESSION, AVG_EVENTS_PER_SESSION],
  ])('is a trend of %s', (_, sessionMetric, metric) => {
    expect(asks(built([createEntry('page_view', { sessionMetric })]))).toEqual(asks(inSession(metric)))
  })

  it('takes any event, by its filters or by none', () => {
    expect(asks(built([createEntry('', { filters: [inGoa] })])).session.scope).toEqual({
      filters: [
        { property: '$region', operator: 'FILTER_OPERATOR_EQUALS', value: 'Goa', source: 'PROPERTY_SOURCE_AUTO' },
      ],
    })
    for (const rows of [[createEntry('')], []]) {
      const { insightType, session, events } = built(rows)
      expect({ insightType, metric: session?.metric, kind: session?.scope?.kind, events }).toEqual({
        insightType: TRENDS,
        metric: SESSIONS,
        kind: '',
        events: [],
      })
    }
  })

  // The server refuses each of these beside a session.
  it('leaves behind what a trend had: its measure, its second event and its formulas', () => {
    const rows = [
      createEntry('page_view', { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }),
      createEntry('sign_up'),
    ]
    const formulas = [createFormula('A / B', 'Rate')]
    expect(asks(built(rowsFor(SESSION_STATS, rows), { formulas }))).toEqual(asks(inSession(SESSIONS)))
  })

  it('keeps the breakdown and the filters of the whole chart', () => {
    const asked = built([createEntry('page_view')], {
      breakdowns: ['$browser'],
      propFilters: [inGoa],
      includeBots: true,
    })
    expect(asked.breakdowns.map(({ property }) => property)).toEqual(['$browser'])
    expect(asked.breakdownLimit).toBe(25)
    expect(asked.filterGroups[0].filters[0].value).toBe('Goa')
    expect(asked.includeBots).toBe(true)
  })

  // The server counts them all the same, and the Overview's query says so.
  it('counts visitors without cookies, whatever the switch of another chart says', () => {
    const rows = [createEntry('page_view', { aggregation: AggregationType.UNIQUE_USERS })]
    expect(built(rows, { includeCookieless: false }).includeCookieless).toBe(true)
    const switched = (insightType: InsightType) =>
      cookielessAffectsQuery({ insightType, entries: rows, topK: DEFAULT_TOP_K, map: DEFAULT_MAP })
    expect([switched(TRENDS), switched(SESSION_STATS)]).toEqual([true, false])
  })
})

describe('the row of a chart of sessions', () => {
  it('is there without an event, and keeps its measure', () => {
    const [row, ...more] = rowsFor(SESSION_STATS, [])
    expect([row.kind, row.filters, more]).toEqual(['', [], []])
    const measured = [createEntry('', { sessionMetric: BOUNCE_RATE })]
    expect(rowsFor(SESSION_STATS, measured)).toBe(measured)
  })

  it('is the first event of the chart before it', () => {
    const [visit, signUp] = [createEntry('page_view'), createEntry('sign_up')]
    expect(rowsFor(SESSION_STATS, [visit, signUp])).toEqual([visit])
    expect(rowsFor(SESSION_STATS, [createEntry(''), signUp])).toEqual([signUp])
  })

  it('keeps Any event in Trends and requires a named event in a funnel', () => {
    const any = createEntry('', { sessionMetric: BOUNCE_RATE })
    const trends = rowsFor(TRENDS, [any], SESSION_STATS)
    expect(trends).toEqual([any])
    const { events, session } = built(trends, { insightType: TRENDS })
    expect(events).toMatchObject([{ event: { kind: '', filters: [] }, aggregation: AggregationType.TOTAL }])
    expect(session).toBeUndefined()
    expect(rowsFor(FUNNEL, [any], SESSION_STATS)).toEqual([])
    const visit = createEntry('page_view', { sessionMetric: BOUNCE_RATE })
    expect(rowsFor(FUNNEL, [visit], SESSION_STATS)).toEqual([visit])
  })

  // A retention's own row would come back as one that adds up.
  it('is never the event that a retention adds up', () => {
    const paid = createEntry('purchase', { retentionMeasure: RetentionMeasure.PER_PERSON })
    expect(rowsFor(SESSION_STATS, [createEntry(''), paid])).toEqual([paid])
  })
})

describe('a chart of sessions, opened again', () => {
  const RANGE = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-07T23:59:59.999Z') }
  const again: [string, InsightQuerySpec][] = [
    ['of one event', inSession(BOUNCE_RATE)],
    ['of any event with a filter', inSession(AVG_DURATION, { scope: { filters: toProtoFilters([inGoa]) } })],
    ['of any event', inSession(AVG_EVENTS_PER_SESSION, { scope: {} })],
    ['split', inSession(SESSIONS, { breakdowns: ['$browser'] })],
  ]

  it.each(again)('asks the same from a tile, %s', (_, saved) => {
    const { eventEntries, ...state } = parseSpec(saved)
    expect(state.insightType).toBe(SESSION_STATS)
    const { breakdownLimit } = saved
    const kept = { breakdownLimit, conversionWindow: undefined, savedGroups: undefined }
    expect(asks(buildInsightSpec({ ...state, ...kept, entries: eventEntries }))).toEqual(asks(saved))
  })

  it.each(again)('asks the same from its address, %s', (_, saved) => {
    const { spec: asked } = opened(insightsSearchFromSpec(saved, RANGE, Granularity.DAY))
    expect(asks(asked)).toEqual(asks(saved))
  })

  // An address is written by hand or by an app that is newer.
  it('counts sessions for a measure it does not know', () => {
    const search = new URLSearchParams({
      it: String(SESSION_STATS),
      ef: JSON.stringify([{ kind: 'page_view', filters: [], sessionMetric: 99 }]),
    })
    expect(opened(search.toString()).spec.session?.metric).toBe(SESSIONS)
  })

  // Neither the app nor an assistant makes such a tile, but opening one mustn't turn it into another.
  it('keeps a measure that the menu lacks', () => {
    const { eventEntries, ...state } = parseSpec(inSession(ENTRY, { breakdowns: ['$pathname'] }))
    const kept = { breakdownLimit: 0, conversionWindow: undefined, savedGroups: undefined }
    expect(buildInsightSpec({ ...state, ...kept, entries: eventEntries }).session?.metric).toBe(ENTRY)
  })
})

describe('how a chart of sessions prints', () => {
  const STATS: [TrafficStatId, SessionMetric][] = [
    ['avgDuration', AVG_DURATION],
    ['bounceRate', BOUNCE_RATE],
    ['pagesPerSession', AVG_EVENTS_PER_SESSION],
  ]
  const printed = (metric: SessionMetric, value: number) =>
    formatValue(value, sessionFormat(inSession(metric)), 'short')

  it.each(STATS)('is as the Overview does, to the last digit: %s', (id, metric) => {
    const shares = [40, 80, 200, 2000].flatMap(all => Array.from({ length: all }, (_, some) => (some / all) * 100))
    const lengths = [0.4, 59.6, 90, 3599.6, 3600, 3661, 3690, 7199, 86_399, 86_400, 91_000, 363_540]
    const values = metric === AVG_DURATION ? lengths : [...shares, 1.15, 2.25, 100]
    const differ = values.filter(
      value => printed(metric, value).replace(/\.0$/, '') !== formatTrafficStatValue(id, value),
    )
    expect(differ).toEqual([])
  })

  it('has one decimal in every number of a kind', () => {
    expect([2, 2.04, 2.25].map(value => printed(AVG_EVENTS_PER_SESSION, value))).toEqual(['2.0', '2.0', '2.3'])
    expect([18.94, 20].map(value => printed(BOUNCE_RATE, value))).toEqual(['18.9%', '20.0%'])
  })

  it("is by the tile's own unit, once it has one", () => {
    const bounced = inSession(BOUNCE_RATE)
    const tile = (init: MessageInitShape<typeof VisualizationOptionsSchema>) =>
      sessionFormat(bounced, tileValueFormat(create(VisualizationOptionsSchema, init)))
    expect(formatValue(18.94, tile({ hideSparkline: true }), 'full')).toBe('18.9%')
    expect(formatValue(18.94, tile({ yAxisFormat: Format.NUMBER, suffix: ' of 100' }), 'full')).toBe('18.94 of 100')
    // Text around the number is no unit.
    expect(formatValue(18.94, tile({ prefix: '~', suffix: ' out' }), 'full')).toBe('~18.9% out')
  })

  // A copy of a message leaves out what nobody set, and every edit of a tile's settings makes one.
  it('keeps its unit when the settings are edited', () => {
    const edited = { ...create(VisualizationOptionsSchema), goalLines: [] }
    expect(formatValue(18.94, sessionFormat(inSession(BOUNCE_RATE), tileValueFormat(edited)), 'full')).toBe('18.9%')
  })

  it('leaves every other chart as it was', () => {
    const trend = create(InsightQuerySpecSchema, { insightType: TRENDS, events: [{ event: { kind: 'page_view' } }] })
    expect(sessionFormat(trend, undefined)).toBeUndefined()
    const own = tileValueFormat(create(VisualizationOptionsSchema, { suffix: ' in all' }))
    expect(sessionFormat(trend, own)).toBe(own)
    expect(sessionFormat(inSession(SESSIONS), undefined)).toBeUndefined()
  })

  it('names its measures', () => {
    expect(sessionMeasures()).toEqual([
      { label: 'Sessions', value: SESSIONS },
      { label: 'Session duration', value: AVG_DURATION },
      { label: 'Bounce rate', value: BOUNCE_RATE },
      { label: 'Events per session', value: AVG_EVENTS_PER_SESSION },
    ])
  })
})
