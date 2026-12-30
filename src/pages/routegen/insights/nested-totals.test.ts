import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { CHANNELS, nested, REFUNDS } from '@/test/nested-answers'
import {
  isSplit,
  lacksNesting,
  type NestedPart,
  nestBlockedReason,
  nestedParts,
  openedTrail,
  sharesBlockedReason,
  sunburstBlockedReason,
} from './nested-totals'

const { TOTAL, SUM, UNIQUE_USERS, AVG } = AggregationType
const treeOf = (rows: typeof CHANNELS) => nestedParts(rows, ['channel', 'campaign', 'device']) as NestedPart
const outline = ({ name, total, parts }: NestedPart): unknown[] =>
  parts.length > 0 ? [name, total, parts.map(outline)] : [name, total]

describe('the rows of nested totals', () => {
  const whole = treeOf(CHANNELS)

  it("are everything and its parts, in the server's order", () => {
    expect([whole.total, ...whole.parts.map(outline)]).toEqual([
      1000,
      [
        'Email',
        500,
        [
          ['spring', 300],
          ['winter', 150],
          ['(others)', 50],
        ],
      ],
      ['Direct', 300, [['(not set)', 300]]],
      ['Social', 150, [['launch', 150]]],
      ['(others)', 50],
    ])
    expect([whole.at, whole.parts[1].at, whole.parts[0].parts[2].at]).toEqual([[], [1], [0, 2]])
  })

  it('have the names that a value has in every chart', () => {
    const rows = [nested([], 90), nested(['US'], 60), nested(['US', ''], 60), nested([''], 30)]
    const named = ({ name, parts }: NestedPart): unknown[] => [name, ...parts.map(named)]
    expect(nestedParts(rows, ['$country', '$referrerDomain'])?.parts.map(named)).toEqual([
      ['United States', ['(no referrer)']],
      ['(not set)'],
    ])
  })

  it('are nothing where nothing was counted', () => {
    expect(nestedParts([], ['channel', 'campaign'])).toBeUndefined()
  })

  it('keep a value that is called as the rest is apart from the rest', () => {
    const { parts } = treeOf([
      nested([], 100),
      nested(['$others'], 60),
      nested(['$others', 'spring'], 60),
      nested(['$others'], 40, true),
    ])
    expect(parts.map(({ isOthers, total, parts }) => [isOthers, total, parts.length])).toEqual([
      [false, 60, 1],
      [true, 40, 0],
    ])
    expect(openedTrail(treeOf(CHANNELS), ['$others'])).toHaveLength(1)
  })

  it('go one level down where that says more', () => {
    expect(whole.parts.map(part => [part.name, isSplit(part)])).toEqual([
      ['Email', true],
      ['Direct', false],
      ['Social', true],
      ['(others)', false],
    ])
    // Without a campaign, but on two devices.
    const [direct] = treeOf([
      nested([], 9),
      nested(['Direct'], 9),
      nested(['Direct', ''], 9),
      nested(['Direct', '', 'phone'], 5),
      nested(['Direct', '', 'desktop'], 4),
    ]).parts
    expect([isSplit(direct), isSplit(direct.parts[0]), isSplit(direct.parts[0].parts[0])]).toEqual([true, true, false])
  })

  it.each([
    ['nothing', [], []],
    ['a channel', ['Email'], ['Email']],
    ['one that says no more', ['Direct'], []],
    ['a campaign that ends there', ['Email', 'spring'], ['Email']],
    ['a channel that is gone', ['Print', 'spring'], []],
  ])('are opened down to what an answer still has: %s', (_, values, names) => {
    expect(
      openedTrail(whole, values)
        .slice(1)
        .map(({ name }) => name),
    ).toEqual(names)
  })

  it('are no shares of a level with a number below 0, or of nothing', () => {
    const [email] = treeOf(REFUNDS).parts
    expect([treeOf(REFUNDS), email, whole, treeOf([nested([], 0)])].map(sharesBlockedReason)).toEqual([
      'Sunburst charts require non-negative values',
      'Sunburst charts require non-negative values',
      null,
      'No positive values to draw in this period',
    ])
  })
})

describe('what a sunburst needs', () => {
  const two = ['channel', 'campaign']
  const purchase = (aggregation?: AggregationType) => ({ event: { kind: 'purchase' }, aggregation })

  it.each([
    ['one event and two breakdowns', [purchase(TOTAL)], two, 0, null],
    ['a sum by three', [purchase(SUM)], [...two, 'device'], 0, null],
    ['no event yet', [], two, 0, 'Needs one event and two or more breakdowns'],
    ['two events', [purchase(TOTAL), purchase(TOTAL)], two, 0, 'Needs one event and two or more breakdowns'],
    ['one breakdown', [purchase(TOTAL)], ['channel'], 0, 'Needs one event and two or more breakdowns'],
    ['people', [purchase(UNIQUE_USERS)], two, 0, 'Needs total events or a sum'],
    ['an average', [purchase(AVG)], two, 0, 'Needs total events or a sum'],
    ['a formula', [purchase(TOTAL)], two, 1, "Doesn't go with a formula"],
  ])('is said of %s', (_, events, breakdowns, formulas, reason) => {
    expect(sunburstBlockedReason({ events, breakdowns, formulas: Array(formulas).fill({}) })).toBe(reason)
  })

  const trend = {
    insightType: InsightType.TRENDS,
    events: [{ event: { kind: 'purchase' } }],
    breakdowns: two.map(property => ({ property })),
  }
  const needsBreakdowns = 'Needs one event and two or more breakdowns'
  it.each<[string, MessageInitShape<typeof InsightQuerySpecSchema>, string | null]>([
    ['a trend', trend, null],
    ['one of every kind of event at once', { ...trend, events: [{ event: {}, combineKinds: true }] }, null],
    ['one whose event is still to be picked', { ...trend, events: [{ event: {} }] }, needsBreakdowns],
    ['a funnel', { ...trend, insightType: InsightType.FUNNEL }, needsBreakdowns],
    ['sessions', { ...trend, events: [], session: { metric: SessionMetric.SESSIONS } }, needsBreakdowns],
  ])('is said of a saved query, by the rule that the server has: %s', (_, spec, reason) => {
    expect(nestBlockedReason(create(InsightQuerySpecSchema, spec))).toBe(reason)
  })
})

it('tells an older server by its lines, and not by an answer with nothing in it', () => {
  const asked = create(InsightQuerySpecSchema, { nestBreakdowns: true })
  const lines = create(TrendsResultSchema, { series: [{}] })
  const totals = create(TrendsResultSchema, { nestedTotals: CHANNELS })
  expect([lines, totals, create(TrendsResultSchema)].map(result => lacksNesting(asked, result))).toEqual([
    true,
    false,
    false,
  ])
  expect(lacksNesting(create(InsightQuerySpecSchema), lines)).toBe(false)
})
