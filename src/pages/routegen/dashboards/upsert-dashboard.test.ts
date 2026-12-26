import { create, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  type Dashboard,
  DashboardSchema,
  DashboardsServiceUpsertRequestSchema,
  DashboardTileInputSchema,
  DashboardTileViewMode,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  AggregationTypeSchema,
  type InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { validator } from '@/network/validator'
import {
  buildUpsertRequest,
  tileMissingAggregationProperty,
  tileOverQueryLimit,
  tileWithInvalidFormula,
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

const refusedByTheRule = (draft: Dashboard) => {
  const result = validator.validate(DashboardsServiceUpsertRequestSchema, buildUpsertRequest(draft))
  return result.kind === 'invalid' && result.violations.some(violation => violation.ruleId === RULE)
}

// Every aggregation the enum defines, so one added to the rule fails here until the check learns it. The rule
// holds every event, whatever the insight type, so the check can't stop at trends.
const cases = [InsightType.TRENDS, InsightType.FUNNEL, InsightType.RETENTION].flatMap(insightType =>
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

// The server keeps the rest of it as it is stored.
it("sends a tile the server can't read back as one, with its name and place", () => {
  const tile = { id: 't1', displayName: 'Orders', description: 'By month', position: { x: 0, y: 4, w: 36, h: 9 } }
  const content = { case: 'unreadable' as const, value: {} }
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
