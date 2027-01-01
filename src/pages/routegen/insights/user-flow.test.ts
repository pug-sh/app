import { create } from '@bufbuild/protobuf'
import { DurationSchema } from '@bufbuild/protobuf/wkt'
import { describe, expect, it, vi } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  UserFlowNode_Role,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
  UserFlowQuerySchema,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  buildSankeyData,
  buildUserFlowQuery,
  DEFAULT_USER_FLOW_CONFIG,
  flowEventKinds,
  flowFilterKinds,
  hasStepsOf,
  type PathForm,
  parseSerializedUserFlowConfig,
  parseUserFlowConfig,
  partOf,
  pathTitle,
  sankeyIncompleteReason,
  serializeUserFlowConfig,
  type UserFlowConfig,
  type UserFlowScope,
  userFlowIncompleteReason,
  userFlowSpecIncompleteReason,
  userFlowSteps,
  withForm,
} from './user-flow'

// depth is the server's step index, and every link is contracted to span d -> d+1.
const node = (id: string, depth: number, label = id, isOthers = false) => ({ id, depth, label, isOthers })
const link = (source: string, target: string, value: bigint) => ({ source, target, value })

const result = (nodes: ReturnType<typeof node>[], links: ReturnType<typeof link>[]) =>
  create(UserFlowResultSchema, { nodes, links })

// 100 sessions land on home; 40 go to search and 60 to pricing; 50 of the pricing sessions
// continue to checkout, so 10 end there.
const WHOLE = result(
  [
    node('home0', 0, 'home'),
    node('search1', 1, 'search'),
    node('pricing1', 1, 'pricing'),
    node('checkout2', 2, 'checkout'),
  ],
  [link('home0', 'search1', 40n), link('home0', 'pricing1', 60n), link('pricing1', 'checkout2', 50n)],
)

describe('buildSankeyData', () => {
  it('keeps a whole response intact and reports no degradation', () => {
    const graph = buildSankeyData(WHOLE)

    expect(graph.nodes.map(n => n.name)).toEqual(['home', 'search', 'pricing', 'checkout'])
    expect(graph.links).toHaveLength(3)
    expect(graph.droppedLinks).toBe(0)
    expect(graph.collapsedNodes).toBe(0)
  })

  it('names the nodes of a flow grouped by a coded property', () => {
    const graph = buildSankeyData(
      result([node('in0', 0, 'IN'), node('us1', 1, 'US')], [link('in0', 'us1', 5n)]),
      create(UserFlowQuerySchema, { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$country' }),
    )
    expect(graph.nodes.map(n => n.name)).toEqual(['India', 'United States'])
  })

  // Each of the three drop paths below removes a real transition from the flow. The node
  // summaries derive "continued" and "ended" by subtracting outbound from inbound over exactly
  // the survivors, so a silent drop overstates the drop-off at the link's source while the chart
  // stays internally consistent about it. The count is what lets the UI say so.
  it('drops a link whose endpoint the response never declared, and counts it', () => {
    const graph = buildSankeyData(result([node('home0', 0), node('search1', 1)], [link('home0', 'ghost', 40n)]))

    expect(graph.links).toHaveLength(0)
    expect(graph.droppedLinks).toBe(1)
  })

  it('drops a link that does not advance exactly one step, and counts it', () => {
    // A back-edge: the shape a cyclic transition graph produces. It has no left-to-right geometry.
    const graph = buildSankeyData(
      result([node('home0', 0), node('search1', 1)], [link('home0', 'search1', 40n), link('search1', 'home0', 5n)]),
    )

    expect(graph.links).toHaveLength(1)
    expect(graph.droppedLinks).toBe(1)
  })

  it('drops a link that skips a step, and counts it', () => {
    const graph = buildSankeyData(result([node('home0', 0), node('far2', 2)], [link('home0', 'far2', 40n)]))

    expect(graph.links).toHaveLength(0)
    expect(graph.droppedLinks).toBe(1)
  })

  it('drops a non-positive transition count, and counts it', () => {
    const graph = buildSankeyData(result([node('home0', 0), node('search1', 1)], [link('home0', 'search1', 0n)]))

    expect(graph.links).toHaveLength(0)
    expect(graph.droppedLinks).toBe(1)
  })

  // The one contract break that misattributes rather than omits: ids are unique per (depth,
  // label), so a duplicate collapses two steps into one and silently re-points every link that
  // referenced the first onto the second. It costs no dropped link, so the drop counter alone
  // reports a clean graph.
  it('counts nodes that collapsed onto a duplicate id', () => {
    const graph = buildSankeyData(
      result(
        [node('home0', 0, 'home'), node('dup', 1, 'search'), node('dup', 1, 'pricing')],
        [link('home0', 'dup', 40n)],
      ),
    )

    expect(graph.collapsedNodes).toBe(1)
  })

  it('names the overflow bucket from is_others, never from the label string', () => {
    const graph = buildSankeyData(
      result([node('home0', 0, 'home'), node('o1', 1, '$others', true), node('real1', 1, '$others')], []),
    )

    expect(graph.nodes[1]).toMatchObject({ name: '(others)', isOthers: true })
    expect(graph.nodes[2]).toMatchObject({ name: '$others', isOthers: false })
  })

  it('leaves a breadcrumb in the console as well as in the count', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    buildSankeyData(result([node('home0', 0)], [link('home0', 'ghost', 1n)]))

    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})

describe('buildSankeyData for the paths of people', () => {
  const { PICKED, CAME_BACK_LATER, MORE_STEPS, ARRIVED } = UserFlowNode_Role
  const signup = { kind: 'signup' }
  const purchase = { kind: 'purchase' }
  const asked = (query: Parameters<typeof create<typeof UserFlowQuerySchema>>[1]) => create(UserFlowQuerySchema, query)
  const step = (depth: number, label: string, value: bigint, more: { role?: number; ended?: bigint } = {}) => ({
    ...node(`${depth}${label}`, depth, label),
    value,
    ...more,
  })
  // 100 signed up. 40 bought, 30 of them at once, and 10 looked at something first.
  const between = (more: { arrived: bigint } = { arrived: 40n }) =>
    create(UserFlowResultSchema, {
      nodes: [
        step(0, 'signup', 40n, { role: PICKED }),
        step(1, '$arrived', 30n, { role: ARRIVED }),
        step(1, '$came_back_later', 7n, { role: CAME_BACK_LATER }),
        step(1, '$more_steps', 3n, { role: MORE_STEPS }),
        step(2, 'purchase', 40n, { role: PICKED }),
      ],
      links: [link('0signup', '1$arrived', 30n)],
      total: 100n,
      pending: 12n,
      finalTime: { seconds: 1_767_225_600n },
      ...more,
    })

  it('says who takes part, and by what each step stands for', () => {
    const { nodes, path, isOlderAnswer } = buildSankeyData(between(), asked({ after: signup, before: purchase }))

    expect(isOlderAnswer).toBe(false)
    expect(nodes.map(({ name, role, people }) => [name, role, people])).toEqual([
      ['signup', PICKED, 40],
      // Whoever is there already has a lane by the name of the event.
      ['purchase', ARRIVED, 30],
      ['came back later', CAME_BACK_LATER, 7],
      ['more steps', MORE_STEPS, 3],
      ['purchase', PICKED, 40],
    ])
    expect(path).toEqual({
      form: 'between',
      didNotArrive: false,
      from: 'signup',
      to: 'purchase',
      total: 100,
      arrived: 40,
      drawn: 40,
      pending: 12,
      finalTime: new Date('2026-01-01T00:00:00Z'),
    })
  })

  it('is about whom it draws: all of them, those who got there, or the others', () => {
    const drawn = (query: Parameters<typeof asked>[0]) => buildSankeyData(between(), asked(query)).path?.drawn

    expect(drawn({ after: signup })).toBe(100)
    expect(drawn({ before: purchase })).toBe(100)
    expect(drawn({ after: signup, before: purchase })).toBe(40)
    expect(drawn({ after: signup, before: purchase, didNotArrive: true })).toBe(60)
  })

  it('says for how many nothing follows', () => {
    const answer = create(UserFlowResultSchema, {
      nodes: [step(0, 'signup', 9n, { role: PICKED, ended: 4n })],
      total: 9n,
    })
    expect(buildSankeyData(answer, asked({ after: signup })).nodes[0]).toMatchObject({ people: 9, ended: 4 })
  })

  // A real event or value can have any name, and the server's own are for reading on, never to be shown.
  it('goes by what a node is, never by its label', () => {
    const answer = create(UserFlowResultSchema, {
      nodes: [step(0, '', 3n, { role: PICKED }), step(1, '$more_steps', 2n), step(1, '$others', 1n)],
      total: 3n,
    })
    const { nodes, path } = buildSankeyData(answer, asked({ after: { filters: [{ property: 'plan' }] } }))

    expect(nodes.map(({ name }) => name)).toEqual(['Any event', '$more_steps', '$others'])
    expect(path?.from).toBe('Any event')
  })

  it("names an event by its own name in a flow by a property, and the steps by the property's", () => {
    const answer = create(UserFlowResultSchema, {
      nodes: [step(0, 'IN', 3n, { role: PICKED }), step(1, 'IN', 2n)],
      total: 3n,
    })
    const byCountry = { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$country' }

    const { nodes } = buildSankeyData(answer, asked({ ...byCountry, after: { kind: 'IN' } }))
    expect(nodes.map(({ name }) => name)).toEqual(['IN', 'India'])
  })

  // It drops the fields it doesn't know, and answers with the start of every visit.
  it('knows the answer of a server that has never heard of them', () => {
    expect(buildSankeyData(WHOLE, asked({ after: signup }))).toMatchObject({ isOlderAnswer: true, path: undefined })
    expect(buildSankeyData(WHOLE, asked({}))).toMatchObject({ isOlderAnswer: false, path: undefined })
    // It has the steps that were to be left out.
    expect(buildSankeyData(WHOLE, asked({ leaveOut: ['home'] })).isOlderAnswer).toBe(true)
    const nobody = create(UserFlowResultSchema, { total: 0n })
    expect(buildSankeyData(nobody, asked({ after: signup }))).toMatchObject({
      isOlderAnswer: false,
      path: { total: 0 },
    })
  })

  it('says how many visits there are in a flow from their start, and how many end at each step', () => {
    const answer = create(UserFlowResultSchema, { nodes: [step(0, 'home', 9n, { ended: 4n })], total: 9n })
    const { nodes, path } = buildSankeyData(answer, asked({}))

    expect(nodes[0]).toMatchObject({ name: 'home', people: 9, ended: 4 })
    expect(path).toEqual({
      form: 'start',
      didNotArrive: false,
      total: 9,
      drawn: 9,
      pending: 0,
      finalTime: null,
    })
  })

  // A server from before it counted them says neither.
  it('leaves such a flow without those numbers as it is', () => {
    const { nodes, path } = buildSankeyData(WHOLE)
    expect(nodes[0]).toEqual({ id: 'home0', name: 'home', stepDepth: 0, isOthers: false })
    expect(path).toBeUndefined()
  })
})

describe('sankeyIncompleteReason', () => {
  it('says nothing about a whole graph', () => {
    expect(sankeyIncompleteReason(buildSankeyData(WHOLE))).toBeNull()
  })

  it('reports dropped transitions', () => {
    const reason = sankeyIncompleteReason(buildSankeyData(result([node('a', 0)], [link('a', 'ghost', 1n)])))

    expect(reason).toContain('1 transition')
    expect(reason).toContain('incomplete')
  })

  it('reports merged duplicate steps', () => {
    const graph = buildSankeyData(result([node('dup', 0, 'a'), node('dup', 0, 'b')], []))

    expect(sankeyIncompleteReason(graph)).toContain('merged')
  })
})

describe('userFlowIncompleteReason', () => {
  const config = (over: Partial<UserFlowConfig> = {}): UserFlowConfig => ({ ...DEFAULT_USER_FLOW_CONFIG, ...over })

  it('never blocks an event-kind flow', () => {
    expect(userFlowIncompleteReason(config())).toBeNull()
  })

  it('asks for a property when nodes are property-shaped', () => {
    expect(userFlowIncompleteReason(config({ nodeKind: UserFlowQuery_NodeKind.PROPERTY }))).toMatch(
      /select a property/i,
    )
  })

  // Mirrors the spec-level CEL rule, so an unsendable name is caught here instead of returning
  // from the wire as a protovalidate error.
  it('rejects a property name the backend would reject', () => {
    const reason = userFlowIncompleteReason(
      config({ nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: 'has space' }),
    )

    expect(reason).toMatch(/letters, numbers/i)
  })

  it('accepts an auto-property with its dollar prefix', () => {
    const ok = config({ nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '$utm_source' })

    expect(userFlowIncompleteReason(ok)).toBeNull()
  })
})

// The dashboard replay path holds a stored spec rather than editor state, and a tile that cannot
// run has to say why on a page that has no query above it.
describe('userFlowSpecIncompleteReason', () => {
  it('asks an unconfigured tile to be configured', () => {
    expect(userFlowSpecIncompleteReason(undefined)).toBe('Configure the flow to start')
    expect(userFlowSpecIncompleteReason({})).toBe('Configure the flow to start')
  })

  it('carries the property reason through from a stored spec', () => {
    const spec = { userFlow: { nodeKind: UserFlowQuery_NodeKind.PROPERTY, nodeProperty: '' } }

    expect(userFlowSpecIncompleteReason(spec)).toMatch(/select a property/i)
  })

  it('passes a runnable stored spec', () => {
    expect(userFlowSpecIncompleteReason({ userFlow: { nodeKind: UserFlowQuery_NodeKind.EVENT_KIND } })).toBeNull()
  })
})

describe('user-flow config round trip', () => {
  const configured: UserFlowConfig = {
    ...DEFAULT_USER_FLOW_CONFIG,
    nodeKind: UserFlowQuery_NodeKind.PROPERTY,
    nodeProperty: '$utm_source',
    groupBy: UserFlowQuery_GroupBy.SESSION,
    scope: {
      kind: 'page_view',
      filters: [
        {
          property: '$os',
          source: PropertySource.AUTO,
          operator: FilterOperator.IN,
          kind: 'multi',
          values: ['ios', 'android'],
        },
      ],
    },
    steps: 9,
  }

  it('restores a configured flow through a serialize round trip', () => {
    expect(parseSerializedUserFlowConfig(serializeUserFlowConfig(configured))).toEqual(configured)
  })

  it('writes no number of steps where nobody picked one, as in the links from before there was a choice', () => {
    const { nodeKind, nodeProperty, groupBy, scope } = DEFAULT_USER_FLOW_CONFIG
    const before = { nodeKind, nodeProperty, groupBy, scope }
    expect(JSON.parse(JSON.stringify(serializeUserFlowConfig(DEFAULT_USER_FLOW_CONFIG)))).toEqual(before)
    expect(parseSerializedUserFlowConfig(before)).toEqual(DEFAULT_USER_FLOW_CONFIG)
  })

  it.each([0, 1, 12, 2.5, -3, '7', null])('reads %j steps as the usual ones, and keeps the rest', steps => {
    expect(parseSerializedUserFlowConfig({ ...configured, steps })).toEqual({ ...configured, steps: 6 })
  })

  // The bug this shape exists for: switching the node kind produces a property flow with no
  // property yet, and rejecting that on read threw away the scope and filters the user had built.
  it('restores a half-configured property flow rather than resetting it', () => {
    const half = { ...configured, nodeProperty: '' }
    const restored = parseSerializedUserFlowConfig(serializeUserFlowConfig(half))

    expect(restored?.scope.kind).toBe('page_view')
    expect(restored?.scope.filters).toHaveLength(1)
    expect(userFlowIncompleteReason(restored as UserFlowConfig)).toMatch(/select a property/i)
  })

  it('refuses a value it cannot read', () => {
    expect(parseSerializedUserFlowConfig({ nodeKind: 'not-an-enum' })).toBeNull()
    expect(parseSerializedUserFlowConfig(null)).toBeNull()
  })

  // A multi filter whose payload is missing would otherwise reach toProtoFilters and produce a
  // filter message with an undefined field: a query that is wrong rather than rejected.
  it('refuses a filter whose payload does not match its kind', () => {
    const bad = serializeUserFlowConfig(configured) as { scope: { filters: unknown[] } }
    bad.scope.filters = [{ property: '$os', source: PropertySource.AUTO, operator: FilterOperator.IN, kind: 'multi' }]

    expect(parseSerializedUserFlowConfig(bad)).toBeNull()
  })
})

// The server counts the moves between the steps.
it.each([
  [2, 1],
  [5, 4],
  [7, 6],
  [11, 10],
])('asks for a flow of %i steps by its %i moves, and reads it back', (steps, maxHops) => {
  expect(buildUserFlowQuery({ ...DEFAULT_USER_FLOW_CONFIG, steps }).maxHops).toBe(maxHops)
  expect(parseUserFlowConfig({ maxHops }).steps).toBe(steps)
})

// It draws 6 of them where none is set.
it.each([undefined, 0, 5])('reads %j moves as the usual steps', maxHops => {
  expect(parseUserFlowConfig({ maxHops }).steps).toBe(6)
})

describe('buildUserFlowQuery', () => {
  it('leaves the server caps unset so it picks its own defaults', () => {
    const query = buildUserFlowQuery(DEFAULT_USER_FLOW_CONFIG)

    expect(query.maxHops).toBe(0)
    expect(query.maxNodes).toBe(0)
    expect(query.maxLinks).toBe(0)
  })

  // The backend rejects a node_property on a non-property flow, so it must not survive a switch
  // back to event-kind nodes.
  it('sends no property when the nodes are event kinds', () => {
    const query = buildUserFlowQuery({ ...DEFAULT_USER_FLOW_CONFIG, nodeProperty: '$utm_source' })

    expect(query.nodeProperty).toBe('')
  })

  it('omits the scope entirely when no event is chosen', () => {
    expect(buildUserFlowQuery(DEFAULT_USER_FLOW_CONFIG).scope).toBeUndefined()
  })

  // The gate trims before testing the pattern, so a padded name is judged runnable. Sending it
  // verbatim then fails the CEL rule the pattern mirrors; the local check exists precisely to
  // stop that reaching the wire. scope.kind is already trimmed on the way out; this matches it.
  // Not reachable from the property picker, but a shared URL carries whatever it was given.
  it('trims a padded property name so the gate and the wire agree', () => {
    const padded: UserFlowConfig = {
      ...DEFAULT_USER_FLOW_CONFIG,
      nodeKind: UserFlowQuery_NodeKind.PROPERTY,
      nodeProperty: '  $utm_source  ',
    }

    expect(userFlowIncompleteReason(padded)).toBeNull()
    expect(buildUserFlowQuery(padded).nodeProperty).toBe('$utm_source')
  })
})

describe('the steps of an answer', () => {
  const { EVENT_KIND, PROPERTY } = UserFlowQuery_NodeKind
  const byEvent = { nodeKind: EVENT_KIND, nodeProperty: '' }
  const byProperty = (nodeProperty: string) => ({ nodeKind: PROPERTY, nodeProperty })

  it.each([
    ['events of both', byEvent, byEvent, true],
    // It is still there for the way back.
    ['events, with a property picked before', { nodeKind: EVENT_KIND, nodeProperty: '$locale' }, byEvent, true],
    ['the same property', byProperty(' $locale '), byProperty('$locale'), true],
    ['another property', byProperty('$locale'), byProperty('$country'), false],
    ['a property instead of events', byProperty('$locale'), byEvent, false],
    ['events instead of a property', byEvent, byProperty('$locale'), false],
    ['no answer yet', byEvent, undefined, false],
  ])('are those of the form or not: %s', (_, form, answered, same) => {
    expect(hasStepsOf({ ...DEFAULT_USER_FLOW_CONFIG, ...form }, answered)).toBe(same)
  })
})

describe('a flow after, before or between events', () => {
  const PRICING: UserFlowScope = {
    kind: 'page_view',
    filters: [
      {
        property: '$pathname',
        source: PropertySource.AUTO,
        operator: FilterOperator.EQUALS,
        kind: 'single',
        value: '/pricing',
      },
    ],
  }
  const BOUGHT: UserFlowScope = { kind: 'purchase', filters: [] }
  const NONE = DEFAULT_USER_FLOW_CONFIG.from
  const flow = (form: PathForm, over: Partial<UserFlowConfig> = {}): UserFlowConfig => ({
    ...DEFAULT_USER_FLOW_CONFIG,
    form,
    from: form === 'before' || form === 'start' ? NONE : PRICING,
    to: form === 'after' || form === 'start' ? NONE : BOUGHT,
    steps: form === 'start' ? 6 : 5,
    ...over,
  })
  const week = create(DurationSchema, { seconds: 604_800n })
  const full = flow('between', { within: week, leaveOut: ['app_open', 'scroll'], didNotArrive: true, steps: 8 })
  const forms: PathForm[] = ['start', 'after', 'before', 'between']

  it.each([...forms.map(form => flow(form)), flow('start', { leaveOut: ['app_open'] }), full])(
    'comes back whole from a query and from an address: $form',
    config => {
      expect(parseUserFlowConfig(buildUserFlowQuery(config))).toEqual(config)
      expect(parseSerializedUserFlowConfig(JSON.parse(JSON.stringify(serializeUserFlowConfig(config))))).toEqual(config)
    },
  )

  it('asks for people, with the number of steps left to the server', () => {
    const query = buildUserFlowQuery(flow('between'))

    // The server refuses a group with either event.
    expect(query.groupBy).toBe(UserFlowQuery_GroupBy.UNSPECIFIED)
    expect(query.maxHops).toBe(0)
    expect(query.after?.kind).toBe('page_view')
    expect(query.after?.filters).toHaveLength(1)
    expect(query.before?.kind).toBe('purchase')
    expect(query.within).toBeUndefined()
  })

  it('asks for nothing of another form', () => {
    const { leaveOut } = full
    const from = buildUserFlowQuery({ ...full, form: 'start' })
    expect(from).toEqual(buildUserFlowQuery({ ...DEFAULT_USER_FLOW_CONFIG, steps: 8, leaveOut }))
    expect(from.leaveOut).toEqual(['app_open', 'scroll'])

    const after = buildUserFlowQuery({ ...full, form: 'after' })
    expect(after.before).toBeUndefined()
    // Only those between two events can miss the second.
    expect(after.didNotArrive).toBe(false)
    expect(after.leaveOut).toEqual(['app_open', 'scroll'])
  })

  it('takes an event of any kind by its filters', () => {
    const anyKind = { ...PRICING, kind: '' }
    const config = flow('after', { from: anyKind, scope: anyKind })

    expect(userFlowIncompleteReason(config)).toBeNull()
    expect(parseUserFlowConfig(buildUserFlowQuery(config))).toEqual(config)
  })

  it.each<[PathForm, Partial<UserFlowConfig>, string | null]>([
    ['after', {}, null],
    ['after', { from: NONE }, 'Pick an event to start'],
    ['before', {}, null],
    ['before', { to: NONE }, 'Pick an event to start'],
    ['between', {}, null],
    ['between', { from: NONE }, 'Pick both events to start'],
    ['between', { to: NONE }, 'Pick both events to start'],
    ['between', { nodeKind: UserFlowQuery_NodeKind.PROPERTY }, 'Select a property to group the flow by'],
    // The events of the other forms don't matter.
    ['start', { from: NONE, to: NONE }, null],
  ])('says of %s with %j what is missing: %s', (form, over, reason) => {
    expect(userFlowIncompleteReason(flow(form, over))).toBe(reason)
  })

  it('is about the same event in the other direction, until it has one of its own', () => {
    const after = withForm({ ...flow('after'), to: NONE }, 'before')
    expect([after.form, after.to]).toEqual(['before', PRICING])

    const before = withForm({ ...flow('before'), from: NONE }, 'after')
    expect([before.form, before.from]).toEqual(['after', BOUGHT])

    // Both are picked already.
    expect(withForm(flow('between'), 'before').to).toBe(BOUGHT)
    expect(withForm(flow('between'), 'after').from).toBe(PRICING)
  })

  it('loses nothing on the way through another form', () => {
    for (const form of forms) expect(withForm(withForm(full, form), 'between')).toEqual(full)
  })

  it('goes on with as many steps as were picked, or as are usual', () => {
    expect(withForm(flow('start'), 'after').steps).toBe(5)
    expect(withForm(flow('after'), 'start').steps).toBe(6)
    expect(withForm(flow('start', { steps: 9 }), 'before').steps).toBe(9)
    // Two events and nothing in between isn't a chart that the server draws.
    expect(withForm(flow('after', { steps: 2 }), 'between').steps).toBe(3)
  })

  it('counts the steps away from an event, and the columns from the start of a visit', () => {
    const labels = (form: PathForm) => userFlowSteps(form).map(({ label, value }) => `${label} is ${value}`)

    expect(labels('start')).toEqual(expect.arrayContaining(['2 is 2', '6 is 6', '11 is 11']))
    expect(labels('after')).toEqual(expect.arrayContaining(['1 is 2', '4 is 5', '10 is 11']))
    expect(labels('between').at(0)).toBe('2 is 3')
    expect(labels('between').at(-1)).toBe('10 is 11')
  })

  it('is called by what it is about, in one sentence', () => {
    expect(forms.map(form => pathTitle(flow(form)))).toEqual([
      '',
      'What people did after page_view',
      'What people did before purchase',
      'What people did between page_view and purchase',
    ])
    expect(pathTitle(full)).toBe('What people did after page_view instead of purchase')
    expect(pathTitle(flow('after', { from: { ...PRICING, kind: '' } }))).toBe('What people did after Any event')
    // The other side is only there between two events.
    expect(pathTitle(flow('after', { didNotArrive: true }))).toBe('What people did after page_view')
  })

  it("knows whose filters the chart's are", () => {
    const kinds = (changes = {}) => forms.map(form => flowFilterKinds(flow(form, changes)))
    expect(kinds()).toEqual([[], [PRICING.kind], [BOUGHT.kind], [PRICING.kind]])
    // Of the steps, only those from the start of a visit are who the chart is about.
    expect(kinds({ scope: { kind: 'scroll', filters: [] } })[0]).toEqual(['scroll'])
  })

  // An event of another form is kept for the way back to it, and the chart has none of it.
  it('names the events that its form has', () => {
    const scope = { kind: 'scroll', filters: [] }
    expect(forms.map(form => flowEventKinds(flow(form, { scope })))).toEqual([
      ['scroll'],
      [PRICING.kind, 'scroll'],
      [BOUGHT.kind, 'scroll'],
      [PRICING.kind, BOUGHT.kind, 'scroll'],
    ])
    expect(flowEventKinds(DEFAULT_USER_FLOW_CONFIG)).toEqual([])
  })

  it.each([
    ['a limit of no time', { within: 0 }, { within: undefined }],
    ['a limit past 30 days', { within: 2_592_001 }, { within: undefined }],
    ['half a second', { within: 0.5 }, { within: undefined }],
    ['steps of no name', { leaveOut: ['', 'scroll'] }, { leaveOut: ['scroll'] }],
    ['the same step twice', { leaveOut: ['scroll', 'scroll'] }, { leaveOut: ['scroll'] }],
    ['a step too few', { steps: 2 }, { steps: 5 }],
  ])('reads an address with %s, and keeps the rest', (_, written, read) => {
    expect(parseSerializedUserFlowConfig({ ...serializeUserFlowConfig(full), ...written })).toEqual({
      ...full,
      ...read,
    })
  })

  it('refuses a form it has never heard of', () => {
    expect(parseSerializedUserFlowConfig({ ...serializeUserFlowConfig(full), form: 'around' })).toBeNull()
  })
})

it.each([
  [0, 0, '0%'],
  [0, 500, '0%'],
  [1, 500, '<1%'],
  [5, 500, '1%'],
  [180, 500, '36%'],
  [500, 500, '100%'],
])('writes %i of %i people as a share, and never as none where there are some', (people, all, share) => {
  expect(partOf(people, all)).toBe(share)
})
