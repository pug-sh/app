import { create, type DescField, type DescMessage, type MessageInitShape, ScalarType } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import {
  GetFilterSchemaResponseSchema,
  PropertySource,
  PropertyValueType,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { DashboardTileInputSchema } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  RetentionMeasure,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import {
  OLD_TRIAL,
  OLD_TRIAL_KIND,
  READ_BY_AI,
  READ_BY_AI_KIND,
  SIGNED_UP,
  SIGNED_UP_KIND,
  TRACKED,
  TRACKED_KIND,
} from '@/test/saved-events'
import { choicesFor, eventNames, missingNames, nameKey, suggestMatches, type UsedName, withMatches } from './names'

const chart = (spec: MessageInitShape<typeof InsightQuerySpecSchema>) =>
  create(DashboardTileInputSchema, { content: { case: 'insight', value: { spec } } })

const specOf = (tile: ReturnType<typeof chart>) => {
  if (tile.content.case !== 'insight' || !tile.content.value.spec) throw new Error('No spec')
  return tile.content.value.spec
}

const project = create(GetFilterSchemaResponseSchema, {
  events: [{ name: 'page_view' }, { name: 'signup' }, { name: 'order_paid' }],
  autoPropertyKeys: [{ name: '$country', valueType: PropertyValueType.STRING }],
  customPropertyKeys: [
    { name: 'Plan Name', valueType: PropertyValueType.STRING },
    { name: 'plan-name', valueType: PropertyValueType.STRING },
    { name: 'total', valueType: PropertyValueType.STRING },
    { name: 'TOTAL', valueType: PropertyValueType.FLOAT },
  ],
  profilePropertyKeys: [{ name: 'role' }],
})

const named = (names: readonly UsedName[]) => names.map(nameKey)

// Every field of a query that names an event or a property, each with a name of its own.
const everyName = () => [
  chart({
    insightType: InsightType.TRENDS,
    events: [
      {
        event: {
          kind: 'e1',
          filters: [
            { property: 'p1', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value: 'v' },
            { property: 'r1', source: PropertySource.PROFILE, operator: FilterOperator.EQUALS, value: 'v' },
          ],
        },
        aggregation: AggregationType.SUM,
        aggregationProperty: 'n1',
      },
    ],
    breakdowns: [{ property: 'p2' }],
    filterGroups: [{ filters: [{ property: 'p3', source: PropertySource.CUSTOM }] }],
    session: { scope: { kind: 'e2' } },
  }),
  chart({
    insightType: InsightType.USER_FLOW,
    userFlow: { scope: { kind: 'e3' }, nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: 'p4' },
  }),
  chart({
    insightType: InsightType.TOP_K,
    topK: {
      scope: { kind: 'e4' },
      dimension: TopKQuery_Dimension.PROPERTY,
      property: 'p5',
      metric: AggregationType.AVG,
      metricProperty: 'n2',
    },
  }),
  chart({
    insightType: InsightType.MAP,
    map: { scope: { kind: 'e5' }, metric: AggregationType.MAX, metricProperty: 'n3' },
  }),
  chart({
    insightType: InsightType.RETENTION,
    breakdowns: [{ property: 'p2' }],
    retentionMeasure: RetentionMeasure.RETURN_ON_SPEND,
    retentionSpend: { event: { kind: 'e6' }, amountProperty: 'n4', breakdownProperties: ['p6'] },
  }),
  chart({ insightType: InsightType.FUNNEL, sameProperties: ['p7'] }),
  chart({
    insightType: InsightType.USER_FLOW,
    userFlow: { after: { kind: 'e7' }, before: { kind: 'e8' }, leaveOut: ['e9'] },
  }),
]

const EVENTS = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9']
const PROPERTIES = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']
const NUMBERS = ['n1', 'n2', 'n3', 'n4']

describe('eventNames', () => {
  it('finds every event that a query names', () => {
    // What a flow leaves out isn't in its answer, so nothing waits for it.
    const counted = EVENTS.filter(name => name !== 'e9')
    expect(everyName().flatMap(tile => eventNames(specOf(tile)))).toEqual(counted)
  })

  it('names one once, and none for any event', () => {
    const kinds = ['page_view', '', 'purchase', 'page_view']
    const steps = chart({ insightType: InsightType.FUNNEL, events: kinds.map(kind => ({ event: { kind } })) })
    expect(eventNames(specOf(steps))).toEqual(['page_view', 'purchase'])
  })
})

describe('missingNames', () => {
  it('finds every name in a query, and which of them have to be numbers', () => {
    const missing = missingNames(everyName(), project)
    const of = (kind: UsedName['kind'], numeric: boolean) =>
      missing
        .filter(used => used.kind === kind && used.numeric === numeric)
        .map(({ name }) => name)
        .sort()
    expect(of('event', false)).toEqual(EVENTS)
    expect(of('property', false)).toEqual(PROPERTIES)
    expect(of('property', true)).toEqual(NUMBERS)
    expect(of('profile', false)).toEqual(['r1'])
    expect(missing).toHaveLength(EVENTS.length + PROPERTIES.length + NUMBERS.length + 1)
  })

  it('lists a name once, events first, and a number wherever one chart needs one', () => {
    const split = (kind: string) => chart({ breakdowns: [{ property: 'amount' }], events: [{ event: { kind } }] })
    const tiles = [
      split('purchase'),
      chart({
        events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM, aggregationProperty: 'amount' }],
      }),
      split('refund'),
    ]
    expect(missingNames(tiles, project)).toEqual([
      { kind: 'event', name: 'purchase', numeric: false },
      { kind: 'event', name: 'refund', numeric: false },
      { kind: 'property', name: 'amount', numeric: true },
    ])
  })

  it('takes different values of a property that is no number', () => {
    const events = [{ event: { kind: 'signup' }, aggregation: AggregationType.DISTINCT, aggregationProperty: 'coupon' }]
    expect(missingNames([chart({ events })], project)).toEqual([{ kind: 'property', name: 'coupon', numeric: false }])
  })

  it('leaves out what the project has, what pug names itself, and any event', () => {
    const tiles = [
      chart({
        events: [
          { event: { kind: 'signup', filters: [{ property: 'role', source: PropertySource.PROFILE }] } },
          { event: { filters: [{ property: '$browser', source: PropertySource.AUTO }] } },
        ],
        breakdowns: [{ property: 'total' }, { property: '$utmSource' }],
      }),
    ]
    expect(missingNames(tiles, project)).toEqual([])
  })

  it('knows that the steps left out of a flow by a property are its values, and no events', () => {
    const byTotal = { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: 'total' }
    const userFlow = { ...byTotal, after: { kind: 'signup' }, leaveOut: ['10', '20'] }
    expect(missingNames([chart({ insightType: InsightType.USER_FLOW, userFlow })], project)).toEqual([])
  })

  it("tells a person's property from an event's of the same name", () => {
    const filters = [{ property: 'role', source: PropertySource.CUSTOM }]
    expect(named(missingNames([chart({ filterGroups: [{ filters }] })], project))).toEqual(['property:role'])
  })

  it('asks nothing of a project that has sent no events', () => {
    expect(missingNames(everyName(), create(GetFilterSchemaResponseSchema))).toEqual([])
  })
})

describe('withMatches', () => {
  it('writes a match in everywhere its name is, and changes nothing else', () => {
    const before = everyName()
    const missing = missingNames(before, project)
    const matches = new Map(
      missing.map(used => [nameKey(used), { name: `new_${used.name}`, source: PropertySource.CUSTOM }]),
    )
    const after = withMatches(before, matches, [])
    expect(named(missingNames(after, project)).sort()).toEqual(
      // A person's property became an event's here, since its match says so.
      named(missing)
        .map(key => key.replace(':', ':new_').replace('profile:', 'property:'))
        .sort(),
    )
    expect(specOf(after[0]).events[0]?.event?.filters[0]).toMatchObject({
      source: PropertySource.CUSTOM,
      operator: FilterOperator.EQUALS,
      value: 'v',
    })
    expect(before).toEqual(everyName())
  })

  it('keeps what a filter by visits goes by', () => {
    const { CUSTOM, SESSION_ENTRY, SESSION_EXIT } = PropertySource
    const filters = [SESSION_ENTRY, SESSION_EXIT].map(source => ({ property: 'screenName', source }))
    const matches = new Map([['property:screenName', { name: 'screen', source: CUSTOM }]])
    const [copy] = withMatches([chart({ filterGroups: [{ filters }] })], matches, [])
    expect(specOf(copy).filterGroups[0].filters.map(({ property, source }) => [property, source])).toEqual([
      ['screen', SESSION_ENTRY],
      ['screen', SESSION_EXIT],
    ])
  })

  it('leaves a name without a match as it is', () => {
    const before = everyName()
    expect(withMatches(before, new Map(), [])).toEqual(before)
  })

  it('splits once by two names with the same match, and by the spend that goes with it', () => {
    const tile = chart({
      breakdowns: [{ property: 'a' }, { property: 'total' }, { property: 'b' }],
      retentionSpend: { event: { kind: 'signup' }, breakdownProperties: ['x', 'y', 'z'] },
    })
    const total = { name: 'total', source: PropertySource.CUSTOM }
    const [split] = withMatches([tile], new Map([['property:b', total]]), [])
    expect(specOf(split).breakdowns.map(({ property }) => property)).toEqual(['a', 'total'])
    expect(specOf(split).retentionSpend?.breakdownProperties).toEqual(['x', 'y'])
  })

  // Without them, a chart of what only they do draws nothing.
  it.each([
    ['come with a saved event that needs them', 'signup', false, READ_BY_AI_KIND, true],
    ['go with the event that needed them', 'crawler_request', true, 'signup', false],
    ['stay where somebody chose them', 'signup', true, 'order_paid', true],
    // Here nobody knows what it counted there.
    ["stay in place of another project's saved event", '@gone', true, 'signup', true],
  ])('has the bots of a chart %s', (_, kind, includeBots, name, after) => {
    const tile = chart({ events: [{ event: { kind } }], includeBots })
    const matches = new Map([[`event:${kind}`, { name, source: PropertySource.UNSPECIFIED }]])
    const [copy] = withMatches([tile], matches, [READ_BY_AI])
    expect(specOf(copy)).toMatchObject({ events: [{ event: { kind: name } }], includeBots: after })
  })
})

it('leaves a step out once by two names with the same match', () => {
  const userFlow = { after: { kind: 'signup' }, leaveOut: ['open', 'app_open', 'scroll'] }
  const opened = { name: 'app_open', source: PropertySource.UNSPECIFIED }
  const [flow] = withMatches([chart({ userFlow })], new Map([['event:open', opened]]), [])
  expect(specOf(flow).userFlow?.leaveOut).toEqual(['app_open', 'scroll'])
})

describe('suggestMatches', () => {
  const suggested = (kind: UsedName['kind'], name: string, numeric = false) =>
    suggestMatches([{ kind, name, numeric }], project).get(`${kind}:${name}`)

  it('suggests a name written almost the same', () => {
    expect(suggested('event', 'sign_up')?.name).toBe('signup')
    expect(suggested('event', 'orderPaid')?.name).toBe('order_paid')
    expect(suggested('event', 'purchase')).toBeUndefined()
    expect(suggested('property', 'country')).toEqual({ name: '$country', source: PropertySource.AUTO })
    expect(suggested('profile', 'Role')).toEqual({ name: 'role', source: PropertySource.PROFILE })
  })

  it('suggests only what a query takes: no name with a space, and a number where one is needed', () => {
    expect(suggested('property', 'planName')?.name).toBe('plan-name')
    expect(suggested('property', 'to_tal')?.name).toBe('total')
    expect(suggested('property', 'to_tal', true)?.name).toBe('TOTAL')
    expect(suggested('property', 'country', true)).toBeUndefined()
  })
})

describe('a saved event of another project', () => {
  const steps = (...kinds: string[]) =>
    chart({ insightType: InsightType.FUNNEL, events: kinds.map(kind => ({ event: { kind } })) })
  const CALLED = { [SIGNED_UP_KIND]: 'Signed up' }
  const OWN = create(SavedEventSchema, {
    id: 'e5l0a1b2c3d4e5f6g7h8',
    displayName: 'signed UP',
    events: [{ kind: 'signup' }],
  })
  const OWN_KIND = '@e5l0a1b2c3d4e5f6g7h8'
  const lacks = { kind: 'event', name: SIGNED_UP_KIND, numeric: false, label: 'Signed up' } as const

  it('is missing, by what it is called there', () => {
    const tiles = [steps('page_view', SIGNED_UP_KIND, 'purchase')]
    expect(missingNames(tiles, project, [OWN], CALLED)).toEqual([
      lacks,
      { kind: 'event', name: 'purchase', numeric: false },
    ])
    // A copy from before its name went along.
    expect(missingNames(tiles, project)[0]).toEqual({ kind: 'event', name: SIGNED_UP_KIND, numeric: false })
  })

  it('is not one that this project has, unless it was deleted', () => {
    const tiles = [steps(SIGNED_UP_KIND, OLD_TRIAL_KIND)]
    expect(missingNames(tiles, project, [SIGNED_UP, OLD_TRIAL])).toEqual([
      { kind: 'event', name: OLD_TRIAL_KIND, numeric: false, label: 'Trial started' },
    ])
  })

  it('is all that a project without events is asked about', () => {
    const empty = create(GetFilterSchemaResponseSchema)
    const tiles = [steps('page_view', SIGNED_UP_KIND, 'purchase')]
    expect(missingNames(tiles, empty, [], CALLED)).toEqual([lacks])
    expect(missingNames(tiles, empty, [SIGNED_UP], CALLED)).toEqual([])
    expect(suggestMatches([lacks], empty, [OWN]).get(nameKey(lacks))?.name).toBe(OWN_KIND)
  })

  it('gets one of the same name, or an event of that name', () => {
    const suggested = (saved: (typeof OWN)[], events: string[]) => {
      const has = create(GetFilterSchemaResponseSchema, { events: events.map(name => ({ name })) })
      return suggestMatches([lacks], has, saved).get(nameKey(lacks))?.name
    }
    expect(suggested([TRACKED, OWN], ['signed_up'])).toBe(OWN_KIND)
    expect(suggested([TRACKED], ['page_view', 'signed_up'])).toBe('signed_up')
    expect(suggested([{ ...OLD_TRIAL, displayName: 'Signed up' }], ['page_view'])).toBeUndefined()
  })

  it('is suggested for no other name, since not every chart takes one', () => {
    const used: UsedName = { kind: 'event', name: 'signed_up', numeric: false }
    expect(suggestMatches([used], project, [OWN]).size).toBe(0)
  })

  it('makes way for the one that is picked', () => {
    const picked = { name: TRACKED_KIND, source: PropertySource.UNSPECIFIED }
    const [tile] = withMatches([steps('page_view', SIGNED_UP_KIND)], new Map([[nameKey(lacks), picked]]), [TRACKED])
    expect(eventNames(specOf(tile))).toEqual(['page_view', TRACKED_KIND])
  })
})

it("offers a person's properties for one of people, and only an event's for any other", () => {
  const names = (kind: UsedName['kind'], numeric = false) => {
    const { autoPropertyKeys, customPropertyKeys, profilePropertyKeys } = choicesFor(
      { kind, name: 'x', numeric },
      project,
    )
    return [...autoPropertyKeys, ...customPropertyKeys, ...profilePropertyKeys].map(({ name }) => name)
  }
  expect(names('profile')).toEqual(['role'])
  expect(names('property')).toEqual(['$country', 'Plan Name', 'plan-name', 'total', 'TOTAL'])
  expect(names('property', true)).toEqual(['TOTAL'])
})

// A new text field of a tile belongs in one of these lists. One that names an event or a property goes in mapNames and
// everyName too.
const NAMES = [
  'common.v1.EventFilter.kind',
  'common.v1.PropertyFilter.property',
  'shared.insights.v1.Breakdown.property',
  'shared.insights.v1.EventQuery.aggregation_property',
  'shared.insights.v1.InsightQuerySpec.same_properties',
  'shared.insights.v1.MapQuery.metric_property',
  'shared.insights.v1.RetentionSpend.amount_property',
  'shared.insights.v1.RetentionSpend.breakdown_properties',
  'shared.insights.v1.TopKQuery.metric_property',
  'shared.insights.v1.TopKQuery.property',
  'shared.insights.v1.UserFlowQuery.leave_out',
  'shared.insights.v1.UserFlowQuery.node_property',
]
const NOT_NAMES = [
  'common.v1.PropertyFilter.value',
  'common.v1.PropertyFilter.values',
  'dashboard.dashboards.v1.DashboardTileInput.description',
  'dashboard.dashboards.v1.DashboardTileInput.display_name',
  'dashboard.dashboards.v1.DashboardTileInput.id',
  'dashboard.dashboards.v1.GoalLine.label',
  'dashboard.dashboards.v1.MarkdownTileContent.body',
  'dashboard.dashboards.v1.TileHeader.accent_color',
  'dashboard.dashboards.v1.TileHeader.icon',
  'dashboard.dashboards.v1.VisualizationOptions.prefix',
  'dashboard.dashboards.v1.VisualizationOptions.suffix',
  'shared.insights.v1.Formula.expression',
  'shared.insights.v1.Formula.name',
]

// Where a tile holds them. mapNames and everyName go to each.
const PLACES = [
  'common.v1.EventFilter.filters',
  'dashboard.dashboards.v1.DashboardTileInput.insight',
  'dashboard.dashboards.v1.InsightTileContent.spec',
  'shared.insights.v1.EventQuery.event',
  'shared.insights.v1.FilterGroup.filters',
  'shared.insights.v1.InsightQuerySpec.breakdowns',
  'shared.insights.v1.InsightQuerySpec.events',
  'shared.insights.v1.InsightQuerySpec.filter_groups',
  'shared.insights.v1.InsightQuerySpec.map',
  'shared.insights.v1.InsightQuerySpec.retention_spend',
  'shared.insights.v1.InsightQuerySpec.session',
  'shared.insights.v1.InsightQuerySpec.top_k',
  'shared.insights.v1.InsightQuerySpec.user_flow',
  'shared.insights.v1.MapQuery.scope',
  'shared.insights.v1.RetentionSpend.event',
  'shared.insights.v1.SessionQuery.scope',
  'shared.insights.v1.TopKQuery.scope',
  'shared.insights.v1.UserFlowQuery.after',
  'shared.insights.v1.UserFlowQuery.before',
  'shared.insights.v1.UserFlowQuery.scope',
]
// Only the server has names here, on its own copy of a request.
const NEVER_STORED = ['shared.insights.v1.EventQuery.one_of']

describe('every field in a tile', () => {
  const nameOf = ({ parent, name }: DescField) => `${parent.typeName}.${name}`
  const fields = new Map<string, DescField>()
  const walk = (message: DescMessage) => {
    for (const field of message.fields) {
      if (fields.has(nameOf(field))) continue
      fields.set(nameOf(field), field)
      if (field.message) walk(field.message)
    }
  }
  walk(DashboardTileInputSchema)
  const namesOf = (is: (field: DescField) => boolean | undefined) => [...fields.values()].filter(is).map(nameOf).sort()

  it('is known to name an event or a property, or not to, if it is text', () => {
    const texts = namesOf(field => 'scalar' in field && field.scalar === ScalarType.STRING)
    expect(texts).toEqual([...NAMES, ...NOT_NAMES].sort())
  })

  it('is known if it leads to one of those names', () => {
    const holdsName = (message: DescMessage): boolean =>
      message.fields.some(field => NAMES.includes(nameOf(field)) || (field.message && holdsName(field.message)))
    expect(namesOf(({ message }) => message && holdsName(message))).toEqual([...PLACES, ...NEVER_STORED].sort())
  })
})
