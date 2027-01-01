import { create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type Dashboard,
  DashboardSchema,
  DashboardsServiceUpsertRequestSchema,
  DashboardTileInputSchema,
  type DashboardTileSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  AggregationTypeSchema,
  type InsightQuerySpecSchema,
  InsightType,
  InsightTypeSchema,
  RetentionMeasure,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createEntry } from '@/hooks/use-event-filters'
import { validator } from '@/network/validator'
import { RETURN_ON_SPEND } from '@/test/retention-answers'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { sessionQuery } from '../insights/sessions'
import {
  buildUpsertRequest,
  tileMissingAggregationProperty,
  tileOverQueryLimit,
  tileWithInvalidFormula,
  unsavableTile,
} from './upsert-dashboard'

// The transport refuses an upsert that breaks this rule before sending it, so the save check has to flag exactly
// the drafts the rule refuses: a check that misses one sends a request that fails, and one that flags too many
// blocks a save that would have gone through. The properties are the two the editor can write, none or a schema
// name: a blank one is missing to the check, as it is to the panel's hint, while the rule takes it.
const RULE = 'event_query.property_required_for_numeric_agg'

// A complete event leads, so the check has to look past the first one.
const draftWith = (insightType: InsightType, aggregation: AggregationType, aggregationProperty: string) =>
  create(DashboardSchema, {
    id: 'd1',
    displayName: 'Revenue',
    tiles: [
      {
        id: 't1',
        displayName: 'Purchases',
        content: {
          case: 'insight',
          value: {
            spec: {
              insightType,
              events: [
                { event: { kind: 'signup' }, aggregation: AggregationType.TOTAL },
                { event: { kind: 'purchase' }, aggregation, aggregationProperty },
              ],
            },
          },
        },
      },
    ],
  })

const refusedByTheRule = (draft: Dashboard, rule = RULE) => {
  const result = validator.validate(DashboardsServiceUpsertRequestSchema, buildUpsertRequest(draft))
  return result.kind === 'invalid' && result.violations.some(violation => violation.ruleId === rule)
}

// Every aggregation the enum defines, so one added to the rule fails here until the check learns it. The rule
// holds every event, whatever the insight type, so the check can't stop at trends.
const TYPES = [InsightType.TRENDS, InsightType.FUNNEL, InsightType.RETENTION]
const cases = TYPES.flatMap(insightType =>
  AggregationTypeSchema.values.flatMap(({ number: aggregation, localName }) =>
    ['', 'amount'].map(property => ({
      name: `${InsightType[insightType]} ${localName} with property '${property}'`,
      draft: draftWith(insightType, aggregation, property),
    })),
  ),
)

describe('the save check', () => {
  it.each(cases)('agrees with the request validator on $name', ({ draft }) => {
    expect(tileMissingAggregationProperty(draft) !== undefined).toBe(refusedByTheRule(draft))
  })
})

// The server keeps the rest of it as it is stored. A tile of a kind this app doesn't know reaches it without content.
it.each([
  ["the server can't read", { case: 'unreadable' as const, value: {} }],
  ["this app can't read", { case: undefined }],
])('sends a tile %s back as unreadable, with its name and place', (_, content) => {
  const tile = { id: 't1', displayName: 'Orders', description: 'By month', position: { x: 0, y: 4, w: 36, h: 9 } }
  const request = buildUpsertRequest(
    create(DashboardSchema, {
      id: 'd1',
      displayName: 'Growth',
      tiles: [{ ...tile, content, viewMode: DashboardTileViewMode.LINE }],
    }),
  )
  expect(toJson(DashboardTileInputSchema, request.tiles[0])).toEqual({ ...tile, unreadable: {} })
  expect(validator.validate(DashboardsServiceUpsertRequestSchema, request).kind).toBe('valid')
})

describe('the check of a retention that adds up', () => {
  const { TOTAL, UNIQUE_USERS, SUM } = AggregationType
  const signUp = { event: { kind: 'signup' }, aggregation: TOTAL }
  const amount = { event: { kind: 'purchase' }, aggregation: SUM, aggregationProperty: 'amount' }
  const anyAmount = { ...amount, event: { filters: [{ property: 'paid', value: 'yes' }] } }
  const times = { event: { kind: 'purchase' }, aggregation: TOTAL }
  const people = { event: { kind: 'purchase' }, aggregation: UNIQUE_USERS }
  const draft = (...events: (typeof signUp | typeof amount | typeof anyAmount)[]) =>
    create(DashboardSchema, {
      id: 'd1',
      displayName: 'Revenue',
      tiles: [
        {
          id: 't1',
          displayName: 'Spend',
          content: {
            case: 'insight',
            value: {
              spec: { insightType: InsightType.RETENTION, retentionMeasure: RetentionMeasure.PER_PERSON, events },
            },
          },
        },
      ],
    })

  // What the editor writes while an event isn't picked: only the rows that have one.
  it.each([
    { name: 'no event', events: [], misses: true },
    { name: 'the first event alone', events: [signUp], misses: true },
    { name: 'the second one alone', events: [amount], misses: true },
    { name: 'a sum', events: [signUp, amount], misses: false },
    { name: 'a sum of what only a filter tells', events: [signUp, anyAmount], misses: false },
    { name: 'times', events: [signUp, times], misses: false },
    { name: 'a share', events: [signUp, people], misses: false },
  ])('agrees with the request validator on $name', ({ events, misses }) => {
    expect(refusedByTheRule(draft(...events), 'insight_query_spec.retention_adds_up_two_events')).toBe(misses)
    expect(unsavableTile(draft(...events))?.error).toBe(misses ? 'Pick both events in Spend' : undefined)
  })

  it('asks for the property of a sum once both are picked', () => {
    const unfinished = draft(signUp, { ...amount, aggregationProperty: '' })
    expect(unsavableTile(unfinished)?.error).toBe('Select a property for the aggregation in Spend')
  })
})

describe('the check of a sum divided by another event', () => {
  const draft = (retentionSpend?: Partial<typeof RETURN_ON_SPEND.spec.retentionSpend>) =>
    create(DashboardSchema, {
      id: 'd1',
      displayName: 'Ads',
      tiles: [
        {
          id: 't1',
          displayName: 'ROAS',
          content: { case: 'insight', value: { spec: { ...RETURN_ON_SPEND.spec, retentionSpend } } },
        },
      ],
    })
  const valid = (board: Dashboard) =>
    validator.validate(DashboardsServiceUpsertRequestSchema, buildUpsertRequest(board)).kind === 'valid'

  it.each([
    ['nothing to divide by', undefined, 'Pick the event to divide by in ROAS'],
    ['no event to divide by', { amountProperty: 'amount' }, 'Pick the event to divide by in ROAS'],
    ['no property to add up in it', { event: { kind: 'ad_spend' } }, 'Select a property for the aggregation in ROAS'],
    ['both', RETURN_ON_SPEND.spec.retentionSpend, undefined],
  ])('says what is missing with %s, as the request validator refuses it', (_, spend, error) => {
    expect(unsavableTile(draft(spend))?.error).toBe(error)
    expect(valid(draft(spend))).toBe(!error)
  })
})

describe('the check of an unfinished tile', () => {
  const { TOTAL, SUM, AVG } = AggregationType
  const { UNSPECIFIED, TOP_K, MAP, USER_FLOW, SESSION_STATS, USUAL_RANGE } = InsightType
  const draft = (content: MessageInitShape<typeof DashboardTileSchema>['content']) =>
    create(DashboardSchema, { id: 'd1', displayName: 'Shop', tiles: [{ id: 't1', displayName: 'Sales', content }] })
  const text = (body: string) => draft({ case: 'markdown', value: { body } })
  const chart = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) => draft({ case: 'insight', value: { spec } })
  const valid = (board: Dashboard) =>
    validator.validate(DashboardsServiceUpsertRequestSchema, buildUpsertRequest(board)).kind === 'valid'

  // What the editor writes for a type besides its events.
  const topK = { dimension: TopKQuery_Dimension.EVENT_KIND, metric: TOTAL, limit: 10 }
  const map = { metric: TOTAL }
  const userFlow = { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND }
  const written: Partial<Record<InsightType, MessageInitShape<typeof InsightQuerySpecSchema>>> = {
    [TOP_K]: { topK },
    [MAP]: { map },
    [USER_FLOW]: { userFlow },
  }
  // The server takes none of these in a tile, whatever is in it.
  const never: number[] = [UNSPECIFIED, SESSION_STATS, USUAL_RANGE]
  const types = InsightTypeSchema.values.filter(({ number }) => !never.includes(number))

  // A type that is new to the enum fails here if it needs an event and the check doesn't know.
  it.each(types)('agrees with the request validator on a chart of $localName without an event', ({ number }) => {
    const board = chart({ insightType: number, ...written[number as InsightType] })
    expect(unsavableTile(board)?.error).toBe(valid(board) ? undefined : 'Pick an event in Sales')
  })

  it.each([
    ['a text without words', text(''), 'Write something in Sales'],
    [
      'a ranking by a property that is not picked',
      chart({ insightType: TOP_K, topK: { ...topK, dimension: TopKQuery_Dimension.PROPERTY } }),
      'Fix the query in Sales. Select a property to rank.',
    ],
    [
      'a ranking by the sum of one',
      chart({ insightType: TOP_K, topK: { ...topK, metric: SUM } }),
      'Fix the query in Sales. Select a numeric property for this measure.',
    ],
    [
      'a map of the average of one',
      chart({ insightType: MAP, map: { metric: AVG } }),
      'Fix the query in Sales. Select a numeric property for this measure.',
    ],
    [
      'a flow through the values of one',
      chart({ insightType: USER_FLOW, userFlow: { nodeKind: UserFlowQuery_NodeKind.PROPERTY } }),
      'Fix the query in Sales. Select a property to group the flow by.',
    ],
  ])('says what is missing in %s, as the request validator refuses it', (_, board, error) => {
    expect(unsavableTile(board)?.error).toBe(error)
    expect(valid(board)).toBe(false)
  })
})

describe('the formula check', () => {
  const draft = (...expressions: string[]) =>
    create(DashboardSchema, {
      tiles: [
        {
          id: 't1',
          displayName: 'Signups',
          content: {
            case: 'insight',
            value: {
              spec: {
                insightType: InsightType.TRENDS,
                events: [{ event: { kind: 'visit' } }, { event: { kind: 'signup' } }],
                formulas: expressions.map(expression => ({ expression })),
              },
            },
          },
        },
      ],
    })

  it('names the tile of a formula that reads a row it lacks', () => {
    const found = tileWithInvalidFormula(draft('C / A'))
    expect(found?.tile.id).toBe('t1')
    expect(found?.error).toBe("There's no row C. This chart has rows A and B.")
    expect(tileWithInvalidFormula(draft('B / A'))).toBeUndefined()
    expect(tileWithInvalidFormula(draft('B / A', 'C'))?.error).toBe("There's no row C. This chart has rows A and B.")
  })
})

describe('the check of a saved event', () => {
  const both = { events: [{ event: { kind: 'purchase' } }, { event: { kind: SIGNED_UP_KIND } }] }
  const draftOf = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
    create(DashboardSchema, {
      id: 'd1',
      displayName: 'Growth',
      tiles: [
        {
          id: 't1',
          displayName: 'Sign-ups',
          content: { case: 'insight', value: { spec } },
        },
      ],
    })

  it.each([
    ['a retention', { insightType: InsightType.RETENTION, ...both }],
    ['sessions, which are saved as a trend', sessionQuery(createEntry(SIGNED_UP_KIND))],
  ])('names the tile whose kind of chart takes none, which the server refuses to save: %s', (_, spec) => {
    const draft = draftOf(spec)
    expect(refusedByTheRule(draft, 'insight_query_spec.saved_event_only_in_charts')).toBe(true)
    expect(unsavableTile(draft)).toMatchObject({
      tile: { id: 't1' },
      error: 'Fix the query in Sign-ups. Saved events work in Trends and Funnel.',
    })
  })

  it('passes the others', () => {
    const draft = draftOf({ insightType: InsightType.FUNNEL, ...both })
    expect(unsavableTile(draft)).toBeUndefined()
    expect(validator.validate(DashboardsServiceUpsertRequestSchema, buildUpsertRequest(draft)).kind).toBe('valid')
  })
})

describe('the query limit check', () => {
  const events = (n: number) => Array.from({ length: n }, (_, i) => ({ event: { kind: `event_${i}` } }))
  const filters = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ property: `p${i}`, operator: FilterOperator.EQUALS, value: 'v' }))
  const board = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
    create(DashboardSchema, {
      tiles: [
        {
          id: 't1',
          displayName: 'Signups',
          content: { case: 'insight', value: { spec: { insightType: InsightType.TRENDS, events: events(1) } } },
        },
        { id: 't2', displayName: 'Purchases', content: { case: 'insight', value: { spec } } },
      ],
    })

  it('names the tile over a limit, and the limit', () => {
    const found = tileOverQueryLimit(board({ insightType: InsightType.TRENDS, events: events(51) }))
    expect(found?.tile.id).toBe('t2')
    expect(found?.reason).toBe('A chart can have at most 50 events')
  })

  it('passes a board within every limit', () => {
    expect(tileOverQueryLimit(board({ insightType: InsightType.TRENDS, events: events(50) }))).toBeUndefined()
  })

  // The server refuses one, and the whole board with it.
  it('names a funnel split by its last step', () => {
    const funnel = { insightType: InsightType.FUNNEL, events: events(3), breakdowns: [{ property: 'plan' }] }
    expect(tileOverQueryLimit(board({ ...funnel, breakdownStep: 2 }))).toBeUndefined()
    const found = tileOverQueryLimit(board({ ...funnel, breakdownStep: 3 }))
    expect(found?.reason).toBe('Nothing comes after the last step to compare')
  })

  it("words a tile's one group of filters as the chart's, and a group among several as a group", () => {
    const grouped = (...sizes: number[]) =>
      tileOverQueryLimit(
        board({
          insightType: InsightType.TRENDS,
          events: events(1),
          filterGroups: sizes.map(size => ({ filters: filters(size) })),
        }),
      )?.reason
    expect(grouped(51)).toBe('A chart can have at most 50 filters')
    expect(grouped(1, 51)).toBe('A filter group can have at most 50 filters')
  })
})
