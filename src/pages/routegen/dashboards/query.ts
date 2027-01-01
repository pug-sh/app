import { clearField, clone, create, equals } from '@bufbuild/protobuf'
import type { Duration } from '@bufbuild/protobuf/wkt'
import { LogicalOperator } from '@/api/genproto/common/v1/filters_pb'
import type { TimeRange as ProtoTimeRange } from '@/api/genproto/common/v1/time_pb'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  type FilterGroup,
  FilterGroupSchema,
  Granularity,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
  type QueryRequest,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { ActiveFilter } from '@/components/event-filters/filter-model'
import { fromProtoFilter, toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { createEntry } from '@/hooks/use-event-filters'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { QUERY_LIMITS } from '@/lib/query-limits'
import type { Saved } from '@/lib/saved-events'
import { tsToDate } from '@/lib/timestamp'
import { INSIGHT_TYPE_VALUES, isIncompleteNumericAggregation } from '../insights/constants'
import { askedRows, rowMeasure, totalsEntries } from '../insights/event-rows'
import { type FormulaEntry, parseSpecFormulas, type WrittenFormula, writtenFormulas } from '../insights/formula-state'
import { buildMapQuery, DEFAULT_MAP, type MapState, parseMapFromSpec } from '../insights/map'
import { parseSpecRetention, type RetentionOptions, retentionFields } from '../insights/retention-options'
import { totalsMeasure } from '../insights/retention-totals'
import { formType, sessionQuery, sessionRow } from '../insights/sessions'
import { buildTopKQuery, DEFAULT_TOP_K, parseTopKFromSpec, type TopKState } from '../insights/top-k'
import { buildUserFlowQuery, parseUserFlowConfig, type UserFlowConfig } from '../insights/user-flow'
import { usualRangeNeeds } from '../insights/usual-range'
import { BREAKDOWN_RESPONSE_LIMIT } from './constants'

type FilterGroups = Pick<InsightQuerySpec, 'filterGroups' | 'filterGroupsOperator'>

export type InsightEditorState = {
  displayName: string
  description: string
  insightType: InsightType
  eventEntries: EventFilterEntry[]
  formulas: FormulaEntry[]
  propFilters: ActiveFilter[]
  breakdowns: string[]
  userFlowConfig: UserFlowConfig
  topK: TopKState
  map: MapState
  retention: RetentionOptions
  includeCookieless: boolean
  includeBots: boolean
  includeUsualRange: boolean
  breakdownLimit: number
  conversionWindow: Duration | undefined
  includeStepTiming: boolean
  sameProperties: string[]
  includePoints: boolean
  breakdownStep: number | undefined
  savedGroups: FilterGroups | undefined
}

export const getProtoRange = (range?: ProtoTimeRange) => {
  const from = tsToDate(range?.from)
  const to = tsToDate(range?.to)
  if (!from || !to) return undefined
  return { from, to }
}

export const parseSpecEntries = (spec?: InsightQuerySpec) => {
  const entries = (spec?.events ?? []).map(entry =>
    createEntry(entry.event?.kind ?? '', {
      filters: (entry.event?.filters ?? []).map(filter => fromProtoFilter(filter)),
      aggregation: entry.aggregation,
      aggregationProperty: entry.aggregationProperty,
      percentile: entry.percentile,
      hidden: entry.hidden,
      perKind: spec?.insightType === InsightType.TRENDS && !entry.event?.kind && !entry.combineKinds,
    }),
  )
  const retentionMeasure = totalsMeasure(spec)
  return retentionMeasure ? totalsEntries(retentionMeasure, entries) : entries
}

export const parseSpecPropFilters = (spec?: Pick<InsightQuerySpec, 'filterGroups'>) =>
  (spec?.filterGroups ?? []).flatMap(group => group.filters.map(filter => fromProtoFilter(filter)))

export const parseSpecBreakdowns = (spec?: InsightQuerySpec) =>
  (spec?.breakdowns ?? []).map(item => item.property).filter(Boolean)

// Read the granularity off a QueryRequest if it's one of the supported values, falling
// back to DAY otherwise. Load-bearing for the editor's live preview, where buildInsightSpec
// callers populate granularity directly on the wrapper QueryRequest; saved tiles always
// pass UNSPECIFIED here and fall through to DAY.
export const getInitialGranularity = (query?: QueryRequest) => {
  const granularity = query?.granularity
  if (
    granularity === Granularity.HOUR ||
    granularity === Granularity.DAY ||
    granularity === Granularity.WEEK ||
    granularity === Granularity.MONTH
  ) {
    return granularity
  }
  return Granularity.DAY
}

// The hours of a week are a trend here, and its view says that they are what is asked (see PINNED_VIEW_MODE).
export const getInitialInsightType = (spec?: InsightQuerySpec) => {
  const insightType = formType(spec)
  return insightType !== undefined && INSIGHT_TYPE_VALUES.includes(insightType) ? insightType : InsightType.TRENDS
}

export const specHasNoSubject = (spec?: InsightQuerySpec) => !spec?.session && (spec?.events.length ?? 0) === 0

// True when a TRENDS or HOW_OFTEN spec has an event whose aggregation is missing the property it needs to
// resolve. Mirrors the Insights page guard so the tile doesn't fire an incomplete query.
export const specHasIncompleteNumericAggregation = (spec?: InsightQuerySpec) => {
  if (spec?.insightType !== InsightType.TRENDS && spec?.insightType !== InsightType.HOW_OFTEN) return false
  return (spec.events ?? []).some(entry => isIncompleteNumericAggregation(entry.aggregation, entry.aggregationProperty))
}

// Top-k and map specs carry no events; the optional scope event maps onto the editor's
// event entries (capped at 1) so the shared event-filter UI edits it.
const parseSpecScopeEntries = (spec?: InsightQuerySpec) => {
  const scope = spec?.topK?.scope ?? spec?.map?.scope
  if (!scope?.kind) return []
  return [createEntry(scope.kind, { filters: (scope.filters ?? []).map(filter => fromProtoFilter(filter)) })]
}

const parseSpecRows = (insightType: InsightType, spec?: InsightQuerySpec) => {
  if (spec?.session) return [sessionRow(spec.session)]
  if (insightType === InsightType.TOP_K || insightType === InsightType.MAP) return parseSpecScopeEntries(spec)
  return parseSpecEntries(spec)
}

/**
 * Whether somebody chose the bots that a query includes. It is saved with those that it needs as well, since a shared
 * page runs it as it is. Of a saved event `saved` tells whether it needs them: without it, they read as chosen.
 */
export const choseBots = (spec: InsightQuerySpec | undefined, saved?: Saved) =>
  spec?.includeBots === true && !specReadsBotOnlyData(spec, saved)

// What the insight controls show for a saved query.
export const parseSpec = (spec?: InsightQuerySpec, saved?: Saved) => {
  const insightType = getInitialInsightType(spec)
  return {
    insightType,
    eventEntries: parseSpecRows(insightType, spec),
    formulas: parseSpecFormulas(spec),
    propFilters: parseSpecPropFilters(spec),
    breakdowns: parseSpecBreakdowns(spec),
    userFlowConfig: parseUserFlowConfig(spec?.userFlow),
    topK: parseTopKFromSpec(spec),
    map: parseMapFromSpec(spec),
    retention: parseSpecRetention(spec),
    includeCookieless: spec?.includeCookieless ?? false,
    conversionWindow: spec?.conversionWindow,
    includeStepTiming: spec?.includeStepTiming ?? false,
    sameProperties: spec?.sameProperties ?? [],
    includePoints: spec?.includePoints ?? false,
    breakdownStep: spec?.breakdownStep || undefined,
    includeBots: choseBots(spec, saved),
    includeUsualRange: spec?.includeUsualRange ?? false,
  }
}

export const getInsightEditorDefaults = (tile?: DashboardTile): InsightEditorState => {
  const spec = tile?.content.case === 'insight' ? tile.content.value.spec : undefined
  return {
    displayName: tile?.displayName ?? '',
    description: tile?.description ?? '',
    ...parseSpec(spec),
    breakdownLimit: spec?.breakdownLimit ?? 0,
    savedGroups: spec,
  }
}

type InsightSpecInput = {
  insightType: InsightType
  // Every row of the form, those that wait for their event too.
  entries: EventFilterEntry[]
  // Required, as an omitted list would drop a saved tile's formulas. Kept on trends only.
  formulas: readonly WrittenFormula[]
  propFilters: ActiveFilter[]
  breakdowns: string[]
  // Required, unlike topK: defaulting it would substitute a *valid* event-kind flow for a caller
  // that forgot to pass one, producing a runnable-looking spec nobody asked for. The read gate
  // catches an incomplete config and explains it; it cannot catch a plausible wrong one.
  // InsightEditorState always carries one, so no caller has to invent it.
  userFlowConfig: UserFlowConfig
  topK?: TopKState
  map?: MapState
  // Required, or a saved tile would lose them.
  retention: RetentionOptions
  // All three required for the same reason as userFlowConfig: an omitted flag reads as "exclude", which
  // would silently drop a saved tile's opt-in the next time the editor rebuilt its spec.
  includeCookieless: boolean
  // What somebody chose. Those that the query needs are added.
  includeBots: boolean
  // The project's saved events, for a chart that can have one: what it counts can need bots.
  saved?: Saved
  // Kept only while the chart can have one.
  includeUsualRange: boolean
  // Both required, or a saved funnel that counts each try would count people, and one over time would lose its line.
  sameProperties: string[]
  includePoints: boolean
  // Required too, or a saved split by a later step would go by the first. None for step 1.
  breakdownStep: number | undefined
  // The editor has no control for this, so a saved tile's own limit rides through an edit.
  breakdownLimit: number
  conversionWindow: Duration | undefined
  includeStepTiming?: boolean
  // The same, while the list of filters reads as it was saved (see filterGroupsFor).
  savedGroups: FilterGroups | undefined
}

/** The formulas a query has: those written for a trend, and none while it has no event for them to read. */
export const askedFormulas = (
  insightType: InsightType,
  entries: EventFilterEntry[],
  formulas: readonly WrittenFormula[],
) => (insightType === InsightType.TRENDS && askedRows(insightType, entries).length > 0 ? writtenFormulas(formulas) : [])

export const buildInsightSpec = (input: InsightSpecInput) => {
  const spec = buildSpecBody(input)
  spec.includeBots = input.includeBots || specReadsBotOnlyData(spec, input.saved)
  spec.includeUsualRange = input.includeUsualRange && !usualRangeNeeds(spec)
  return spec
}

/** Whether two queries are the same, whatever they have in those of these fields that are true. */
export const sameApartFrom = (
  { breakdownStep, includeBots }: { breakdownStep?: boolean; includeBots?: boolean },
  one: InsightQuerySpec,
  other: InsightQuerySpec,
) => {
  const rest = (spec: InsightQuerySpec) => {
    const own = clone(InsightQuerySpecSchema, spec)
    if (breakdownStep) clearField(own, InsightQuerySpecSchema.field.breakdownStep)
    if (includeBots) clearField(own, InsightQuerySpecSchema.field.includeBots)
    return own
  }
  return equals(InsightQuerySpecSchema, rest(one), rest(other))
}

const oneGroup = (filters: ActiveFilter[]) =>
  create(FilterGroupSchema, { operator: LogicalOperator.AND, filters: toProtoFilters(filters) })

// One group, or several where the filters are more than one takes: joined by AND, they ask for the same.
const andGroups = (filters: ActiveFilter[]) => {
  const size = QUERY_LIMITS.groupFilters ?? filters.length
  const groups: FilterGroup[] = []
  for (let start = 0; start < filters.length; start += size) groups.push(oneGroup(filters.slice(start, start + size)))
  return groups
}

// The editor lists a tile's filters without their groups. While that list reads as it was saved, the saved groups are
// written back, or an OR among them would become an AND. A changed list is all ANDed.
const filterGroupsFor = (propFilters: ActiveFilter[], saved: FilterGroups | undefined): FilterGroups => {
  if (propFilters.length === 0) return { filterGroups: [], filterGroupsOperator: LogicalOperator.AND }
  if (saved && equals(FilterGroupSchema, oneGroup(propFilters), oneGroup(parseSpecPropFilters(saved)))) {
    return { filterGroups: saved.filterGroups, filterGroupsOperator: saved.filterGroupsOperator }
  }
  return { filterGroups: andGroups(propFilters), filterGroupsOperator: LogicalOperator.AND }
}

const buildSpecBody = ({
  insightType,
  entries,
  formulas,
  propFilters,
  breakdowns,
  userFlowConfig,
  topK,
  map,
  retention,
  includeCookieless,
  breakdownLimit,
  conversionWindow,
  includeStepTiming,
  sameProperties,
  includePoints,
  breakdownStep,
  savedGroups,
}: InsightSpecInput) => {
  const filters = filterGroupsFor(propFilters, savedGroups)
  const rows = askedRows(insightType, entries)

  // Top-k specs carry no events/breakdowns (the backend rejects them); the
  // scope event rides inside topK instead.
  if (insightType === InsightType.TOP_K) {
    return create(InsightQuerySpecSchema, {
      insightType,
      topK: buildTopKQuery(topK ?? DEFAULT_TOP_K, rows[0]),
      ...filters,
      includeCookieless,
    })
  }

  // A map carries no events/breakdowns either: the country dimension is implied by the insight
  // type, and the optional scope event rides inside map.
  if (insightType === InsightType.MAP) {
    return create(InsightQuerySpecSchema, {
      insightType,
      map: buildMapQuery(map ?? DEFAULT_MAP, rows[0]),
      ...filters,
      includeCookieless,
    })
  }

  // User-flow specs carry no events/breakdowns either; the flow config maps onto
  // the dedicated userFlow field.
  if (insightType === InsightType.USER_FLOW) {
    return create(InsightQuerySpecSchema, {
      insightType,
      userFlow: buildUserFlowQuery(userFlowConfig),
      ...filters,
      includeCookieless,
    })
  }

  // Neither has a breakdown. The editor keeps them for the type it was switched from.
  const isNewAndLost = insightType === InsightType.NEW_AND_LOST
  const splitBy = insightType === InsightType.HOW_OFTEN || isNewAndLost ? [] : breakdowns
  const splits = {
    breakdowns: splitBy.map(property => ({ property })),
    breakdownLimit: splitBy.length > 0 ? breakdownLimit || BREAKDOWN_RESPONSE_LIMIT : 0,
  }
  if (insightType === InsightType.SESSION_STATS) {
    return create(InsightQuerySpecSchema, { ...sessionQuery(rows[0]), ...splits, ...filters })
  }

  const written = askedFormulas(insightType, entries, formulas)
  // One step converts nobody, so there is no rate to draw.
  const overTime = insightType === InsightType.FUNNEL && includePoints && rows.length > 1
  return create(InsightQuerySpecSchema, {
    insightType,
    formulas: written,
    events: rows.map(entry => ({
      event: {
        kind: entry.kind,
        filters: toProtoFilters(entry.filters),
      },
      ...rowMeasure(insightType, entry),
      hidden: written.length > 0 && entry.hidden === true,
    })),
    ...splits,
    conversionWindow: insightType === InsightType.FUNNEL ? conversionWindow : undefined,
    ...retentionFields(insightType, entries, retention, breakdowns),
    ...filters,
    // Kept in the same way: the server refuses them here.
    includeCookieless: includeCookieless && !isNewAndLost,
    // The line shows no times between the steps, and they cost a query of their own.
    includeStepTiming: insightType === InsightType.FUNNEL && includeStepTiming === true && !overTime,
    sameProperties: insightType === InsightType.FUNNEL ? sameProperties : [],
    includePoints: overTime,
    breakdownStep: insightType === InsightType.FUNNEL && breakdowns.length > 0 ? breakdownStep : undefined,
  })
}
