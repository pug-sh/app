import { create, fromJson, type Message, type MessageInitShape, toJson } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator, LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardTileSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
  SessionMetric,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
  UserFlowQuerySchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { RETURN_BY_CAMPAIGN, ROLLING_DAYS } from '@/test/retention-answers'
import { missingInSpend } from '../insights/retention-options'
import {
  applyDashboardFilters,
  commonDashboardSchema,
  dashboardEventKinds,
  dashboardFilterOverlap,
  tileLimitReason,
} from './dashboard-filters'

const tenant = createFilter('tenant', PropertySource.PROFILE, FilterOperator.IN, ['acme', 'other'])
const plan = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
const tile = (fields: Parameters<typeof create<typeof InsightQuerySpecSchema>>[1]) =>
  create(DashboardTileSchema, {
    content: { case: 'insight', value: { spec: create(InsightQuerySpecSchema, fields) } },
  })

describe('dashboard filter composition', () => {
  // UNSPECIFIED combines as AND, as on the backend. An empty group never reaches the backend
  // (min_items), so it counts as absent.
  const evaluate = (spec: InsightQuerySpec, values: Record<string, boolean>) => {
    const groups = spec.filterGroups
      .filter(group => group.filters.length > 0)
      .map(group => {
        const predicates = group.filters.map(filter => values[filter.property ?? ''])
        return group.operator === LogicalOperator.OR ? predicates.some(Boolean) : predicates.every(Boolean)
      })
    if (groups.length === 0) return true
    return spec.filterGroupsOperator === LogicalOperator.OR ? groups.some(Boolean) : groups.every(Boolean)
  }

  it.each([
    ['AND', LogicalOperator.AND],
    ['OR', LogicalOperator.OR],
    ['UNSPECIFIED', LogicalOperator.UNSPECIFIED],
  ])('requires every dashboard filter in addition to the saved groups (outer %s)', (_, outer) => {
    const spec = create(InsightQuerySpecSchema, {
      filterGroupsOperator: outer,
      filterGroups: [
        { operator: LogicalOperator.OR, filters: [{ property: 'a' }, { property: 'b' }] },
        { operator: LogicalOperator.UNSPECIFIED, filters: [{ property: 'c' }, { property: 'd' }] },
        { operator: LogicalOperator.AND, filters: [] },
      ],
      events: [{ event: { kind: 'purchase', filters: [{ property: 'amount', value: '100' }] } }],
    })
    const before = structuredClone(spec)
    const filtered = applyDashboardFilters(spec, [tenant, plan])!
    const keys = ['a', 'b', 'c', 'd', 'tenant', 'plan']
    for (let mask = 0; mask < 2 ** keys.length; mask++) {
      const values = Object.fromEntries(keys.map((key, i) => [key, Boolean(mask & (1 << i))]))
      expect(evaluate(filtered, values)).toBe(evaluate(spec, values) && values.tenant && values.plan)
    }
    expect(filtered.filterGroups.every(group => group.filters.length > 0)).toBe(true)
    expect(spec).toEqual(before)
    expect(filtered.events).toEqual(spec.events)
    // The server refuses one beside any other measure.
    expect(filtered.retentionSpend).toBeUndefined()
  })

  it('restores the original spec when cleared and filters a spec without saved groups', () => {
    const spec = create(InsightQuerySpecSchema)
    expect(applyDashboardFilters(spec, [])).toBe(spec)
    expect(applyDashboardFilters(undefined, [tenant])).toBeUndefined()
    const filtered = applyDashboardFilters(
      create(InsightQuerySpecSchema, { filterGroupsOperator: LogicalOperator.OR }),
      [tenant],
    )
    expect(filtered?.filterGroupsOperator).toBe(LogicalOperator.AND)
    expect(filtered?.filterGroups[0].filters[0]).toMatchObject({
      property: 'tenant',
      source: PropertySource.PROFILE,
      values: ['acme', 'other'],
    })
  })

  // The bar has no row for that event, so nobody could filter it there.
  describe('on the event a sum is divided by', () => {
    const { AUTO, CUSTOM, PROFILE } = PropertySource
    const { EQUALS, IN, IS_SET } = FilterOperator
    const HAS = ['amount', 'campaign', 'geo', 'source']
    const is = (property: string, value: string) => ({ property, source: CUSTOM, operator: EQUALS, value })
    type Spec = Exclude<MessageInitShape<typeof InsightQuerySpecSchema>, Message>
    const divided = (fields: Spec, filters = [is('source', 'google')]) =>
      create(InsightQuerySpecSchema, {
        ...RETURN_BY_CAMPAIGN.spec,
        retentionSpend: { event: { kind: 'ad_spend', filters }, amountProperty: 'amount' },
        ...fields,
      })
    // As it is stored and sent.
    const onSpend = (spec?: InsightQuerySpec) =>
      spec && fromJson(InsightQuerySpecSchema, toJson(InsightQuerySpecSchema, spec)).retentionSpend?.event?.filters

    it.each([
      ['AND', LogicalOperator.AND],
      ['OR', LogicalOperator.OR],
    ])('go by its own names, where it has them (outer %s)', (_, filterGroupsOperator) => {
      const spec = divided({
        breakdowns: [{ property: 'market' }],
        retentionSpend: {
          event: { kind: 'ad_spend', filters: [is('source', 'google')] },
          amountProperty: 'amount',
          breakdownProperties: ['geo'],
        },
        filterGroupsOperator,
        filterGroups: [{ filters: [{ property: 'a' }] }, { filters: [{ property: 'b' }] }],
      })
      const before = structuredClone(spec)
      const board = [
        createFilter('$utmCampaign', AUTO, IN, ['spring', 'summer']),
        createFilter('market', CUSTOM, EQUALS, 'India'),
        // It has a name for this one, and none of its events has it.
        createFilter('$utmMedium', AUTO, EQUALS, 'cpc'),
        // It has no name for this one, as far as anybody knows.
        createFilter('$browser', AUTO, EQUALS, 'Safari'),
        // It is no person.
        createFilter('campaign', PROFILE, EQUALS, 'vip'),
        // All of it can have brought them, also what names no source.
        createFilter('$utmSource', AUTO, IS_SET),
      ]
      const filtered = applyDashboardFilters(spec, board, HAS)!
      expect(onSpend(filtered)).toMatchObject([
        is('source', 'google'),
        { property: 'campaign', source: CUSTOM, operator: IN, values: ['spring', 'summer'] },
        is('geo', 'India'),
      ])
      // The table then names what that event still lacks, once each.
      const lacks = ['$browser', '$utmMedium', 'a', 'b', 'campaign']
      expect(missingInSpend(filtered, HAS).names.toSorted()).toEqual(lacks)
      expect(spec).toEqual(before)
    })

    it('go by the names in any other event as well', () => {
      const spec = divided({ retentionSpend: { event: { kind: 'marketing_cost' }, amountProperty: 'cost' } })
      const board = [
        createFilter('$utmCampaign', AUTO, EQUALS, 'spring'),
        createFilter('campaign_id', CUSTOM, EQUALS, '7'),
        createFilter('$country', AUTO, EQUALS, 'IN'),
      ]
      const has = ['cost', 'utm_campaign', 'campaign_id', '$country']
      const added = [is('utm_campaign', 'spring'), is('campaign_id', '7')]
      expect(onSpend(applyDashboardFilters(spec, board, has))).toMatchObject(added)
    })

    // One on what it doesn't have would leave nothing to divide by.
    it('stay off it while nobody knows what it has', () => {
      const filtered = applyDashboardFilters(divided({}), [createFilter('$utmCampaign', AUTO, EQUALS, 'spring')])
      expect(onSpend(filtered)).toMatchObject([is('source', 'google')])
      expect(missingInSpend(filtered!).names).toEqual(['$utmCampaign'])
    })

    const spring = { ...is('$utmCampaign', 'spring'), source: AUTO }
    const sale = is('campaign', 'Spring Sale')
    const seasons = createFilter('$utmCampaign', AUTO, IN, ['spring', 'summer'])
    const justSpring = createFilter('$utmCampaign', AUTO, EQUALS, 'spring')

    it.each([
      [
        "leave somebody's own match for the tile's filter on people as it is",
        [spring],
        [sale],
        justSpring,
        ['Spring Sale'],
      ],
      [
        "go beside a copy of the tile's filter on people",
        [spring],
        [is('campaign', 'spring')],
        seasons,
        ['spring', 'spring,summer'],
      ],
      ['go beside its own where nobody filters people', [], [sale], justSpring, ['Spring Sale', 'spring']],
      ['go on it once', [], [is('campaign', 'spring')], justSpring, ['spring']],
    ])('%s', (_, ofPeople, ofSpend, filter, expected) => {
      const [first, second] = RETURN_BY_CAMPAIGN.spec.events
      const events = [{ event: { ...first.event, filters: ofPeople } }, second]
      const filtered = applyDashboardFilters(divided({ events }, ofSpend), [filter], HAS)!
      expect(onSpend(filtered)?.map(({ value, values }) => value || values.join())).toEqual(expected)
      expect(missingInSpend(filtered, HAS).names).toEqual([])
    })
  })
})

describe('shared dashboard properties', () => {
  it('intersects names and types separately for auto/custom properties and keeps profile traits', () => {
    const base = create(GetFilterSchemaResponseSchema, { profilePropertyKeys: [{ name: 'tenant' }] })
    const first = create(GetFilterSchemaResponseSchema, {
      autoPropertyKeys: [{ name: '$browser' }, { name: '$pathname' }],
      customPropertyKeys: [
        { name: 'shared' },
        { name: 'drift', valueType: PropertyValueType.INTEGER },
        { name: '$browser' },
      ],
    })
    const second = create(GetFilterSchemaResponseSchema, {
      autoPropertyKeys: [{ name: '$browser' }],
      customPropertyKeys: [{ name: 'shared' }, { name: 'drift', valueType: PropertyValueType.STRING }],
    })
    const schema = commonDashboardSchema(base, [first, second])
    expect(schema.autoPropertyKeys.map(key => key.name)).toEqual(['$browser'])
    expect(schema.customPropertyKeys.map(key => key.name)).toEqual(['shared'])
    expect(schema.profilePropertyKeys.map(key => key.name)).toEqual(['tenant'])
  })

  it('are not narrowed by an event that has not come in', () => {
    const base = create(GetFilterSchemaResponseSchema, { profilePropertyKeys: [{ name: 'tenant' }] })
    const purchase = create(GetFilterSchemaResponseSchema, { customPropertyKeys: [{ name: 'coupon' }] })
    const own = { ...create(GetFilterSchemaResponseSchema), unseen: true }
    const standard = {
      ...own,
      customPropertyKeys: create(GetFilterSchemaResponseSchema, { customPropertyKeys: [{ name: 'price' }] })
        .customPropertyKeys,
    }

    const beside = commonDashboardSchema(base, [own, purchase, standard])
    expect(beside.customPropertyKeys.map(key => key.name)).toEqual(['coupon'])
    expect(beside.unseen).toBeFalsy()

    const alone = commonDashboardSchema(base, [standard])
    expect(alone.customPropertyKeys.map(key => key.name)).toEqual(['price'])
    expect(alone.profilePropertyKeys.map(key => key.name)).toEqual(['tenant'])
    expect(alone.unseen).toBe(true)
  })

  it('offers the whole base schema when no tile is scoped to an event', () => {
    const base = create(GetFilterSchemaResponseSchema, { customPropertyKeys: [{ name: 'plan' }] })
    expect(commonDashboardSchema(base, [])).toBe(base)
  })

  it('collects every scoped event kind and leaves unscoped tiles out', () => {
    const tiles = [
      tile({ events: [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }] }),
      tile({ session: { scope: { kind: 'page_view' } } }),
      tile({ topK: { scope: { kind: 'rank' } } }),
      tile({ map: { scope: { kind: 'visit' } } }),
      tile({ userFlow: { scope: { kind: 'flow' } } }),
      tile({ session: {} }),
      tile({ topK: {} }),
      create(DashboardTileSchema, { content: { case: 'markdown', value: { body: 'text' } } }),
    ]
    expect(dashboardEventKinds(tiles)).toEqual(['flow', 'page_view', 'purchase', 'rank', 'signup', 'visit'])
  })

  // A board's filters are about the first of the events that a flow picks, never about its other steps.
  it('collects the event that chooses the people of a flow, where it picks one', () => {
    const [signup, purchase, scope] = [{ kind: 'signup' }, { kind: 'purchase' }, { kind: 'page_view' }]
    const kinds = (userFlow: Parameters<typeof create<typeof UserFlowQuerySchema>>[1]) =>
      dashboardEventKinds([tile({ insightType: InsightType.USER_FLOW, userFlow })])
    expect(kinds({ after: signup, scope })).toEqual(['signup'])
    expect(kinds({ before: purchase, scope })).toEqual(['purchase'])
    expect(kinds({ after: signup, before: purchase, scope })).toEqual(['signup'])
    // Any event by its filters is no reason to ask for the properties of another one.
    expect(kinds({ after: { filters: [{ property: 'plan' }] }, scope })).toEqual([])
  })

  // A board's filters choose the people of such a retention by their first event, never by what follows.
  it('collects the first event alone for a retention whose answer has values', () => {
    const events = [{ event: { kind: 'signup' } }, { event: { kind: 'purchase' } }]
    const kinds = (retentionMeasure?: RetentionMeasure) =>
      dashboardEventKinds([tile({ insightType: InsightType.RETENTION, retentionMeasure, events })])
    expect(kinds(RetentionMeasure.PER_PERSON)).toEqual(['signup'])
    expect(kinds(RetentionMeasure.CAME_BACK_ON_OR_AFTER)).toEqual(['signup'])
    expect(dashboardEventKinds([tile(ROLLING_DAYS.spec)])).toEqual(['sign_up'])
    expect(kinds()).toEqual(['purchase', 'signup'])
  })
})

describe('dashboard filter overlap', () => {
  const browser = createFilter('$browser', PropertySource.AUTO, FilterOperator.EQUALS, 'Safari')
  const chrome = { property: '$browser', operator: FilterOperator.EQUALS, value: 'Chrome' }
  const spec = (fields: Parameters<typeof create<typeof InsightQuerySpecSchema>>[1]) =>
    create(InsightQuerySpecSchema, fields)

  it.each([
    ['saved filter groups', spec({ filterGroups: [{ filters: [{ property: 'plan', value: 'pro' }, chrome] }] })],
    ['event filters', spec({ events: [{ event: { kind: 'signup', filters: [chrome] } }] })],
    ['a session scope', spec({ session: { scope: { filters: [chrome] } } })],
    ['a top-K scope', spec({ topK: { scope: { filters: [chrome] } } })],
    ['a map scope', spec({ map: { scope: { filters: [chrome] } } })],
    ['a user-flow scope', spec({ userFlow: { scope: { filters: [chrome] } } })],
    ['the event that paths start at', spec({ userFlow: { after: { filters: [chrome] } } })],
    ['the event that paths get to', spec({ userFlow: { after: { kind: 'signup' }, before: { filters: [chrome] } } })],
  ])('finds the tile filter on a dashboard-filtered property in %s', (_, tileSpec) => {
    expect(dashboardFilterOverlap(tileSpec, [browser]).filters.map(filter => filter.value)).toEqual(['Chrome'])
  })

  it("finds the filters of the first event of a retention that adds up, and none of the second one's", () => {
    const filtered = (first: (typeof chrome)[], second: (typeof chrome)[], retentionMeasure?: RetentionMeasure) => {
      const events = [{ event: { kind: 'signup', filters: first } }, { event: { kind: 'purchase', filters: second } }]
      const retention = spec({ insightType: InsightType.RETENTION, retentionMeasure, events })
      return dashboardFilterOverlap(retention, [browser]).filters
    }
    expect(filtered([chrome], [], RetentionMeasure.TOTAL)).toHaveLength(1)
    expect(filtered([], [chrome], RetentionMeasure.TOTAL)).toEqual([])
    expect(filtered([], [chrome])).toHaveLength(1)
  })

  it('matches event properties across sources, and profile traits only with each other', () => {
    const own = spec({
      filterGroups: [
        {
          filters: [
            { property: 'plan', source: PropertySource.CUSTOM, value: 'free' },
            { property: 'tenant', source: PropertySource.CUSTOM, value: 'acme' },
            { property: 'tenant', source: PropertySource.PROFILE, value: 'acme' },
          ],
        },
      ],
    })
    const filters = [createFilter('plan', PropertySource.UNSPECIFIED, FilterOperator.EQUALS, 'pro'), tenant]
    expect(dashboardFilterOverlap(own, filters).filters.map(filter => [filter.property, filter.source])).toEqual([
      ['plan', PropertySource.CUSTOM],
      ['tenant', PropertySource.PROFILE],
    ])
  })

  it('finds splits on a dashboard-filtered property', () => {
    const country = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'US')
    const splits = (tileSpec: InsightQuerySpec) => dashboardFilterOverlap(tileSpec, [browser, country]).splits
    expect(splits(spec({ breakdowns: [{ property: '$os' }, { property: '$browser' }] }))).toEqual(['$browser'])
    expect(splits(spec({ topK: { dimension: TopKQuery_Dimension.PROPERTY, property: '$browser' } }))).toEqual([
      '$browser',
    ])
    expect(splits(spec({ topK: { dimension: TopKQuery_Dimension.EVENT_KIND, property: '$browser' } }))).toEqual([])
    expect(splits(spec({ userFlow: { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$browser' } }))).toEqual(
      ['$browser'],
    )
    expect(splits(spec({ map: {} }))).toEqual(['$country'])
  })

  it('tells where a visit began and ended from what its events say', () => {
    const { AUTO, SESSION_ENTRY, SESSION_EXIT } = PropertySource
    const on = (source: PropertySource) => createFilter('$pathname', source, FilterOperator.EQUALS, '/search')
    const own = spec({ filterGroups: [{ filters: toProtoFilters([AUTO, SESSION_ENTRY, SESSION_EXIT].map(on)) }] })
    for (const source of [AUTO, SESSION_ENTRY, SESSION_EXIT]) {
      expect(dashboardFilterOverlap(own, [on(source)]).filters.map(filter => filter.source)).toEqual([source])
    }
    const pages = spec({ breakdowns: [{ property: '$pathname' }] })
    expect(dashboardFilterOverlap(pages, [on(SESSION_ENTRY), on(SESSION_EXIT)]).splits).toEqual([])
  })

  // By their first event, as the filter picks them.
  it('finds a split of sessions by where they began', () => {
    const { AUTO, SESSION_ENTRY, SESSION_EXIT } = PropertySource
    const splits = (metric: SessionMetric, source: PropertySource) =>
      dashboardFilterOverlap(spec({ session: { metric }, breakdowns: [{ property: '$referrerDomain' }] }), [
        createFilter('$referrerDomain', source, FilterOperator.EQUALS, 'google.com'),
      ]).splits
    const both = [AUTO, SESSION_ENTRY, SESSION_EXIT]
    expect(both.map(source => splits(SessionMetric.SESSIONS, source).length)).toEqual([1, 1, 0])
    expect(both.map(source => splits(SessionMetric.EXIT, source).length)).toEqual([1, 0, 1])
  })

  it("finds the filters of the event a sum is divided by, where one of the board's joins them", () => {
    const own = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })
    const filters = [own('campaign', 'Spring Sale'), own('source', 'google')]
    const divided = spec({ ...RETURN_BY_CAMPAIGN.spec, retentionSpend: { event: { kind: 'ad_spend', filters } } })
    const spring = createFilter('$utmCampaign', PropertySource.AUTO, FilterOperator.EQUALS, 'spring')
    const found = (has?: string[]) => dashboardFilterOverlap(divided, [spring], has).filters.map(({ value }) => value)
    expect(found(['campaign', 'source'])).toEqual(['Spring Sale'])
    expect(found(['source'])).toEqual([])
  })

  it('finds nothing without dashboard filters or a spec', () => {
    const own = spec({ filterGroups: [{ filters: [chrome] }], breakdowns: [{ property: '$browser' }] })
    expect(dashboardFilterOverlap(own, [])).toEqual({ filters: [], splits: [] })
    expect(dashboardFilterOverlap(undefined, [browser])).toEqual({ filters: [], splits: [] })
  })
})

describe('a tile over a query limit', () => {
  const filters = (n: number, prefix = 'p') =>
    Array.from({ length: n }, (_, i) =>
      createFilter(`${prefix}${i}`, PropertySource.CUSTOM, FilterOperator.EQUALS, 'v'),
    )
  const events = (n: number) => Array.from({ length: n }, (_, i) => ({ event: { kind: `event_${i}` } }))
  const trends = (fields: Parameters<typeof create<typeof InsightQuerySpecSchema>>[1] = {}) =>
    create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, events: events(1), ...fields })
  const grouped = (...groups: ReturnType<typeof filters>[]) => ({
    filterGroups: groups.map(group => ({ operator: LogicalOperator.AND, filters: toProtoFilters(group) })),
  })

  it('blames the tile when its own query is over', () => {
    const saved = trends({ events: events(51) })
    expect(tileLimitReason(saved, saved)).toBe('This tile is over a query limit. A chart can have at most 50 events.')
  })

  it("words a tile's one group of filters as the chart's", () => {
    const saved = trends(grouped(filters(51)))
    expect(tileLimitReason(saved, applyDashboardFilters(saved, [plan]))).toBe(
      'This tile is over a query limit. A chart can have at most 50 filters.',
    )
  })

  it("blames the board's filters when only they take the tile over", () => {
    // Two groups ORed together, each ORing 30 filters: the board's filter goes into every one of the 60 terms.
    const saved = trends({
      filterGroupsOperator: LogicalOperator.OR,
      filterGroups: [filters(30, 'a'), filters(30, 'b')].map(group => ({
        operator: LogicalOperator.OR,
        filters: toProtoFilters(group),
      })),
    })
    expect(tileLimitReason(saved, saved)).toBeUndefined()
    expect(tileLimitReason(saved, applyDashboardFilters(saved, [plan]))).toBe(
      "This board's filters take this tile over a query limit. A chart can have at most 50 filter groups.",
    )
  })

  // No number is over a limit there.
  it("says it plainly of a funnel split by its last step, whatever the board's filters", () => {
    const saved = trends({
      insightType: InsightType.FUNNEL,
      events: events(3),
      breakdowns: [{ property: 'plan' }],
      breakdownStep: 3,
    })
    const sentence = 'Nothing comes after the last step to compare.'
    expect(tileLimitReason(saved, saved)).toBe(sentence)
    expect(tileLimitReason(saved, applyDashboardFilters(saved, [plan]))).toBe(sentence)
  })

  it('runs a tile of 50 filters under 50 board filters, a group of each', () => {
    const saved = trends(grouped(filters(50)))
    expect(tileLimitReason(saved, applyDashboardFilters(saved, filters(50, 'board')))).toBeUndefined()
  })
})
