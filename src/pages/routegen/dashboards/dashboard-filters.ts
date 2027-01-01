import { clone, create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  type GetFilterSchemaResponse,
  type PropertyKeyMeta,
  PropertySource,
} from '@/api/genproto/common/v1/filter_schema_pb'
import { LogicalOperator, PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import type { DashboardTile } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  FilterGroupSchema,
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  RetentionSpendSchema,
  SessionMetric,
  TopKQuery_Dimension,
  UserFlowQuery_NodeKind,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { type ActiveFilter, propertyOwner } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { type EventSchema, withoutUnseen } from '@/hooks/use-global-filter-schema'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import { limitViolation, splitsByLastStep } from '@/lib/query-limits'
import { boardSpendFilters } from '../insights/retention-options'
import { hasValues } from '../insights/retention-totals'
import { pickedEvent } from '../insights/user-flow'

const scopedQuery = (spec: InsightQuerySpec) => spec.session ?? spec.userFlow ?? spec.topK ?? spec.map

// The events a filter on the whole chart looks at.
const filteredEvents = (spec: InsightQuerySpec) => (hasValues(spec) ? spec.events.slice(0, 1) : spec.events)

// Unscoped tiles add no kinds: intersecting every project event costs a request each and leaves almost nothing.
export const dashboardEventKinds = (tiles: DashboardTile[]) => {
  const kinds = tiles.flatMap(tile => {
    if (tile.content.case !== 'insight' || !tile.content.value.spec) return []
    const spec = tile.content.value.spec
    const scoped = scopedQuery(spec)
    if (scoped) return [(pickedEvent(spec.userFlow) ?? scoped.scope)?.kind ?? '']
    return filteredEvents(spec).map(entry => entry.event?.kind ?? '')
  })
  return [...new Set(kinds.filter(Boolean))].sort()
}

export const commonDashboardSchema = (base: GetFilterSchemaResponse, scoped: EventSchema[]): EventSchema => {
  const schemas = withoutUnseen(scoped)
  if (schemas.length === 0) return base
  const common = (select: (schema: GetFilterSchemaResponse) => PropertyKeyMeta[]) =>
    select(schemas[0]).filter(key =>
      schemas.every(schema =>
        select(schema).some(other => other.name === key.name && other.valueType === key.valueType),
      ),
    )
  return {
    ...base,
    unseen: schemas[0].unseen,
    autoPropertyKeys: common(schema => schema.autoPropertyKeys),
    customPropertyKeys: common(schema => schema.customPropertyKeys),
  }
}

const ownFilters = (spec: InsightQuerySpec) => [
  ...spec.filterGroups.flatMap(group => group.filters),
  ...filteredEvents(spec).flatMap(entry => entry.event?.filters ?? []),
  ...[scopedQuery(spec)?.scope, spec.userFlow?.after, spec.userFlow?.before].flatMap(event => event?.filters ?? []),
]

const splitProperties = (spec: InsightQuerySpec) => {
  const properties = spec.breakdowns.map(breakdown => breakdown.property)
  if (spec.topK?.dimension === TopKQuery_Dimension.PROPERTY) properties.push(spec.topK.property)
  if (spec.userFlow?.nodeKind === UserFlowQuery_NodeKind.PROPERTY) properties.push(spec.userFlow.nodeProperty)
  if (spec.map) properties.push(COUNTRY_PROPERTY)
  return properties
}

// What a split is by: what events say, and for sessions what their first one says, or their last.
const splitSources = ({ session }: InsightQuerySpec) => {
  if (!session) return [PropertySource.UNSPECIFIED]
  const end = session.metric === SessionMetric.EXIT ? PropertySource.SESSION_EXIT : PropertySource.SESSION_ENTRY
  return [PropertySource.UNSPECIFIED, end]
}

// `spendHas` is what the event a sum is divided by is known to have. A filter on anything else would leave none of it.
export const dashboardFilterOverlap = (
  spec: InsightQuerySpec | undefined,
  filters: readonly ActiveFilter[],
  spendHas: readonly string[] = [],
) => {
  if (!spec) return { filters: [], splits: [] }
  const isFiltered = (property: string, source: PropertySource) =>
    filters.some(filter => filter.property === property && propertyOwner(filter.source) === propertyOwner(source))
  const sources = splitSources(spec)
  const onSpend = boardSpendFilters(spec, filters, spendHas).map(({ property }) => property)
  return {
    filters: [
      ...ownFilters(spec).filter(filter => isFiltered(filter.property, filter.source)),
      ...(spec.retentionSpend?.event?.filters ?? []).filter(({ property }) => onSpend.includes(property)),
    ],
    splits: splitProperties(spec).filter(property => sources.some(source => isFiltered(property, source))),
  }
}

// Filters on a whole chart don't reach the event a sum is divided by, and the board's bar has no row for that one.
const filteredSpend = (spec: InsightQuerySpec, filters: readonly ActiveFilter[], spendHas: readonly string[]) => {
  if (!spec.retentionSpend) return undefined
  const spend = clone(RetentionSpendSchema, spec.retentionSpend)
  const added = toProtoFilters(boardSpendFilters(spec, filters, spendHas))
  spend.event?.filters.push(...added.map(filter => create(PropertyFilterSchema, filter)))
  return spend
}

export const applyDashboardFilters = (
  spec: InsightQuerySpec | undefined,
  filters: readonly ActiveFilter[],
  spendHas: readonly string[] = [],
) => {
  if (!spec || filters.length === 0) return spec
  const retentionSpend = filteredSpend(spec, filters, spendHas)
  const dashboardFilters = toProtoFilters(filters)
  const groups = spec.filterGroups.filter(group => group.filters.length > 0)
  // Another group under an outer OR would make the dashboard filters optional, so distribute them:
  // (A OR B) AND D becomes (A AND D) OR (B AND D).
  if (spec.filterGroupsOperator === LogicalOperator.OR && groups.length > 0) {
    return create(InsightQuerySpecSchema, {
      ...spec,
      retentionSpend,
      filterGroups: groups.flatMap(group => {
        const terms = group.operator === LogicalOperator.OR ? group.filters.map(filter => [filter]) : [group.filters]
        return terms.map(term =>
          create(FilterGroupSchema, { operator: LogicalOperator.AND, filters: [...term, ...dashboardFilters] }),
        )
      }),
    })
  }
  return create(InsightQuerySpecSchema, {
    ...spec,
    retentionSpend,
    filterGroupsOperator: LogicalOperator.AND,
    filterGroups: [...groups, create(FilterGroupSchema, { operator: LogicalOperator.AND, filters: dashboardFilters })],
  })
}

// Why a tile isn't drawn: its own query breaks a limit the server refuses on, or the board's filters take it past one.
// A tile with nothing saved (the Overview's) answers for what it sends. Undefined when it keeps to every limit.
export const tileLimitReason = (saved: InsightQuerySpec | undefined, sent: InsightQuerySpec | undefined) => {
  const own = saved ?? sent
  const ownSentence = own && limitViolation(InsightQuerySpecSchema, own)
  if (ownSentence && splitsByLastStep(own)) return `${ownSentence}.`
  if (ownSentence) return t`This tile is over a query limit. ${ownSentence}.`
  const sentSentence = sent && sent !== own && limitViolation(InsightQuerySpecSchema, sent)
  if (sentSentence) return t`This board's filters take this tile over a query limit. ${sentSentence}.`
  return undefined
}
