import { create, isFieldSet, type MessageInitShape } from '@bufbuild/protobuf'
import { DurationSchema } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type DashboardTile,
  DashboardTileSchema,
  InsightTileContentSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry } from '@/hooks/use-event-filters'
import type { Saved } from '@/lib/saved-events'
import { validator } from '@/network/validator'
import { asks } from '@/test/insights-address'
import { DAY_RANGES, FIRST_TIME_EVER, ON_OR_AFTER, RETURN_BY_CAMPAIGN, ROLLING_DAYS } from '@/test/retention-answers'
import { READ_BY_AI, READ_BY_AI_KIND, SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { INSIGHT_TYPE_VALUES } from '../insights/constants'
import { parseSpecRetention } from '../insights/retention-options'
import { DEFAULT_USER_FLOW_CONFIG } from '../insights/user-flow'
import { buildInsightSpec, getInsightEditorDefaults, parseSpec, sameApartFrom } from './query'

const build = (
  insightType: InsightType,
  includeCookieless: boolean,
  includeBots = false,
  kind = 'page_view',
  saved?: Saved,
) =>
  buildInsightSpec({
    insightType,
    entries: [createEntry(kind, { aggregation: AggregationType.UNIQUE_USERS })],
    formulas: [],
    propFilters: [],
    breakdowns: [],
    breakdownStep: undefined,
    userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
    retention: parseSpecRetention(),
    includeCookieless,
    includeBots,
    saved,
    includeUsualRange: false,
    breakdownLimit: 0,
    conversionWindow: undefined,
    sameProperties: [],
    includePoints: false,
    savedGroups: undefined,
  })

const tileWith = (includeCookieless: boolean) =>
  create(DashboardTileSchema, {
    content: {
      case: 'insight',
      value: create(InsightTileContentSchema, {
        spec: { insightType: InsightType.TRENDS, includeCookieless },
      }),
    },
  }) as DashboardTile

describe('buildInsightSpec cookieless opt-in', () => {
  // Four return sites, and the branch a tile takes is its insight type, so a flag wired into only
  // the trends one is invisible until someone saves a funnel.
  it('rides on every insight type the editor can build', () => {
    for (const insightType of [InsightType.TRENDS, InsightType.FUNNEL, InsightType.TOP_K, InsightType.MAP]) {
      expect(build(insightType, true).includeCookieless).toBe(true)
      expect(build(insightType, false).includeCookieless).toBe(false)
    }
    expect(build(InsightType.USER_FLOW, true).includeCookieless).toBe(true)
  })
})

describe('buildInsightSpec bots', () => {
  it('keeps the editor choice on every insight type', () => {
    for (const insightType of [InsightType.TRENDS, InsightType.FUNNEL, InsightType.TOP_K, InsightType.MAP]) {
      expect(build(insightType, false, true).includeBots).toBe(true)
      expect(build(insightType, false, false).includeBots).toBe(false)
    }
  })

  // A tile on crawler requests reads nothing with bots excluded, whichever slot the event sits in.
  it('includes bots for a crawler_request tile even with the chip off', () => {
    for (const insightType of [InsightType.TRENDS, InsightType.FUNNEL, InsightType.TOP_K, InsightType.MAP]) {
      expect(build(insightType, false, false, 'crawler_request').includeBots).toBe(true)
    }
  })

  it('includes bots for a saved event that only they do, once it is known', () => {
    const saved = [READ_BY_AI, SIGNED_UP]
    const botsOf = (kind: string, known: Saved) => build(InsightType.TRENDS, false, false, kind, known).includeBots
    expect(botsOf(READ_BY_AI_KIND, saved)).toBe(true)
    expect(botsOf(READ_BY_AI_KIND, null)).toBe(false)
    expect(botsOf(SIGNED_UP_KIND, saved)).toBe(false)
  })
})

describe('buildInsightSpec funnel options', () => {
  it('sends what is kept of a funnel only with a funnel', () => {
    const spec = (insightType: InsightType, includePoints = false, steps = ['signup', 'purchase']) =>
      buildInsightSpec({
        insightType,
        entries: steps.map(kind => createEntry(kind)),
        formulas: [],
        propFilters: [],
        breakdowns: [],
        breakdownStep: undefined,
        userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
        retention: parseSpecRetention(),
        includeCookieless: false,
        includeBots: false,
        includeUsualRange: false,
        breakdownLimit: 0,
        conversionWindow: create(DurationSchema, { seconds: 3600n }),
        includeStepTiming: true,
        sameProperties: ['attempt_id'],
        includePoints,
        savedGroups: undefined,
      })
    expect(spec(InsightType.FUNNEL)).toMatchObject({
      conversionWindow: { seconds: 3600n },
      includeStepTiming: true,
      sameProperties: ['attempt_id'],
      includePoints: false,
    })
    // Over time it shows no times between the steps, and those cost a query of their own.
    expect(spec(InsightType.FUNNEL, true)).toMatchObject({ includePoints: true, includeStepTiming: false })
    expect(spec(InsightType.FUNNEL, true, ['signup'])).toMatchObject({ includePoints: false, includeStepTiming: true })
    const trends = spec(InsightType.TRENDS, true)
    expect(trends).toMatchObject({ includeStepTiming: false, sameProperties: [], includePoints: false })
    expect(trends.conversionWindow).toBeUndefined()
  })
})

describe('getInsightEditorDefaults cookieless opt-in', () => {
  // The editor rebuilds the whole spec from its own state on every change, so a flag it fails to
  // seed is not merely unshown: reopening the tile and touching anything strips it.
  it('round-trips a saved tile through the editor state', () => {
    expect(getInsightEditorDefaults(tileWith(true)).includeCookieless).toBe(true)
    expect(getInsightEditorDefaults(tileWith(false)).includeCookieless).toBe(false)
  })

  // A tile saved before the field existed reads as excluded, which is what it was rendering.
  it('defaults a new tile to excluded', () => {
    expect(getInsightEditorDefaults(undefined).includeCookieless).toBe(false)
  })
})

describe('getInsightEditorDefaults bots', () => {
  const tileOn = (kind: string, includeBots: boolean) =>
    create(DashboardTileSchema, {
      content: {
        case: 'insight',
        value: create(InsightTileContentSchema, { spec: build(InsightType.TRENDS, false, includeBots, kind) }),
      },
    }) as DashboardTile

  it('round-trips the choice on an ordinary tile', () => {
    expect(getInsightEditorDefaults(tileOn('page_view', true)).includeBots).toBe(true)
    expect(getInsightEditorDefaults(tileOn('page_view', false)).includeBots).toBe(false)
  })

  // A crawler tile saves bots as included whatever the chip said, so editing it into a people query
  // must not keep them.
  it('does not read a crawler tile saved flag as the choice', () => {
    expect(getInsightEditorDefaults(tileOn('crawler_request', false)).includeBots).toBe(false)
  })

  it('does not read that of a saved event that needs them as the choice, once it is known', () => {
    const chosen = (kind: string, saved: Saved) => parseSpec(build(InsightType.TRENDS, false, true, kind), saved)
    const saved = [READ_BY_AI, SIGNED_UP]
    expect(chosen(READ_BY_AI_KIND, saved).includeBots).toBe(false)
    expect(chosen(READ_BY_AI_KIND, null).includeBots).toBe(true)
    expect(chosen(SIGNED_UP_KIND, saved).includeBots).toBe(true)
  })
})

describe('buildInsightSpec formulas', () => {
  const spec = (insightType: InsightType, ...expressions: string[]) =>
    buildInsightSpec({
      insightType,
      entries: [createEntry('visit', { hidden: true }), createEntry('signup', { hidden: true })],
      formulas: expressions.map(expression => ({ expression, name: '' })),
      propFilters: [],
      breakdowns: [],
      breakdownStep: undefined,
      userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
      retention: parseSpecRetention(),
      includeCookieless: false,
      includeBots: false,
      includeUsualRange: false,
      breakdownLimit: 0,
      conversionWindow: undefined,
      sameProperties: [],
      includePoints: false,
      savedGroups: undefined,
    })
  const hidden = (built: ReturnType<typeof spec>) => built.events.map(entry => entry.hidden)

  // The server refuses a hidden event with no formula, and a formula off trends.
  it('keeps the written formulas of a trend, and hides events only beside one', () => {
    expect(spec(InsightType.TRENDS, ' B / A ', '').formulas.map(formula => formula.expression)).toEqual(['B / A'])
    expect(hidden(spec(InsightType.TRENDS, 'B / A'))).toEqual([true, true])
    expect(hidden(spec(InsightType.TRENDS, ' '))).toEqual([false, false])
    expect(spec(InsightType.FUNNEL, 'B / A').formulas).toEqual([])
    expect(hidden(spec(InsightType.FUNNEL, 'B / A'))).toEqual([false, false])
  })
})

describe('a saved row of any event', () => {
  const saved = (insightType: InsightType, ...combined: boolean[]) =>
    create(InsightQuerySpecSchema, {
      insightType,
      events: combined.map(combineKinds => ({ event: {}, aggregation: AggregationType.TOTAL, combineKinds })),
      filterGroupsOperator: LogicalOperator.AND,
    })
  const editorOn = (spec: ReturnType<typeof saved>) =>
    getInsightEditorDefaults(create(DashboardTileSchema, { content: { case: 'insight', value: { spec } } }))

  // An assistant can save one that has a line for each kind of event.
  it('keeps its one line, or its line for each kind, through the editor', () => {
    const spec = saved(InsightType.TRENDS, true, false)
    const { eventEntries, ...state } = editorOn(spec)
    expect(asks(buildInsightSpec({ ...state, entries: eventEntries }))).toEqual(asks(spec))
  })

  it('has one line once a chart by weekday and hour becomes a trend', () => {
    const { eventEntries, ...state } = editorOn(saved(InsightType.WEEKDAY_HOUR, false))
    const trend = buildInsightSpec({ ...state, insightType: InsightType.TRENDS, entries: eventEntries })
    expect(trend.events).toMatchObject([{ combineKinds: true }])
  })
})

describe('the usual range of a saved chart', () => {
  const { TRENDS, SESSION_STATS } = InsightType
  const row = (kind: string, hidden = false) => ({ event: { kind }, aggregation: AggregationType.TOTAL, hidden })
  const saved = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
    create(InsightQuerySpecSchema, {
      insightType: TRENDS,
      filterGroupsOperator: LogicalOperator.AND,
      includeUsualRange: true,
      ...spec,
    })
  const editorOn = (spec: InsightQuerySpec) => {
    const tile = create(DashboardTileSchema, { content: { case: 'insight', value: { spec } } })
    const { eventEntries: entries, ...state } = getInsightEditorDefaults(tile)
    return { ...state, entries }
  }

  it.each([
    ['an event', saved({ events: [row('page_view')] })],
    ['sessions', saved({ session: { metric: SessionMetric.SESSIONS, scope: {} }, includeCookieless: true })],
    [
      'a formula',
      saved({ events: [row('page_view', true), row('signup', true)], formulas: [{ expression: 'B / A' }] }),
    ],
  ])('stays through the editor: %s', (_, spec) => {
    expect(asks(buildInsightSpec(editorOn(spec)))).toEqual(asks(spec))
  })

  it('goes with a second event or a breakdown, which the server would refuse beside it', () => {
    const state = editorOn(saved({ events: [row('page_view')] }))
    const twoEvents = buildInsightSpec({ ...state, entries: [...state.entries, createEntry('signup')] })
    const split = buildInsightSpec({ ...state, breakdowns: ['$country'] })
    expect([twoEvents, split].map(spec => spec.includeUsualRange)).toEqual([false, false])
  })

  it('is asked for by trends and sessions alone', () => {
    const state = editorOn(saved({ events: [row('page_view')] }))
    const asking = INSIGHT_TYPE_VALUES.filter(
      insightType => buildInsightSpec({ ...state, insightType }).includeUsualRange,
    )
    expect(asking).toEqual([TRENDS, SESSION_STATS])
  })
})

describe('buildInsightSpec retention', () => {
  const { PER_PERSON, PER_CONVERTED_PERSON, TOTAL: IN_TOTAL } = RetentionMeasure
  const purchase = { aggregation: AggregationType.SUM, aggregationProperty: 'amount' }
  const build = (retentionMeasure?: RetentionMeasure, [first, second] = ['signup', 'purchase']) =>
    buildInsightSpec({
      insightType: InsightType.RETENTION,
      entries: [createEntry(first), createEntry(second, { ...purchase, retentionMeasure })],
      formulas: [{ expression: 'B / A', name: '' }],
      propFilters: [],
      breakdowns: ['plan'],
      breakdownStep: undefined,
      userFlowConfig: DEFAULT_USER_FLOW_CONFIG,
      retention: parseSpecRetention(),
      includeCookieless: false,
      includeBots: false,
      includeUsualRange: false,
      breakdownLimit: 0,
      conversionWindow: create(DurationSchema, { seconds: 3600n }),
      sameProperties: [],
      includePoints: false,
      savedGroups: undefined,
    })
  const built = build(PER_PERSON)
  const openedOn = (spec: typeof built) =>
    getInsightEditorDefaults(create(DashboardTileSchema, { content: { case: 'insight', value: { spec } } }))

  it('counts the first event and adds up the second, as the server asks', () => {
    expect(built.events.map(entry => [entry.event?.kind, entry.aggregation, entry.aggregationProperty])).toEqual([
      ['signup', AggregationType.TOTAL, ''],
      ['purchase', AggregationType.SUM, 'amount'],
    ])
    expect(built.breakdowns.map(({ property }) => property)).toEqual(['plan'])
    expect(validator.validate(InsightQuerySpecSchema, built).kind).toBe('valid')
  })

  // A kind the editor doesn't know opens as a trend, and the next edit saves it as one.
  it('opens in the editor as it was saved', () => {
    const { insightType, eventEntries, breakdowns } = openedOn(built)
    expect(insightType).toBe(InsightType.RETENTION)
    expect(eventEntries.map(entry => [entry.kind, entry.aggregation, entry.aggregationProperty])).toEqual([
      ['signup', AggregationType.TOTAL, ''],
      ['purchase', AggregationType.SUM, 'amount'],
    ])
    expect(breakdowns).toEqual(['plan'])
  })

  // Written alone, the other row couldn't say whether it comes first or second.
  it.each([
    ['', 'purchase'],
    ['signup', ''],
    ['', ''],
  ])('opens a draft as it was left, with “%s”, then “%s”', (...kinds) => {
    const { eventEntries } = openedOn(build(PER_PERSON, kinds))
    expect(eventEntries.map(({ kind, retentionMeasure }) => [kind, retentionMeasure])).toEqual([
      [kinds[0], undefined],
      [kinds[1], PER_PERSON],
    ])
  })

  it('leaves a row without an event out of who came back', () => {
    expect(build(undefined, ['signup', '']).events.map(({ event }) => event?.kind)).toEqual(['signup'])
  })

  it('keeps how the second event is added up, and opens with that', () => {
    for (const measure of [PER_PERSON, PER_CONVERTED_PERSON, IN_TOTAL]) {
      const spec = build(measure)
      expect(spec.retentionMeasure).toBe(measure)
      expect(validator.validate(InsightQuerySpecSchema, spec).kind).toBe('valid')
      expect(openedOn(spec).eventEntries.map(entry => entry.retentionMeasure)).toEqual([undefined, measure])
    }
  })

  it('keeps who came back then or later, with one event as with two', () => {
    for (const events of [ON_OR_AFTER.spec.events, ON_OR_AFTER.spec.events.slice(0, 1)]) {
      const saved = create(InsightQuerySpecSchema, {
        ...ON_OR_AFTER.spec,
        events,
        filterGroupsOperator: LogicalOperator.AND,
      })
      expect(validator.validate(InsightQuerySpecSchema, saved).kind).toBe('valid')
      const { eventEntries, ...state } = openedOn(saved)
      expect(asks(buildInsightSpec({ ...state, entries: eventEntries }))).toEqual(asks(saved))
    }
  })

  it.each([
    ['that people start the first time ever', FIRST_TIME_EVER],
    ['24-hour days', ROLLING_DAYS],
    ['ranges of days', DAY_RANGES],
  ])('keeps %s, for who came back', (_, { spec }) => {
    const saved = create(InsightQuerySpecSchema, { ...spec, filterGroupsOperator: LogicalOperator.AND })
    expect(validator.validate(InsightQuerySpecSchema, saved).kind).toBe('valid')
    const { eventEntries, ...state } = openedOn(saved)
    expect(asks(buildInsightSpec({ ...state, entries: eventEntries }))).toEqual(asks(saved))
  })

  // Saved without the spend, the next edit would leave a tile that the server refuses.
  it('keeps the ad spend, and opens with it', () => {
    const saved = create(InsightQuerySpecSchema, {
      ...RETURN_BY_CAMPAIGN.spec,
      filterGroupsOperator: LogicalOperator.AND,
      breakdownLimit: 25,
      retentionJoin: RetentionJoin.FIRST_EVER,
    })
    expect(validator.validate(InsightQuerySpecSchema, saved).kind).toBe('valid')
    const { eventEntries, ...state } = openedOn(saved)
    expect(asks(buildInsightSpec({ ...state, entries: eventEntries }))).toEqual(asks(saved))
  })

  // As it did before it could add up, so that an edit of such a tile changes nothing else in it.
  it('counts both events and leaves the measure out, for who came back', () => {
    const cameBack = build()
    expect(cameBack.events.map(entry => [entry.aggregation, entry.aggregationProperty])).toEqual([
      [AggregationType.TOTAL, ''],
      [AggregationType.TOTAL, ''],
    ])
    expect(isFieldSet(cameBack, InsightQuerySpecSchema.field.retentionMeasure)).toBe(false)
    expect(openedOn(cameBack).eventEntries.map(entry => entry.retentionMeasure)).toEqual([undefined, undefined])
  })
})

it('tells what Pug found for a query from an edit', () => {
  const split = (breakdownStep?: number, property = 'payment_method', includeBots = false) =>
    create(InsightQuerySpecSchema, {
      insightType: InsightType.FUNNEL,
      breakdowns: [{ property }],
      breakdownStep,
      includeBots,
    })
  const [step, bots] = [{ breakdownStep: true }, { includeBots: true }]
  expect(sameApartFrom(step, split(4), split(3))).toBe(true)
  expect(sameApartFrom(step, split(4), split())).toBe(true)
  expect(sameApartFrom(step, split(4), split(3, 'cart_id'))).toBe(false)
  expect(sameApartFrom(step, split(4), split(4, 'payment_method', true))).toBe(false)
  expect(sameApartFrom(bots, split(4), split(4, 'payment_method', true))).toBe(true)
  expect(sameApartFrom(bots, split(4), split(3))).toBe(false)
  expect(sameApartFrom({ ...step, ...bots }, split(4), split(3, 'payment_method', true))).toBe(true)
})
