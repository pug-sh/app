import { clone } from '@bufbuild/protobuf'
import { type GetFilterSchemaResponse, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import type { PropertyFilter } from '@/api/genproto/common/v1/filters_pb'
import {
  type DashboardTile,
  type DashboardTileInput,
  DashboardTileInputSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  type InsightQuerySpec,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { SavedEvent } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { picksVisits } from '@/components/event-filters/visit-filters'
import { specReadsBotOnlyData } from '@/lib/crawlers'
import { PROPERTY_NAME } from '@/lib/query-limits'
import { findSaved, isSavedKind, liveOnes, savedKind } from '@/lib/saved-events'
import { filterNumericSchema } from '../insights/numeric-schema'
import { choseBots } from './query'

// A name that a chart reads: an event, a property of events, or one of people, which only a filter reads. `numeric` is
// a property that some chart calculates with. A saved event is named by its id, and `label` is what people call it,
// where somebody knows.
export type UsedName = { kind: 'event' | 'property' | 'profile'; name: string; numeric: boolean; label?: string }

export type Match = { name: string; source: PropertySource }

export const nameKey = ({ kind, name }: UsedName) => `${kind}:${name}`

// Every place of a query that names an event.
export const eventScopes = ({ events, session, userFlow, topK, map, retentionSpend }: InsightQuerySpec) =>
  [
    ...events.map(({ event }) => event),
    session?.scope,
    userFlow?.after,
    userFlow?.before,
    userFlow?.scope,
    topK?.scope,
    map?.scope,
    retentionSpend?.event,
  ].filter(scope => scope !== undefined)

/** The events that a query names. */
export const eventNames = (spec: InsightQuerySpec) => [
  ...new Set(eventScopes(spec).flatMap(({ kind }) => (kind ? [kind] : []))),
]

// Goes through every name in a query and writes in what `match` gives for it. The one list of them: names.test.ts fails
// on a field of the proto that it doesn't know, whether text or a place that holds a name.
const mapNames = (spec: InsightQuerySpec, match: (used: UsedName) => Match | undefined) => {
  const { events, breakdowns, filterGroups, userFlow, topK, map, retentionSpend } = spec

  const eventKind = (name: string) => match({ kind: 'event', name, numeric: false })?.name ?? name
  const property = (name: string, numeric = false) => {
    if (!name) return name
    return match({ kind: 'property', name, numeric })?.name ?? name
  }
  const measured = (name: string, measure: AggregationType) => property(name, measure !== AggregationType.DISTINCT)
  const mapFilters = (filters: PropertyFilter[]) => {
    for (const filter of filters) {
      const kind = filter.source === PropertySource.PROFILE ? 'profile' : 'property'
      const found = match({ kind, name: filter.property, numeric: false })
      if (!found) continue
      filter.property = found.name
      if (!picksVisits(filter)) filter.source = found.source
    }
  }

  for (const scope of eventScopes(spec)) {
    // An empty kind is any event.
    if (scope.kind) scope.kind = eventKind(scope.kind)
    mapFilters(scope.filters)
  }
  for (const { filters } of filterGroups) mapFilters(filters)
  for (const event of events) event.aggregationProperty = measured(event.aggregationProperty, event.aggregation)
  for (const breakdown of breakdowns) breakdown.property = property(breakdown.property)
  spec.sameProperties = spec.sameProperties.map(name => property(name))
  if (userFlow) {
    // By a property, what is left out are its values. The server takes each name once.
    if (userFlow.nodeKind === UserFlowQuery_NodeKind.PROPERTY) userFlow.nodeProperty = property(userFlow.nodeProperty)
    else userFlow.leaveOut = [...new Set(userFlow.leaveOut.map(eventKind))]
  }
  if (topK) {
    topK.property = property(topK.property)
    topK.metricProperty = measured(topK.metricProperty, topK.metric)
  }
  if (map) map.metricProperty = measured(map.metricProperty, map.metric)
  if (retentionSpend) {
    retentionSpend.amountProperty = property(retentionSpend.amountProperty, true)
    retentionSpend.breakdownProperties = retentionSpend.breakdownProperties.map(name => property(name))
  }
}

type AnyTile = Pick<DashboardTile | DashboardTileInput, 'content'>

const specOf = ({ content }: AnyTile) => (content.case === 'insight' ? content.value.spec : undefined)

/** The saved events that tiles name, each once. */
export const savedKindsIn = (tiles: readonly AnyTile[]) => {
  const names = tiles.flatMap(tile => {
    const spec = specOf(tile)
    return spec ? eventNames(spec) : []
  })
  return [...new Set(names.filter(isSavedKind))]
}

const KINDS = ['event', 'property', 'profile'] as const

// The names these tiles read that the project has never sent, events first, and the saved events that it doesn't have,
// which `savedNames` can name. Of a project without events only the saved ones: any other name may still come in.
export const missingNames = (
  tiles: readonly DashboardTileInput[],
  schema: GetFilterSchemaResponse,
  saved: readonly SavedEvent[] = [],
  savedNames: Readonly<Record<string, string>> = {},
) => {
  const hasEvents = schema.events.length > 0
  const known = {
    event: new Set([...schema.events.map(({ name }) => name), ...liveOnes(saved).map(savedKind)]),
    property: new Set([...schema.autoPropertyKeys, ...schema.customPropertyKeys].map(({ name }) => name)),
    profile: new Set(schema.profilePropertyKeys.map(({ name }) => name)),
  }
  const missing = new Map<string, UsedName>()
  const note = (used: UsedName) => {
    // One of pug's own, which every project has.
    if (used.name.startsWith('$') || known[used.kind].has(used.name)) return undefined
    if (!hasEvents && !isSavedKind(used.name)) return undefined
    const key = nameKey(used)
    const label = isSavedKind(used.name) ? findSaved(used.name, saved)?.displayName || savedNames[used.name] : undefined
    const numeric = used.numeric || !!missing.get(key)?.numeric
    missing.set(key, { ...used, numeric, ...(label && { label }) })
    return undefined
  }
  for (const tile of tiles) {
    const spec = specOf(tile)
    if (spec) mapNames(spec, note)
  }
  return [...missing.values()].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
}

// What of the project's own can stand in for a name.
export const choicesFor = ({ kind, numeric }: UsedName, schema: GetFilterSchemaResponse): GetFilterSchemaResponse => {
  if (kind === 'profile') return { ...schema, autoPropertyKeys: [], customPropertyKeys: [] }
  const ofEvents = { ...schema, profilePropertyKeys: [] }
  return numeric ? filterNumericSchema(ofEvents) : ofEvents
}

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const suggestFor = (
  used: UsedName,
  schema: GetFilterSchemaResponse,
  saved: readonly SavedEvent[],
): Match | undefined => {
  const written = plain(used.label ?? used.name)
  if (!written) return undefined
  const { events, autoPropertyKeys, customPropertyKeys, profilePropertyKeys } = choicesFor(used, schema)
  const alike = ({ name }: { name: string }) => plain(name) === written
  if (used.kind === 'event') {
    // In place of a saved one alone: an event can be in a kind of chart that takes none.
    const own = isSavedKind(used.name) && liveOnes(saved).find(({ displayName }) => alike({ name: displayName }))
    const name = own ? savedKind(own) : events.find(alike)?.name
    return name ? { name, source: PropertySource.UNSPECIFIED } : undefined
  }
  const sources = [
    [PropertySource.CUSTOM, customPropertyKeys],
    [PropertySource.AUTO, autoPropertyKeys],
    [PropertySource.PROFILE, profilePropertyKeys],
  ] as const
  for (const [source, keys] of sources) {
    const key = keys.find(key => PROPERTY_NAME.test(key.name) && alike(key))
    if (key) return { name: key.name, source }
  }
  return undefined
}

// The project's names that are written almost the same, such as signup for sign_up.
export const suggestMatches = (
  missing: readonly UsedName[],
  schema: GetFilterSchemaResponse,
  saved: readonly SavedEvent[] = [],
) => {
  const matches = new Map<string, Match>()
  for (const used of missing) {
    const match = suggestFor(used, schema, saved)
    if (match) matches.set(nameKey(used), match)
  }
  return matches
}

/** `saved` are the events that this project has saved, which a match can be one of. */
export const withMatches = (
  tiles: readonly DashboardTileInput[],
  matches: ReadonlyMap<string, Match>,
  saved: readonly SavedEvent[],
) =>
  tiles.map(tile => {
    const renamed = clone(DashboardTileInputSchema, tile)
    const spec = specOf(renamed)
    if (!spec) return renamed
    const areBotsChosen = choseBots(spec)
    mapNames(spec, used => matches.get(nameKey(used)))
    const includeBots = areBotsChosen || specReadsBotOnlyData(spec, saved)
    if (spec.includeBots !== includeBots) spec.includeBots = includeBots
    // Two names can have the same match, and the server refuses to split a chart twice by one property.
    const properties = spec.breakdowns.map(({ property }) => property)
    const isFirst = (_: unknown, i: number) => properties.indexOf(properties[i]) === i
    spec.breakdowns = spec.breakdowns.filter(isFirst)
    if (spec.retentionSpend) {
      spec.retentionSpend.breakdownProperties = spec.retentionSpend.breakdownProperties.filter(isFirst)
    }
    return renamed
  })
