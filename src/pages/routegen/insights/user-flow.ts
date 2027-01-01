import { create, isFieldSet } from '@bufbuild/protobuf'
import { type Duration, DurationSchema } from '@bufbuild/protobuf/wkt'
import { plural, t } from '@lingui/core/macro'
import { z } from 'zod'
import { EventFilterSchema, type PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import {
  type UserFlowNode,
  UserFlowNode_Role,
  type UserFlowQuery,
  UserFlowQuery_GroupBy,
  UserFlowQuery_NodeKind,
  UserFlowQuerySchema,
  type UserFlowResult,
  UserFlowResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, activeFilterSchema } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import { formatCount, formatPercent } from '@/lib/intl'
import { propertyValueLabel } from '@/lib/property-values'
import { FLOW_MAX_HOPS, QUERY_LIMITS } from '@/lib/query-limits'
import { tsToDate, validDate } from '@/lib/timestamp'
import { othersLabel } from './helpers'

export type UserFlowScope = {
  kind: string
  filters: ActiveFilter[]
}

const PATH_FORMS = ['start', 'after', 'before', 'between'] as const

/**
 * What a flow is about: how visits start, or what people did after an event, before one or between two. The first
 * counts visits, the others people.
 */
export type PathForm = (typeof PATH_FORMS)[number]

export type UserFlowConfig = {
  // By itself, since the events of a form are picked after it.
  form: PathForm
  // The event that paths start at, and the one they get to. A form that has no use for one keeps it for the others.
  from: UserFlowScope
  to: UserFlowScope
  // How far from its event a path goes. Without it, as far as the same visit.
  within: Duration | undefined
  // Between two events: the paths of those who didn't get from one to the other.
  didNotArrive: boolean
  nodeKind: UserFlowQuery_NodeKind
  nodeProperty: string
  groupBy: UserFlowQuery_GroupBy
  // The only events that are steps, or all.
  scope: UserFlowScope
  // The names of steps that aren't shown.
  leaveOut: string[]
  // How many columns there are to see. The server counts the moves between them, one fewer.
  steps: number
}

export const DEFAULT_USER_FLOW_SCOPE: UserFlowScope = { kind: '', filters: [] }

// As many as the server draws where a query names no number.
const usualSteps = (form: PathForm) => (form === 'start' ? 6 : 5)

export const DEFAULT_USER_FLOW_CONFIG: UserFlowConfig = {
  form: 'start',
  from: DEFAULT_USER_FLOW_SCOPE,
  to: DEFAULT_USER_FLOW_SCOPE,
  within: undefined,
  didNotArrive: false,
  nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
  nodeProperty: '',
  groupBy: UserFlowQuery_GroupBy.SESSION,
  scope: DEFAULT_USER_FLOW_SCOPE,
  leaveOut: [],
  steps: usualSteps('start'),
}

export const userFlowNodeKinds = () => [
  { label: t`Event kind`, value: UserFlowQuery_NodeKind.EVENT_KIND },
  { label: t`Property`, value: UserFlowQuery_NodeKind.PROPERTY },
]

// Two events take the first column and the last.
const fewestSteps = (form: PathForm) => (form === 'between' ? 3 : 2)
const MOST_STEPS = FLOW_MAX_HOPS + 1

/**
 * The numbers of columns to choose from. An event isn't a step of its own paths, so theirs count from the one beside
 * it.
 */
export const userFlowSteps = (form: PathForm) => {
  const fewest = fewestSteps(form)
  return Array.from({ length: MOST_STEPS - fewest + 1 }, (_, i) => {
    const columns = fewest + i
    return { label: formatCount(form === 'start' ? columns : columns - 1), value: columns }
  })
}

// Any other number means the usual one, so that the rest of a flow is still read.
const readSteps = (steps: unknown, form: PathForm) => {
  const fits = Number.isInteger(steps) && Number(steps) >= fewestSteps(form) && Number(steps) <= MOST_STEPS
  return fits ? Number(steps) : usualSteps(form)
}

export const eventName = (kind?: string) => kind || t`Any event`

/** Whether there is an event: one with a name, or any that its filters pick. */
export const isPicked = ({ kind, filters }: UserFlowScope) => kind.trim() !== '' || filters.length > 0

// The events that a form has a use for.
const eventsOf = ({ form, from, to }: Pick<UserFlowConfig, 'form' | 'from' | 'to'>) => ({
  after: form === 'after' || form === 'between' ? from : undefined,
  before: form === 'before' || form === 'between' ? to : undefined,
})

/** The events that a flow names: those it is about, and the one that its steps are. */
export const flowEventKinds = (config: UserFlowConfig) => {
  const { after, before } = eventsOf(config)
  return [after?.kind, before?.kind, config.scope.kind].flatMap(kind => kind || [])
}

/**
 * The events that the filters of the chart are about, or none for all: of an event's paths that event, and from the
 * start of a visit the steps.
 */
export const flowFilterKinds = (config: UserFlowConfig) => {
  const { after, before } = eventsOf(config)
  const { kind } = after ?? before ?? config.scope
  return kind ? [kind] : []
}

/** What a flow of people is about, as the name of a tile or a picture. Empty for one from the start of a visit. */
export const pathTitle = (
  { form, didNotArrive, ...config }: UserFlowConfig,
  from = eventName(config.from.kind),
  to = eventName(config.to.kind),
) => {
  if (form === 'after') return t`What people did after ${from}`
  if (form === 'before') return t`What people did before ${to}`
  if (form !== 'between') return ''
  return didNotArrive ? t`What people did after ${from} instead of ${to}` : t`What people did between ${from} and ${to}`
}

/** The same flow in another form. */
export const withForm = (config: UserFlowConfig, form: PathForm): UserFlowConfig => {
  const { from, to, steps } = config
  return {
    ...config,
    form,
    // What people did after an event leads to what they did before the same one.
    from: form === 'after' && !isPicked(from) ? to : from,
    to: form === 'before' && !isPicked(to) ? from : to,
    steps: hasUsualSteps(config) ? usualSteps(form) : Math.max(steps, fewestSteps(form)),
  }
}

const userFlowScopeSchema = z.object({
  kind: z.string(),
  filters: z.array(activeFilterSchema),
})

// Restorable: the shape a stored spec or a shared URL must have to be read back at all. It
// deliberately does NOT require a property for property-nodes: "half configured" is a legal state
// the UI produces the moment you switch the node kind, and rejecting it here threw away the
// user's scope and filters on reload. Whether a config can *run* is a different question, below.
const userFlowConfigShape = z.object({
  nodeKind: z.nativeEnum(UserFlowQuery_NodeKind),
  nodeProperty: z.string(),
  groupBy: z.nativeEnum(UserFlowQuery_GroupBy),
  scope: userFlowScopeSchema,
  // Not there for the usual number.
  steps: z.unknown().optional(),
  form: z.enum(PATH_FORMS).default('start'),
  from: userFlowScopeSchema.default(DEFAULT_USER_FLOW_SCOPE),
  to: userFlowScopeSchema.default(DEFAULT_USER_FLOW_SCOPE),
  within: z
    .int()
    .min(1)
    .max(QUERY_LIMITS.flowReach ?? Infinity)
    .optional()
    .catch(undefined),
  leaveOut: z.array(z.string()).default([]),
  didNotArrive: z.boolean().default(false),
})

// Mirrors the spec-level CEL rule `insight_query_spec.user_flow_property_required`, which pairs
// `node_property.size() > 0` with this pattern. Deliberately NOT the field-level constraint on
// UserFlowQuery.node_property: that one ends in `*`, so it also admits the empty string an
// event-kind flow sends, and copying it here would let an unsendable spec reach the wire.
const NODE_PROPERTY_PATTERN = /^\$?[a-zA-Z0-9_.-]+$/

// Why this config can't run yet, or null when it can. One source of truth for the query gate
// (`isUserFlowConfigValid`), the dashboard replay path (`userFlowSpecIncompleteReason`) and the
// message the user reads, so a flow can never be blocked without the UI being able to say why.
// This is the shape topKIncompleteReason established; user flow previously returned a bare
// boolean, so a tile that couldn't run fell through to "adjust the query above" on a dashboard
// that has no query above.
export const userFlowIncompleteReason = (config: UserFlowConfig): string | null => {
  const isMissing = Object.values(eventsOf(config)).some(event => event && !isPicked(event))
  if (isMissing) return config.form === 'between' ? t`Pick both events to start` : t`Pick an event to start`
  if (config.nodeKind !== UserFlowQuery_NodeKind.PROPERTY) return null
  const property = config.nodeProperty.trim()
  if (!property) return t`Select a property to group the flow by`
  if (!NODE_PROPERTY_PATTERN.test(property)) {
    return t`Property names may only contain letters, numbers, dot, dash and underscore`
  }
  return null
}

// Both entry points below funnel nodeKind through this, so a stored spec and a shared URL can't
// disagree about what an out-of-range value means.
const normalizeNodeKind = (kind: UserFlowQuery_NodeKind | undefined) =>
  kind === UserFlowQuery_NodeKind.PROPERTY ? UserFlowQuery_NodeKind.PROPERTY : UserFlowQuery_NodeKind.EVENT_KIND

type EventInit = { kind?: string; filters?: PropertyFilter[] }

// A stored spec's user-flow query, as it arrives from the proto: every field optional, and the filters
// of its events still in wire form.
type UserFlowQueryInit = {
  nodeKind?: UserFlowQuery_NodeKind
  nodeProperty?: string
  groupBy?: UserFlowQuery_GroupBy
  scope?: EventInit
  maxHops?: number
  after?: EventInit
  before?: EventInit
  within?: Duration
  leaveOut?: string[]
  didNotArrive?: boolean
}

/** The event of a stored flow that the filters of its chart are about, or none for the start of a visit. */
export const pickedEvent = (query?: UserFlowQuery) => query?.after ?? query?.before

const readEvent = (event?: EventInit): UserFlowScope => ({
  kind: event?.kind?.trim() ?? '',
  filters: (event?.filters ?? []).map(fromProtoFilter),
})

const formOf = ({ after, before }: Pick<UserFlowQueryInit, 'after' | 'before'>): PathForm => {
  if (after) return before ? 'between' : 'after'
  return before ? 'before' : 'start'
}

// groupBy is pinned to SESSION at both parse boundaries rather than read from the input: GroupBy
// has only UNSPECIFIED and SESSION today, and everything downstream (the "sessions" unit label,
// the node summaries) assumes sessions, while UNSPECIFIED would let the server pick. Note the pin
// lives in the two parsers, not in a helper: buildUserFlowQuery and serializeUserFlowConfig both
// pass config.groupBy through verbatim, so a config built by some future path that skips both
// parsers would not be covered. Add a real GroupBy member and this needs revisiting. It is about the
// start of a visit alone: the other forms count people, and the server takes no group with them.
export const parseUserFlowConfig = (query: UserFlowQueryInit = {}): UserFlowConfig => {
  const form = formOf(query)
  return {
    form,
    from: readEvent(query.after),
    to: readEvent(query.before),
    within: query.within,
    didNotArrive: query.didNotArrive ?? false,
    nodeKind: normalizeNodeKind(query.nodeKind),
    nodeProperty: query.nodeProperty ?? '',
    groupBy: UserFlowQuery_GroupBy.SESSION,
    scope: readEvent(query.scope),
    leaveOut: query.leaveOut ?? [],
    steps: readSteps((query.maxHops ?? 0) + 1, form),
  }
}

const hasUsualSteps = ({ form, steps }: UserFlowConfig) => steps === usualSteps(form)

// What only the paths of an event have. From the start of a visit an address stays as it was before there were any.
const serializePath = (config: UserFlowConfig) => {
  const { after, before } = eventsOf(config)
  return {
    form: config.form,
    from: after,
    to: before,
    within: config.within && Number(config.within.seconds),
    didNotArrive: (config.form === 'between' && config.didNotArrive) || undefined,
  }
}

export const serializeUserFlowConfig = (config: UserFlowConfig) => ({
  nodeKind: config.nodeKind,
  nodeProperty: config.nodeProperty,
  groupBy: config.groupBy,
  scope: config.scope,
  steps: hasUsualSteps(config) ? undefined : config.steps,
  leaveOut: config.leaveOut.length > 0 ? config.leaveOut : undefined,
  ...(config.form !== 'start' && serializePath(config)),
})

// Restores as much as the value legitimately carries; null means genuinely unreadable, which is
// what the caller surfaces as a warning. An incomplete-but-well-formed config restores fine and
// is stopped later by isUserFlowConfigValid.
export const parseSerializedUserFlowConfig = (value: unknown): UserFlowConfig | null => {
  const parsed = userFlowConfigShape.safeParse(value)
  if (!parsed.success) return null
  const { form, from, to, scope, steps, within, leaveOut } = parsed.data
  const trimmed = (event: UserFlowScope) => ({ ...event, kind: event.kind.trim() })
  return {
    ...parsed.data,
    nodeKind: normalizeNodeKind(parsed.data.nodeKind),
    groupBy: UserFlowQuery_GroupBy.SESSION,
    from: trimmed(from),
    to: trimmed(to),
    scope: trimmed(scope),
    within: within === undefined ? undefined : create(DurationSchema, { seconds: BigInt(within) }),
    leaveOut: [...new Set(leaveOut.filter(Boolean))].slice(0, QUERY_LIMITS.flowLeftOut),
    steps: readSteps(steps, form),
  }
}

export const isUserFlowConfigValid = (config: UserFlowConfig) => userFlowIncompleteReason(config) === null

// The dashboard replay path, which holds a stored spec rather than editor state.
export const userFlowSpecIncompleteReason = (spec?: { userFlow?: UserFlowQueryInit }) => {
  if (!spec?.userFlow) return t`Configure the flow to start`
  return userFlowIncompleteReason(parseUserFlowConfig(spec.userFlow))
}

// Trimmed for the same reason scope.kind is: userFlowIncompleteReason trims before testing
// NODE_PROPERTY_PATTERN, so a padded name is judged runnable here and then rejected by the CEL
// rule that pattern mirrors. Sending it verbatim is the one way this local gate can pass and
// the wire still fail.
export const userFlowNodeProperty = (config: UserFlowConfig) =>
  config.nodeKind === UserFlowQuery_NodeKind.PROPERTY ? config.nodeProperty.trim() : ''

/** Whether an answer's steps are of the kind that the form asks for. If not, their names are none of the form's. */
export const hasStepsOf = (config: UserFlowConfig, answered?: Pick<UserFlowQuery, 'nodeKind' | 'nodeProperty'>) =>
  answered?.nodeKind === config.nodeKind && answered.nodeProperty === userFlowNodeProperty(config)

const toEvent = ({ kind, filters }: UserFlowScope) =>
  create(EventFilterSchema, { kind: kind.trim(), filters: toProtoFilters(filters) })

export const buildUserFlowQuery = (config: UserFlowConfig) => {
  const { form, scope } = config
  const { after, before } = eventsOf(config)
  // What a form has no use for isn't written out, or this would differ from the same question of an assistant.
  const ofPeople = form !== 'start' && {
    groupBy: undefined,
    after: after && toEvent(after),
    before: before && toEvent(before),
    within: config.within,
    didNotArrive: (form === 'between' && config.didNotArrive) || undefined,
  }
  return create(UserFlowQuerySchema, {
    nodeKind: config.nodeKind,
    nodeProperty: userFlowNodeProperty(config),
    groupBy: config.groupBy,
    scope: isPicked(scope) ? toEvent(scope) : undefined,
    // Written out, the usual number would be another query, which no stored answer is for.
    maxHops: hasUsualSteps(config) ? 0 : config.steps - 1,
    maxNodes: 0,
    maxLinks: 0,
    leaveOut: config.leaveOut,
    ...ofPeople,
  })
}

// A node carries stepDepth (the 0-based Sankey column from the server) so the chart pins columns
// to actual flow steps instead of recomputing them from the graph. The same event at two steps is
// two distinct nodes, which is why a repeat visit does not fold back into a cycle. Links that
// don't span exactly one step are dropped rather than drawn (see spansOneStep below).
export type SankeyNodeDatum = {
  id: string
  name: string
  stepDepth: number
  isOthers: boolean
  // The rest is there only if the server says who takes part. A node stands for a step, with the name of its events or
  // the value of their property for a label, or for what its role says.
  label?: string
  role?: UserFlowNode_Role
  // How many go through it. Its links can have fewer.
  people?: number
  // For how many of them nothing follows or, in what led to an event, nothing came before.
  ended?: number
}

// source/target are *indices into the sibling nodes array*, not ids: the layout reads them
// positionally on every pass, and `noUncheckedIndexedAccess` is off, so the type asserts the
// invariant rather than merely failing to express it. buildSankeyData is the only producer that
// establishes it (both endpoints resolved through nodeIndex before the datum is built) and it also
// guarantees `nodes[target].stepDepth === nodes[source].stepDepth + 1`. Hand-construct at your
// peril: an out-of-range index does not throw, it silently drops the ribbon in layoutSankey's
// final flatMap and leaves the flow accounting wrong.
export type SankeyLinkDatum = {
  source: number
  target: number
  value: number
  sourceName: string
  targetName: string
}

/** Who takes part in a flow, and what they did: people or, from the start of a visit, visits. */
export type PathFigures = {
  form: PathForm
  didNotArrive: boolean
  // The names of the events that it starts at and gets to.
  from: string | undefined
  to: string | undefined
  // For how many seconds a path goes on, or none for as long as the same visit.
  within: number | undefined
  // Everybody who did the event, or the first of the two, or all visits. Of them `arrived` got to the second one.
  total: number
  arrived: number | undefined
  // Whom the chart draws, which is the whole of every share in it.
  drawn: number
  // How many can still change the answer, and when it will be final.
  pending: number
  finalTime: Date | null
}

export type SankeyChartData = {
  nodes: SankeyNodeDatum[]
  links: SankeyLinkDatum[]
  // An older server doesn't say it of a flow of visits.
  path?: PathFigures
}

// What `buildSankeyData` produces: the drawable graph, plus how much of the response it could not
// represent. Both counts have to travel with the data rather than only reaching a log, because the
// flow accounting downstream is derived from the survivors alone and stays internally consistent
// while understating: there is nothing in the rendered chart for a reader to be suspicious of.
export type SankeyGraph = SankeyChartData & {
  droppedLinks: number
  collapsedNodes: number
  // The server is too old for the question: it answered with how visits start, or with the steps that were left out.
  isOlderAnswer?: boolean
}

// Why this graph cannot be trusted in full, or null when it can. The chart renders it as a caption
// so the numbers are never read as exact.
export const sankeyIncompleteReason = ({ droppedLinks, collapsedNodes }: SankeyGraph) => {
  if (droppedLinks > 0 && collapsedNodes > 0) {
    return t`${plural(droppedLinks, {
      one: '# transition',
      other: '# transitions',
    })} could not be drawn and ${plural(collapsedNodes, {
      one: '# duplicate step was',
      other: '# duplicate steps were',
    })} merged, so flow totals may be incomplete`
  }
  if (droppedLinks > 0) {
    return plural(droppedLinks, {
      one: '# transition could not be drawn, so flow totals may be incomplete',
      other: '# transitions could not be drawn, so flow totals may be incomplete',
    })
  }
  if (collapsedNodes > 0) {
    return plural(collapsedNodes, {
      one: '# duplicate step was merged, so flow totals may be incomplete',
      other: '# duplicate steps were merged, so flow totals may be incomplete',
    })
  }
  return null
}

/** A part of everybody in whole percent. Only nobody at all reads 0. */
export const partOf = (people: number, all: number) => {
  const percent = all > 0 ? (people / all) * 100 : 0
  return percent > 0 && percent < 0.5 ? `<${formatPercent(1)}` : formatPercent(percent)
}

/** What a node is called. It goes by is_others and by its role, never by its id or label, which can be any name. */
export const nodeLabel = (
  node: Pick<UserFlowNode, 'label' | 'role'> & Partial<UserFlowNode>,
  { nodeProperty, before }: Pick<UserFlowQuery, 'nodeProperty' | 'before'>,
) => {
  if (node.isOthers) return othersLabel()
  if (node.role === UserFlowNode_Role.CAME_BACK_LATER) return t`came back later`
  if (node.role === UserFlowNode_Role.MORE_STEPS) return t`more steps`
  if (node.role === UserFlowNode_Role.ARRIVED) return eventName(before?.kind)
  // The event itself, also where the steps are values of a property.
  if (node.role === UserFlowNode_Role.PICKED) return eventName(node.label)
  return propertyValueLabel(nodeProperty, node.label) || (node.id ?? '')
}

const pathFigures = (result: UserFlowResult, query: UserFlowQuery): PathFigures => {
  const form = formOf(query)
  const { didNotArrive, after, before } = query
  const total = Number(result.total)
  const arrived = form === 'between' ? Number(result.arrived) : undefined
  let drawn = arrived ?? total
  if (didNotArrive) drawn = total - drawn
  return {
    form,
    didNotArrive,
    from: after && eventName(after.kind),
    to: before && eventName(before.kind),
    within: query.within && Number(query.within.seconds),
    total,
    arrived,
    drawn,
    pending: Number(result.pending),
    finalTime: validDate(tsToDate(result.finalTime)),
  }
}

// The layout draws every link left-to-right from its source column, so a link that does not
// advance exactly one step has no sensible geometry: it would run backwards across the columns
// or sit inside one. The server contract is that every edge spans depth d → d+1, so this drops
// nothing on a correct response; it exists so a response that breaks that contract degrades
// instead of rendering a graph that reads as real.
//
// This replaced a reachability walk that looked for cycles. Depth monotonicity is the stronger
// check (a cycle needs a non-advancing edge, so it cannot survive this) and it needs no traversal.
// The walk also had to sort by value to be deterministic, which quietly reordered the links it
// was documented as leaving alone.
const spansOneStep = (nodes: SankeyNodeDatum[], link: SankeyLinkDatum) =>
  nodes[link.target].stepDepth === nodes[link.source].stepDepth + 1

export const buildSankeyData = (result: UserFlowResult, query = create(UserFlowQuerySchema)): SankeyGraph => {
  // The server says how many people or visits there are, also where there are none. An older one doesn't.
  const path = isFieldSet(result, UserFlowResultSchema.field.total) ? pathFigures(result, query) : undefined
  const isOlderAnswer = !path && (pickedEvent(query) !== undefined || query.leaveOut.length > 0)

  const nodeIndex = new Map<string, number>()
  let collapsedNodes = 0
  const nodes = result.nodes.map((node, index) => {
    // Ids are contracted unique per (depth, label), so a duplicate is a server bug, and the only
    // one that misattributes rather than omits. The map is last-wins, so two steps collapse into
    // one and every link that named the first is silently re-pointed at the second, drawing a real
    // ribbon into a differently-labelled node. It costs no dropped link, so counting drops alone
    // reports a clean graph.
    if (nodeIndex.has(node.id)) collapsedNodes++
    nodeIndex.set(node.id, index)
    const { id, depth, isOthers, label, role, value, ended } = node
    const step = { id, name: nodeLabel(node, query), stepDepth: depth, isOthers }
    return path ? { ...step, label, role, people: Number(value), ended: Number(ended) } : step
  })

  let droppedLinks = 0
  const links = result.links.flatMap(link => {
    const source = nodeIndex.get(link.source)
    const target = nodeIndex.get(link.target)
    if (source === undefined || target === undefined) {
      droppedLinks++
      return []
    }
    const value = Number(link.value)
    if (!Number.isFinite(value) || value <= 0) {
      droppedLinks++
      return []
    }
    const datum = { source, target, value, sourceName: nodes[source].name, targetName: nodes[target].name }
    if (!spansOneStep(nodes, datum)) {
      droppedLinks++
      return []
    }
    return [datum]
  })

  // Losing either of these is not cosmetic: the node summaries derive "continued" and "ended" by
  // subtracting outbound flow from inbound, over exactly these survivors. Quietly dropping a link
  // overstates the drop-off at its source, and the chart stays internally consistent while doing
  // it. The console line is a breadcrumb for whoever chases the mismatch; the counts on the return
  // are what let the UI tell the person reading the chart, which is the part that matters.
  if (droppedLinks > 0 || collapsedNodes > 0) {
    console.warn(
      `user flow: dropped ${droppedLinks} of ${result.links.length} links, ${collapsedNodes} duplicate node ids`,
    )
  }

  return { nodes, links, path, isOlderAnswer, droppedLinks, collapsedNodes }
}
