import { clone, create } from '@bufbuild/protobuf'
import { DurationSchema, timestampDate } from '@bufbuild/protobuf/wkt'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  LogicalOperator,
} from '@/api/genproto/common/v1/filters_pb'
import type { Annotation, ContentLaunchDetails } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { GetEventExplorerRequestSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import {
  AggregationType,
  FilterGroupSchema,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListRequestSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { type ActiveFilter, createFilter, propertySource } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoEventFilters, toProtoFilters } from '@/components/event-filters/filter-proto'
import { picksVisits } from '@/components/event-filters/visit-filters'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { BREAKDOWN_RESPONSE_LIMIT, filterQuerySearch, INCLUDE_BOTS_PARAM } from '@/hooks/use-filter-query-params'
import { eventKinds } from '@/lib/chart-query-label'
import { onlyBotsFinish, readsBotOnlyData, specReadsBotOnlyData } from '@/lib/crawlers'
import { startOfDay } from '@/lib/date-presets'
import type { FunnelPeople } from '@/lib/funnel-people'
import { autoGranularity, clampGranularity, clampRange } from '@/lib/granularity'
import { isListed, type PathPeople } from '@/lib/path-people'
import { limitViolation, QUERY_LIMITS } from '@/lib/query-limits'
import { countedBy, hasSavedEvent, isSavedKind, type Saved } from '@/lib/saved-events'
import { civilToInstant, floorToZoneBucket, nextZoneBucket, zonedCivil } from '@/lib/timezone'
import { SERVER_BREAKDOWN_LIMIT } from '@/pages/routegen/dashboards/constants'
import { parseSpec, parseSpecPropFilters } from '@/pages/routegen/dashboards/query'
import { DAY_MS, HOUR_MS, noteSpan, startsDay } from '@/pages/routegen/insights/charts/note-ranges'
import { eventEntryCap } from '@/pages/routegen/insights/constants'
import { isChosen, takesAnyEvent } from '@/pages/routegen/insights/event-rows'
import { parseFormula, rowsRead } from '@/pages/routegen/insights/formula'
import { hasBreakdown, isOthersBreakdown } from '@/pages/routegen/insights/helpers'
import type { Look } from '@/pages/routegen/insights/look'
import { hasValues } from '@/pages/routegen/insights/retention-totals'
import { isSessionMeasure } from '@/pages/routegen/insights/sessions'
import { DEFAULT_TOP_K } from '@/pages/routegen/insights/top-k'
import { DEFAULT_USER_FLOW_SCOPE, pickedEvent, userFlowSpecIncompleteReason } from '@/pages/routegen/insights/user-flow'
import { boardRangeStart } from '@/pages/routegen/insights/weekday-hour-view'
import { AI_CHANNEL } from '@/pages/routegen/overview/ai-referrers'
import { eventConditionRequest } from '@/pages/routegen/profiles/_event'

const { TRENDS, FUNNEL, RETENTION, USER_FLOW, TOP_K, MAP, HOW_OFTEN, WEEKDAY_HOUR, NEW_AND_LOST } = InsightType

// What the insights page shows for a chart. A ranking, a map or a user flow can count any event by some filters, and
// the page has no row for an event without a name. So those filters join the chart's own, which asks for the same. Not
// in a flow with an event of its own, which the chart's filters are about.
const pageState = (spec: InsightQuerySpec, saved?: Saved) => {
  const state = parseSpec(spec, saved)
  const scope = (spec.topK ?? spec.map ?? spec.userFlow)?.scope
  if (!scope || scope.kind || pickedEvent(spec.userFlow)) return state
  return {
    ...state,
    propFilters: [...state.propFilters, ...scope.filters.map(fromProtoFilter)],
    userFlowConfig: { ...state.userFlowConfig, scope: DEFAULT_USER_FLOW_SCOPE },
  }
}

interface LinkOptions {
  // The page starts a chart with a whole bucket, unless it is to start exactly where the range does.
  exactStart?: boolean
  // The project's, for a chart that can have one. Without them, the bots it needs would be in the address as a choice.
  saved?: Saved
  // How the chart is drawn where the link is, and whether beside the period before. A link that asks something else has
  // neither: the page then draws it plainly.
  look?: Look
  comparePrior?: boolean
}

// The insights page's URL query (`?<this>`) that draws a chart's query over a range.
export const insightsSearchFromSpec = (
  spec: InsightQuerySpec,
  range: { from: Date; to: Date },
  granularity: Granularity,
  { exactStart = false, saved, look, comparePrior }: LinkOptions = {},
) => {
  const { eventEntries, topK, map, includeBots, ...state } = pageState(spec, saved)
  const search = filterQuerySearch(new URL(window.location.origin), {
    ...state,
    // A trend in the form, but the address says what is drawn.
    insightType: spec.insightType === WEEKDAY_HOUR ? WEEKDAY_HOUR : state.insightType,
    eventFilters: eventEntries,
    topK: state.insightType === TOP_K ? topK : undefined,
    map: state.insightType === MAP ? map : undefined,
    breakdownLimit: spec.breakdownLimit || SERVER_BREAKDOWN_LIMIT,
    nestBreakdowns: spec.nestBreakdowns,
    look,
    comparePrior,
    timeRange: range,
    exactStart,
    granularity,
  })
  const params = new URLSearchParams(search)
  if (includeBots) params.set(INCLUDE_BOTS_PARAM, '1')
  return params.toString()
}

const isEither = (operator: LogicalOperator, joined: unknown[]) => operator === LogicalOperator.OR && joined.length > 1

// Whether a chart takes what matches either of two filters. No page's address can ask for that.
export const takesEither = ({ filterGroups, filterGroupsOperator }: InsightQuerySpec) => {
  const groups = filterGroups.filter(({ filters }) => filters.length > 0)
  return isEither(filterGroupsOperator, groups) || groups.some(({ operator, filters }) => isEither(operator, filters))
}

// Whether a chart's own filters pick whole visits. No event can be asked for the visit it was in.
const isOfVisits = ({ filterGroups }: InsightQuerySpec) => filterGroups.some(({ filters }) => filters.some(picksVisits))

const isOver = (items: readonly unknown[], most: number | undefined) => most !== undefined && items.length > most

// Whether the insights page has controls for all of a chart's query. Where it hasn't, it would draw other numbers.
const drawnByInsights = (spec: InsightQuerySpec) => {
  if (takesEither(spec)) return false
  // It draws as many events at a step of a flow, and as many links, as the server does by itself.
  const { maxNodes, maxLinks } = spec.userFlow ?? {}
  if (maxNodes || maxLinks) return false
  const { eventEntries, propFilters } = pageState(spec)
  // It keeps only the first events its kind of chart takes.
  if (isOver(eventEntries, eventEntryCap(spec.insightType))) return false
  // It writes every group's filters as one, which takes only so many.
  if (isOver(propFilters, QUERY_LIMITS.groupFilters)) return false
  if ([USER_FLOW, TOP_K, MAP].includes(spec.insightType)) return true
  // It has no list of the pages that visits began or ended on.
  if (spec.session) return spec.insightType === TRENDS && isSessionMeasure(spec.session.metric)
  if (takesAnyEvent(spec.insightType)) return spec.events.length > 0 && spec.events.every(({ event }) => event)
  // A retention row can ask about filters alone.
  if (spec.insightType === RETENTION) {
    const rows = spec.retentionSpend ? [...spec.events, spec.retentionSpend] : spec.events
    return spec.events.length > 0 && rows.every(({ event }) => isChosen(event))
  }
  return [FUNNEL, HOW_OFTEN].includes(spec.insightType) && eventKinds(spec).length > 0
}

// The least that a note's chart has on either side of it, in buckets, and how long those are at most.
const BUCKETS_AROUND = 3
const BUCKET_MS: Partial<Record<Granularity, number>> = {
  [Granularity.HOUR]: HOUR_MS,
  [Granularity.DAY]: DAY_MS,
  [Granularity.WEEK]: 7 * DAY_MS,
  [Granularity.MONTH]: 31 * DAY_MS,
}

// Whole buckets of the project's zone, from the one that from is in to the one that until is in.
const wholeBuckets = (from: Date, until: Date, granularity: Granularity, timeZone: string) => {
  const last = floorToZoneBucket(until, granularity, timeZone)
  const after = nextZoneBucket(last, granularity, timeZone) ?? last
  return { from: floorToZoneBucket(from, granularity, timeZone), to: new Date(after.getTime() - 1) }
}

// The window that a note's chart opens with: whole buckets of the project's zone, with a tenth of a range's length on
// either side of it, or three buckets where those are longer. It ends with the bucket that has begun, unless the note
// is later still.
const windowAround = (note: Annotation, timeZone: string) => {
  const now = new Date()
  const { start, end } = noteSpan(note, now)
  const length = end.getTime() - start.getTime()
  // A range is over at its end, which can be the start of a bucket it has no part of.
  const last = length === 0 ? start.getTime() : end.getTime() - 1

  const widened = (by: number) => ({ from: new Date(start.getTime() - by), to: new Date(last + by) })
  const granularity = length === 0 ? Granularity.DAY : autoGranularity(widened(length / 10))
  const { from, to } = widened(Math.max(length / 10, BUCKETS_AROUND * (BUCKET_MS[granularity] ?? 0)))

  const until = Math.min(to.getTime(), Math.max(last, now.getTime()))
  const whole = wholeBuckets(from, new Date(until), granularity, timeZone)
  return { range: clampRange(whole) ?? whole, granularity }
}

// The insights page with the chart that a note was written on, around the note. None for a note without a chart, or
// with one which that page can't draw.
export const noteChartHref = (note: Annotation, timeZone: string, saved?: Saved) => {
  const { chartQuery } = note
  if (!chartQuery) return undefined
  const { range, granularity } = windowAround(note, timeZone)
  return chartHref(chartQuery, range, granularity, { saved })
}

// The insights page drawing a chart's query, or none where that page would draw other numbers. Nor is there one for a
// chart over a limit, which runs nowhere: its tile says so by the same check.
export const chartHref = (
  spec: InsightQuerySpec,
  range: { from: Date; to: Date },
  granularity: Granularity,
  options?: LinkOptions,
) => {
  if (!drawnByInsights(spec) || limitViolation(InsightQuerySpecSchema, spec)) return undefined
  return `/insights?${insightsSearchFromSpec(spec, range, granularity, options)}`
}

// How long people have from one step of a funnel to the next. None where a path can't take as long: whoever needed more
// time got there in the funnel, and would be among those who didn't. Without a limit of its own a funnel ends with its
// dates, and a path goes on after them. So only in dates that run to today are both about the same people, and whole
// days are as good as the exact time.
const timeLimit = ({ conversionWindow }: InsightQuerySpec, { from, to }: { from: Date; to: Date }) => {
  const longest = (QUERY_LIMITS.flowReach ?? Infinity) * 1000
  const within = (time: number) => create(DurationSchema, { seconds: BigInt(time / 1000) })
  if (conversionWindow) {
    const time = Number(conversionWindow.seconds) * 1000
    return time > longest ? undefined : within(time)
  }
  if (to < startOfDay(new Date())) return undefined
  // The last 30 days are the 30 before today, and its hours so far. Rounded, since the clocks can change in them.
  const daysBefore = Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY_MS)
  if (daysBefore * DAY_MS > longest) return undefined
  return within(Math.min(Math.ceil((to.getTime() - from.getTime()) / DAY_MS) * DAY_MS, longest))
}

export interface InsteadLink {
  href: string
  // Whether the page has people whom the funnel doesn't count, since they skipped its earlier steps. Paths know only
  // the step before.
  hasSkippers: boolean
}

/**
 * The insights page with what people did who got to the step before one of a funnel, and not to that one. Steps count
 * from 1. A funnel asks the chart's filters of every step, and paths only of the first event, so both events get them.
 * None where a path can't ask for the same: a funnel that counts each try, a saved event, filters by visits, or filters
 * of which one is enough.
 */
export const insteadLink = (
  funnel: InsightQuerySpec,
  step: number,
  range: { from: Date; to: Date },
): InsteadLink | undefined => {
  const [from, to] = funnel.events.slice(step - 2, step).map(({ event }) => event)
  const within = timeLimit(funnel, range)
  if (step < 2 || !from || !to || !within || isSavedKind(from.kind) || isSavedKind(to.kind)) return undefined
  if (funnel.sameProperties.length > 0 || takesEither(funnel) || isOfVisits(funnel)) return undefined
  const filtered = ({ kind, filters }: EventFilter) => ({
    kind,
    filters: [...filters, ...funnel.filterGroups.flatMap(({ filters }) => filters)],
  })
  const spec = create(InsightQuerySpecSchema, {
    insightType: USER_FLOW,
    userFlow: {
      nodeKind: UserFlowQuery_NodeKind.EVENT_KIND,
      after: filtered(from),
      before: filtered(to),
      within,
      didNotArrive: true,
    },
    includeBots: funnel.includeBots,
    includeCookieless: funnel.includeCookieless,
  })
  if (userFlowSpecIncompleteReason(spec)) return undefined
  const href = chartHref(spec, range, autoGranularity(range), { exactStart: true })
  return href === undefined ? undefined : { href, hasSkippers: step > 2 }
}

// A page that lists events or people, and the bots switch as the tile has it: undefined where the page includes bots by
// itself.
export interface ListTarget {
  href: string
  includeBots: boolean | undefined
}

// The pages that a tile's menu opens. One is missing where that page can't ask for what the tile counts. Events can still
// list a little more, which nothing there can leave out: visitors without cookies, whom a chart of people may not count,
// and the events of a session that a chart left out because a bot was in it.
export interface TileLinks {
  insights?: string
  events?: ListTarget
  people?: ListTarget
}

export const listTarget = (
  page: '/events' | '/profiles',
  state: {
    eventFilters: EventFilterEntry[]
    propFilters: ActiveFilter[]
    funnelPeople?: FunnelPeople
    pathPeople?: PathPeople
    timeRange: { from: Date; to: Date }
  },
  includeBots: boolean | undefined,
): ListTarget => {
  const params = new URLSearchParams(filterQuerySearch(new URL(window.location.origin), state))
  if (includeBots) params.set(INCLUDE_BOTS_PARAM, '1')
  return { href: `${page}?${params}`, includeBots }
}

// The rows of a chart that it draws, by themselves or in a formula. Adding a formula hides every row, and one that no
// formula reads is nowhere on the chart. Until a formula draws, none is hidden.
const drawnRows = ({ events, formulas }: InsightQuerySpec) => {
  const nodes = formulas.flatMap(({ expression }) => {
    const parsed = parseFormula(expression, events.length)
    return 'node' in parsed ? [parsed.node] : []
  })
  const read = new Set(nodes.flatMap(rowsRead))
  return nodes.length > 0 ? events.filter(({ hidden }, row) => !hidden || read.has(row)) : events
}

const ANY_EVENT = create(EventFilterSchema)

const scopesOf = (spec: InsightQuerySpec) => {
  const { after, before } = spec.userFlow ?? {}
  if (after || before) return [after, before].filter(event => event !== undefined)
  const scoped = spec.session ?? spec.topK ?? spec.map ?? spec.userFlow
  return scoped ? [scoped.scope] : drawnRows(spec).map(({ event }) => event)
}

// What a tile counts, each once: the events of its sessions, its ranking, map or user flow, or of each row. One
// without a kind is any event, by its filters. A saved event gives way to the ones that it counts, and with one of which
// nobody knows them, there are none at all.
const subjectsOf = (spec: InsightQuerySpec, saved?: Saved) => {
  const counted = scopesOf(spec).map(scope => countedBy(scope ?? ANY_EVENT, saved))
  if (counted.some(events => events.length === 0)) return []
  const subjects = counted.flat().map(({ kind, filters }) => ({ kind, filters: filters.map(fromProtoFilter) }))
  return [...new Map(subjects.map(subject => [JSON.stringify(subject), subject])).values()]
}

// A flow that starts at an event, with the chart's filters on that one, which they are about. Filters by visits stay the
// chart's.
const filteredAtStart = (spec: InsightQuerySpec) => {
  if (!spec.userFlow?.after) return spec
  const own = clone(InsightQuerySpecSchema, spec)
  const filters = own.filterGroups.flatMap(({ filters }) => filters)
  own.userFlow?.after?.filters.push(...filters.filter(filter => !picksVisits(filter)))
  own.filterGroups = [create(FilterGroupSchema, { filters: filters.filter(picksVisits) })]
  return own
}

// The Events page with what a tile counts, over a range that starts where the tile's first bucket does.
const eventsLink = (chart: InsightQuerySpec, range: { from: Date; to: Date }, saved?: Saved): TileLinks['events'] => {
  // Its second event counts up to now, so a list that ends with the chart's range could leave some out.
  if (hasValues(chart) || takesEither(chart)) return undefined
  // A flow asks only its first event for the visit, and a list would ask both.
  if (chart.userFlow?.after && chart.userFlow.before && isOfVisits(chart)) return undefined
  const spec = filteredAtStart(chart)
  const subjects = subjectsOf(spec, saved)
  const any = subjects.find(({ kind }) => !kind)
  // It lists the events it names, or any event, never both.
  if (subjects.length === 0 || (any && subjects.length > 1)) return undefined

  const eventFilters = any ? [] : subjects.map(({ kind, filters }) => createEntry(kind, { filters }))
  const propFilters = [...parseSpecPropFilters(spec), ...(any?.filters ?? [])]
  // limitViolation knows the limits inside the two lists, not how long each can be.
  if (isOver(eventFilters, QUERY_LIMITS.explorerEvents) || isOver(propFilters, QUERY_LIMITS.explorerFilters)) {
    return undefined
  }
  const events = toProtoEventFilters(eventFilters)
  const asked = create(GetEventExplorerRequestSchema, { events, propertyFilters: toProtoFilters(propFilters) })
  if (limitViolation(GetEventExplorerRequestSchema, asked)) return undefined

  const kinds = eventFilters.map(({ kind }) => kind)
  const forced = readsBotOnlyData(kinds, [...propFilters, ...eventFilters.flatMap(({ filters }) => filters)])
  const includeBots = forced ? undefined : spec.includeBots || specReadsBotOnlyData(spec)
  return listTarget('/events', { eventFilters, propFilters, timeRange: range }, includeBots)
}

// Whether a chart follows people from event to event, or from week to week, so that no list of events or people is what
// it counts.
const followsPeople = ({ insightType }: InsightQuerySpec) =>
  [FUNNEL, RETENTION, USER_FLOW, NEW_AND_LOST].includes(insightType)

// The drawn row whose measure each person gets a number by. None where the rows measure the event in several ways: of an
// amount over a count, neither is what the chart shows. A row of unique users counts the people themselves, so it leaves
// their number to the rest.
const measuredRow = (spec: InsightQuerySpec) => {
  const rows = drawnRows(spec)
  const rest = rows.filter(({ aggregation }) => aggregation !== AggregationType.UNIQUE_USERS)
  const [row, ...others] = rest.length > 0 ? rest : rows
  const isShared = others.every(
    ({ aggregation, aggregationProperty, percentile }) =>
      aggregation === row.aggregation &&
      aggregationProperty === row.aggregationProperty &&
      percentile === row.percentile,
  )
  return isShared ? row : undefined
}

// The Profiles page with everybody who did a tile's one event, over a range that starts where the tile's first bucket
// does. Each comes with the tile's own measure where people can have one, or else with how often they did it. None for a
// chart that follows people from event to event, or counts several.
const peopleLink = (spec: InsightQuerySpec, range: { from: Date; to: Date }, saved?: Saved): TileLinks['people'] => {
  const { topK, map } = spec
  const [subject, ...others] = subjectsOf(spec, saved)
  if (!subject || others.length > 0 || followsPeople(spec) || takesEither(spec)) return undefined
  if (topK?.dimension === TopKQuery_Dimension.USER) return undefined

  // All of them on the event, a trait's too. The page's own read a person's latest values, so a country there is where
  // they are now.
  const filters = [...subject.filters, ...parseSpecPropFilters(spec)]
  // Only bots have these.
  if (readsBotOnlyData([subject.kind], filters)) return undefined

  const row = measuredRow(spec)
  const { metric, metricProperty } = topK ??
    map ?? { metric: row?.aggregation, metricProperty: row?.aggregationProperty }
  const entry = createEntry(subject.kind, {
    filters,
    aggregation: metric,
    aggregationProperty: metricProperty,
    percentile: row?.percentile,
  })
  const asked = create(ListRequestSchema, { eventCondition: eventConditionRequest(entry, range) })
  if (limitViolation(ListRequestSchema, asked)) return undefined

  const includeBots = spec.includeBots || specReadsBotOnlyData(spec)
  return listTarget('/profiles', { eventFilters: [entry], propFilters: [], timeRange: range }, includeBots)
}

// The Profiles page with whom a funnel counts at a step: by its whole query, so that they are the same people. It has
// bots in it where the funnel does, whatever the page's switch says.
const funnelPeopleLink = (
  people: FunnelPeople,
  range: { from: Date; to: Date },
  saved?: Saved,
): TileLinks['people'] => {
  // What a saved event counts could be what only bots send.
  if (hasSavedEvent(people.spec) && !saved) return undefined
  if (onlyBotsFinish(people.spec, saved) || isOthersBreakdown(people.part ?? {})) return undefined
  const state = { eventFilters: [], propFilters: [], funnelPeople: people, timeRange: range }
  return listTarget('/profiles', state, undefined)
}

// The Profiles page with whom a flow of people counts at a place: by its whole query, so that they are the same people.
// It has bots in it where the flow does, whatever the page's switch says.
const pathPeopleLink = (people: PathPeople, range: { from: Date; to: Date }): TileLinks['people'] => {
  const { spec, node, next } = people
  if (specReadsBotOnlyData(spec) || !isListed(node) || (next && !isListed(next))) return undefined
  return listTarget('/profiles', { eventFilters: [], propFilters: [], pathPeople: people, timeRange: range }, undefined)
}

// Where a tile's menu leads, over the window it covers. A list on the Overview leaves out the page's filter on its own
// property, so it passes what the whole page asks as `pageSpec`, for the events and the people. `saved` is for a tile that
// can have a saved event, whose events and people are missing without it (and see LinkOptions).
export const tileLinks = (
  spec: InsightQuerySpec,
  {
    range,
    granularity,
    timeZone,
    saved,
    look,
    comparePrior,
  }: {
    range: { from: Date; to: Date }
    granularity: Granularity
    timeZone: string
  } & Pick<LinkOptions, 'saved' | 'look' | 'comparePrior'>,
  pageSpec = spec,
): TileLinks => {
  const asked = { from: boardRangeStart(spec.insightType, range, granularity, timeZone), to: range.to }
  // The insights page starts a chart on a whole bucket too, but these two have none there.
  const hasNoBuckets = spec.insightType === HOW_OFTEN || spec.insightType === WEEKDAY_HOUR
  return {
    insights: chartHref(spec, hasNoBuckets ? asked : range, granularity, { saved, look, comparePrior }),
    events: eventsLink(pageSpec, asked, saved),
    people: peopleLink(pageSpec, asked, saved),
  }
}

// The pages that a part of a chart opens, each missing as a tile's is.
export type PartLinks = Pick<TileLinks, 'events' | 'people'> & {
  // Insights, with what those did who dropped off before a step of a funnel.
  instead?: InsteadLink
}

// What one line, bar, row or country of a chart counts, one step of a funnel, or one place in the paths of an event.
export interface ChartPart {
  // The events of the chart's query that it counts, by their index there, or all of them.
  events?: number[]
  // Its kind, where the query takes any event.
  kind?: string
  // The value it has in each property the chart is split by, empty for the events without the property.
  values?: Record<string, string>
  // The people on one side of a funnel's step. Nothing else of a funnel leads anywhere.
  funnel?: Pick<FunnelPeople, 'side' | 'step'>
  // The people at a place in the paths of an event. Nothing else of those leads anywhere.
  path?: Omit<PathPeople, 'spec'>
}

// A chart's query with only what a part of it counts. It keeps its splits, by which a chart can have bots in it.
const narrowedTo = ({ events, kind, values = {} }: ChartPart, spec: InsightQuerySpec) => {
  const own = clone(InsightQuerySpecSchema, spec)
  const named = (scope?: EventFilter) =>
    kind && !scope?.kind ? create(EventFilterSchema, { kind, filters: scope?.filters }) : scope
  if (events) {
    own.events = own.events.filter((_, index) => events.includes(index))
    // Their letters are places among all of the rows.
    own.formulas = []
  }
  for (const entry of own.events) entry.event = named(entry.event)
  if (own.topK) own.topK.scope = named(own.topK.scope)

  const split = Object.entries(values).map(([property, value]) =>
    createFilter(property, propertySource(property), value ? FilterOperator.EQUALS : FilterOperator.IS_NOT_SET, value),
  )
  const filters = new Map([...parseSpecPropFilters(spec), ...split].map(filter => [JSON.stringify(filter), filter]))
  // One group for all of them: beside a group of the chart's own, the operator that joins groups would come to count.
  own.filterGroups = [
    create(FilterGroupSchema, { operator: LogicalOperator.AND, filters: toProtoFilters([...filters.values()]) }),
  ]
  return own
}

// Where one part of a chart leads, or all of it, over some of its time. A session goes by its first page or its last,
// while Events would list every view of that page. And no filter asks for what a split has outside its top values. A
// ranking marks that row by itself, so a value of the same name is one like any other there.
export const partLinks = (
  spec: InsightQuerySpec,
  range: { from: Date; to: Date },
  part: ChartPart = {},
  saved?: Saved,
): PartLinks => {
  const { values = {}, funnel, path } = part
  if (funnel) {
    // Paths can't ask for the people in one part of a split.
    if (hasBreakdown(values)) return { people: funnelPeopleLink({ spec, ...funnel, part: values }, range, saved) }
    return {
      people: funnelPeopleLink({ spec, ...funnel }, range, saved),
      instead: funnel.side === 'before' ? insteadLink(spec, funnel.step, range) : undefined,
    }
  }
  if (path) return { people: pathPeopleLink({ spec, ...path }, range) }
  if (followsPeople(spec) || takesEither(spec)) return {}
  if (spec.breakdowns.length > 0 && isOthersBreakdown(values)) return {}
  if (spec.session && hasBreakdown(values)) return {}
  const own = narrowedTo(part, spec)
  return { events: eventsLink(own, range, saved), people: peopleLink(own, range, saved) }
}

/**
 * The one event that a chart is about, with every filter on it. None where it counts several, any, a saved one, or
 * sessions, or only what happened in some visits.
 */
export const chartEvent = (spec: InsightQuerySpec): EventFilter | undefined => {
  const [subject, ...others] = subjectsOf(spec)
  if (!subject?.kind || others.length > 0 || spec.session || followsPeople(spec) || takesEither(spec)) return undefined
  if (isOfVisits(spec)) return undefined
  const filters = toProtoFilters([...subject.filters, ...parseSpecPropFilters(spec)])
  return create(EventFilterSchema, { kind: subject.kind, filters })
}

const auto = (property: string, operator: FilterOperator) => ({ property, source: PropertySource.AUTO, operator })
const is = (property: string, value: string): ActiveFilter => ({
  ...auto(property, FilterOperator.EQUALS),
  kind: 'single',
  value,
})

// How much of a path or an id the server keeps in a note, in characters.
const KEPT = 100
const mayBeCut = (value: string) => [...value].length >= KEPT

// The page views that one of pug's notes counted, by their filters. A burst's take in some more: it counted only
// visitors who were new then, which no filter can ask for. None for a best day, a drop or a cookieless shift: those
// count the visitors of every kind of event, which no page does.
const notedViews = ({ details }: Annotation): ActiveFilter[] | undefined => {
  if (details.case === 'trafficSource') {
    const { referrerDomain } = details.value
    return referrerDomain ? [is('$referrerDomain', referrerDomain)] : undefined
  }
  if (details.case === 'milestone') {
    // pug goes by referrer or utm_source, from the lists that make this channel. An address can't ask for either one.
    return details.value.milestone.case === 'firstAiVisit' ? [is('$channel', AI_CHANNEL)] : undefined
  }
  if (details.case === 'pageLaunch') {
    const { path } = details.value
    if (!path || mayBeCut(path)) return undefined
    // pug counts a page's views with a slash after its path and without.
    const bare = path.replace(/\/$/, '')
    return [{ ...auto('$pathname', FilterOperator.IN), kind: 'multi', values: bare ? [bare, `${bare}/`] : [path] }]
  }
  // Every web page view has a site. The server leaves out a name it finds odd, and nothing says which one that was.
  if (details.case !== 'burst' || !details.value.hostname) return undefined
  const { hostname, browser, browserVersion, os, osVersion, screenSize, timeZone } = details.value
  const setup = {
    $hostname: hostname,
    $browser: browser,
    $browserVersion: browserVersion,
    $os: os,
    $osVersion: osVersion,
    $screenSize: screenSize,
    $timezone: timeZone,
  }
  // What the burst's visitors didn't report is part of their setup too.
  return Object.entries(setup).map(([property, value]) =>
    value ? is(property, value) : { ...auto(property, FilterOperator.IS_NOT_SET), kind: 'presence' },
  )
}

// The people on each version of an app, for pug's note about a new one: on every system it is out on, by the event that
// the Overview counts an app's visitors by.
const versionsChart = ({ details }: Annotation) => {
  const target = details.case === 'release' ? details.value.target : undefined
  const values = target?.case === 'app' ? target.value.platforms.flatMap(({ platform }) => platform || []) : []
  if (values.length === 0) return undefined
  const filters = toProtoFilters([{ ...auto('$platform', FilterOperator.IN), kind: 'multi', values }])
  return create(InsightQuerySpecSchema, {
    insightType: TRENDS,
    events: [{ event: { kind: 'screen_view', filters }, aggregation: AggregationType.UNIQUE_USERS }],
    breakdowns: [{ property: '$appVersion' }],
    breakdownLimit: BREAKDOWN_RESPONSE_LIMIT,
    includeCookieless: true,
  })
}

const viewsChart = (filters: ActiveFilter[]) =>
  create(InsightQuerySpecSchema, {
    insightType: TRENDS,
    events: [
      {
        event: { kind: 'page_view', filters: toProtoFilters(filters) },
        aggregation: AggregationType.UNIQUE_USERS,
      },
    ],
    includeCookieless: true,
  })

// The start of a day of the project's, that many days from the one time is in. Not 24 hours each: some days have 23.
export const dayFrom = (time: Date, days: number, timeZone: string) => {
  const civil = zonedCivil(time, timeZone)
  return civilToInstant({ ...civil, day: civil.day + days, hour: 0, minute: 0, second: 0, ms: 0 }, timeZone)
}

// The window of a chart by day about a span: its own days, and a week before them to see them against.
export const withWeekBefore = ({ from, to }: { from: Date; to: Date }, timeZone: string) =>
  wholeBuckets(dayFrom(from, -7, timeZone), new Date(to.getTime() - 1), Granularity.DAY, timeZone)

// How far a chart by day goes on either side of a note: pug takes a source's usual day from as many days before it.
const DAYS_AROUND = 28
// How long after a burst's last arrival its visitors' page views still count.
const BURST_TAIL_MS = HOUR_MS / 2

// When a note was on, up to its last moment: any but a burst, which ends at its last arrival, ends as the time after it
// begins. So a day's note would end on the day after.
const ownTime = (note: Annotation, timeZone: string, now: Date) => {
  const { start, end } = noteSpan(note, now)
  const isBurst = note.details.case === 'burst'
  return { start, last: !isBurst && startsDay(end, timeZone) ? new Date(end.getTime() - 1) : end }
}

// The systems an app runs on, by which pug tells an app's events from a site's.
const APP_PLATFORMS = ['android', 'fuchsia', 'ios', 'linux', 'macos', 'windows']

// To the app's events with the id that new content has, over the note's time, and to which kinds of event those are, by
// the visitors of its busiest day. A chart by day would need the name of one kind. The events that only showed it are
// among them, and pug left those out of its count.
const contentLinks = (note: Annotation, launch: ContentLaunchDetails, timeZone: string) => {
  const { idProperty, contentId, peakDayStartTime } = launch
  if (!idProperty || !contentId || !peakDayStartTime || mayBeCut(contentId)) return {}

  const hasId = { property: idProperty, source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS }
  const filters: ActiveFilter[] = [
    { ...hasId, kind: 'single', value: contentId },
    { ...auto('$platform', FilterOperator.IN), kind: 'multi', values: APP_PLATFORMS },
  ]
  const spec = create(InsightQuerySpecSchema, {
    insightType: TOP_K,
    topK: {
      dimension: TopKQuery_Dimension.EVENT_KIND,
      metric: AggregationType.UNIQUE_USERS,
      limit: DEFAULT_TOP_K.limit,
      scope: { filters: toProtoFilters(filters) },
    },
    includeCookieless: true,
  })
  const day = timestampDate(peakDayStartTime)
  const { start, last } = ownTime(note, timeZone, new Date())
  return {
    insights: chartHref(spec, wholeBuckets(day, day, Granularity.DAY, timeZone), Granularity.DAY),
    events: eventsLink(spec, { from: start, to: last }),
  }
}

// Where one of pug's notes leads once opened: to the page views it counted, over its own time, and to their visitors
// charted around it. New content leads to its own events instead, and an app's new version to the chart alone: pug
// counted people by everything they did, and not by the screens they saw. Nowhere for any other note.
export const noteLinks = (note: Annotation, timeZone: string): Pick<TileLinks, 'insights' | 'events'> => {
  if (note.details.case === 'contentLaunch') return contentLinks(note, note.details.value, timeZone)
  const filters = notedViews(note)
  const spec = filters ? viewsChart(filters) : versionsChart(note)
  if (!spec) return {}

  const now = new Date()
  const burst = note.details.case === 'burst'
  const { start, last } = ownTime(note, timeZone, now)
  // A new page's visitors are counted from its first view, days before a note that starts once enough of them came.
  const firstView = note.details.case === 'pageLaunch' ? note.details.value.firstViewTime : undefined
  const bucket = burst ? Granularity.HOUR : Granularity.DAY
  const from = burst ? new Date(start.getTime() - 7 * DAY_MS) : dayFrom(start, -DAYS_AROUND, timeZone)
  const until = burst ? new Date(last.getTime() + DAY_MS) : dayFrom(last, DAYS_AROUND, timeZone)
  const around = wholeBuckets(from, until < now ? until : now, bucket, timeZone)
  return {
    insights: chartHref(spec, around, clampGranularity(bucket, around)),
    events:
      filters &&
      eventsLink(spec, {
        from: firstView ? timestampDate(firstView) : start,
        to: burst ? new Date(last.getTime() + BURST_TAIL_MS) : last,
      }),
  }
}

export { chartEntry } from '@/lib/page-entry'
