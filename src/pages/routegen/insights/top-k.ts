import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  AggregationType,
  type InsightQuerySpec,
  InsightType,
  type TopKQuery,
  TopKQuery_Dimension,
  TopKQuerySchema,
  type TopKRow,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import { emptyValueLabel, propertyValueLabel } from '@/lib/property-values'
import { AGGREGATION_VALUES, PROPERTY_AGGREGATIONS } from './constants'

// Metrics the UI actually offers (everything except UNSPECIFIED). Mirrors the
// dimension/limit allowlists below so all three field validations use one
// representation-independent technique.
const VALID_METRICS = new Set(AGGREGATION_VALUES)

// Editor state for a top-k insight. The optional event scope is not part of
// this state: it rides on the shared event-filters entries (capped at 1).
export type TopKState = {
  dimension: TopKQuery_Dimension
  property: string
  metric: AggregationType
  metricProperty: string
  limit: number
  // Drop the trailing synthetic $others overflow bucket and return only the top
  // `limit` rows.
  omitOthers: boolean
}

export const topKDimensions = () => [
  { label: t`Events`, value: TopKQuery_Dimension.EVENT_KIND },
  { label: t`Property values`, value: TopKQuery_Dimension.PROPERTY },
  { label: t`Users`, value: TopKQuery_Dimension.USER },
]

const TOP_K_DIMENSION_VALUES = [TopKQuery_Dimension.EVENT_KIND, TopKQuery_Dimension.PROPERTY, TopKQuery_Dimension.USER]

// The server takes any limit up to the last of these, and an agent can save a tile with one in between.
const TOP_K_LIMITS = [5, 10, 20, 50, 100]

const MOST_ROWS = Math.max(...TOP_K_LIMITS)
const isLimit = (limit: number) => Number.isInteger(limit) && limit >= 1 && limit <= MOST_ROWS

// What the limit chip offers: the usual ones, and the ranking's own among them.
export const topKLimits = (own: number) =>
  [...new Set([...TOP_K_LIMITS, own])].sort((a, b) => a - b).map(limit => ({ label: t`Top ${limit}`, value: limit }))

// UNIQUE_USERS / PER_USER_AVG are degenerate when each group is a single user;
// the backend rejects them for DIMENSION_USER.
export const TOP_K_USER_FORBIDDEN_METRICS = new Set([AggregationType.UNIQUE_USERS, AggregationType.PER_USER_AVG])

// Whether the answer names single people. A shared page never shows one of these: ListsPeople in pug decides it.
export const listsPeople = (spec: InsightQuerySpec | undefined) =>
  spec?.insightType === InsightType.TOP_K && spec.topK?.dimension === TopKQuery_Dimension.USER

export const DEFAULT_TOP_K: TopKState = {
  dimension: TopKQuery_Dimension.EVENT_KIND,
  property: '',
  metric: AggregationType.TOTAL,
  metricProperty: '',
  limit: 10,
  omitOthers: false,
}

// Works for both TopKState and the TopKQuery proto message (same field names).
export const topKIncompleteReason = (topK: Pick<TopKState, 'dimension' | 'property' | 'metric' | 'metricProperty'>) => {
  if (topK.dimension === TopKQuery_Dimension.PROPERTY && !topK.property.trim()) {
    return t`Select a property to rank`
  }
  // The editor controls prevent this, but a saved/migrated spec can carry it.
  // Gate it here so the dashboard replay path catches it client-side instead of
  // letting the backend reject the query.
  if (topK.dimension === TopKQuery_Dimension.USER && TOP_K_USER_FORBIDDEN_METRICS.has(topK.metric)) {
    return t`This measure isn’t available when ranking users`
  }
  if (PROPERTY_AGGREGATIONS.has(topK.metric) && !topK.metricProperty.trim()) {
    return t`Select a numeric property for this measure`
  }
  return null
}

// Null when the spec is a runnable top-k query; otherwise the reason it isn't.
export const topKSpecIncompleteReason = (spec?: InsightQuerySpec) => {
  if (!spec?.topK) return t`Configure the ranking to start`
  return topKIncompleteReason(spec.topK)
}

export const buildTopKQuery = (topK: TopKState, scope?: EventFilterEntry): TopKQuery =>
  create(TopKQuerySchema, {
    dimension: topK.dimension,
    property: topK.dimension === TopKQuery_Dimension.PROPERTY ? topK.property : '',
    scope: scope ? { kind: scope.kind, filters: toProtoFilters(scope.filters) } : undefined,
    metric: topK.metric,
    metricProperty: PROPERTY_AGGREGATIONS.has(topK.metric) ? topK.metricProperty : '',
    limit: topK.limit,
    omitOthers: topK.omitOthers,
  })

const normalizeMetric = (dimension: TopKQuery_Dimension, metric: AggregationType) => {
  if (dimension === TopKQuery_Dimension.USER && TOP_K_USER_FORBIDDEN_METRICS.has(metric)) {
    return AggregationType.TOTAL
  }
  return metric
}

// Coerce untrusted input (URL params, saved specs) into a valid TopKState,
// falling back to defaults field by field.
export const normalizeTopKState = (raw: {
  dimension?: unknown
  property?: unknown
  metric?: unknown
  metricProperty?: unknown
  limit?: unknown
  omitOthers?: unknown
}): TopKState => {
  const dimension =
    typeof raw.dimension === 'number' && TOP_K_DIMENSION_VALUES.includes(raw.dimension)
      ? (raw.dimension as TopKQuery_Dimension)
      : DEFAULT_TOP_K.dimension
  const rawMetric =
    typeof raw.metric === 'number' && VALID_METRICS.has(raw.metric as AggregationType)
      ? (raw.metric as AggregationType)
      : DEFAULT_TOP_K.metric
  const metric = normalizeMetric(dimension, rawMetric)
  const property = typeof raw.property === 'string' ? raw.property.trim() : ''
  const metricProperty = typeof raw.metricProperty === 'string' ? raw.metricProperty.trim() : ''
  // Drop fields that don't apply to the chosen dimension/metric so the state
  // matches what buildTopKQuery actually sends (no stale property in the URL).
  return {
    dimension,
    property: dimension === TopKQuery_Dimension.PROPERTY ? property : '',
    metric,
    metricProperty: PROPERTY_AGGREGATIONS.has(metric) ? metricProperty : '',
    limit: typeof raw.limit === 'number' && isLimit(raw.limit) ? raw.limit : DEFAULT_TOP_K.limit,
    omitOthers: typeof raw.omitOthers === 'boolean' ? raw.omitOthers : DEFAULT_TOP_K.omitOthers,
  }
}

export const parseTopKFromSpec = (spec?: InsightQuerySpec): TopKState => {
  if (!spec?.topK) return DEFAULT_TOP_K
  return normalizeTopKState(spec.topK)
}

export const topKValueLabel = (property: string, value: string) =>
  value ? propertyValueLabel(property, value) : emptyValueLabel(property)

// Share-of-total is only valid for additive metrics. UNIQUE_USERS is excluded:
// the same user can fall into multiple dimension groups, so per-group counts
// don't sum to a meaningful total (TopKResult carries no server-side total).
const SHARE_METRICS = new Set([AggregationType.TOTAL, AggregationType.SUM])

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

// Coverage math for the ranked list. `showShare` stays false unless the metric is
// additive and every value is non-negative: SUM/MIN over a signed property can be
// negative, which would render nonsensical "% of total" figures. It is also false
// when `omitOthers` dropped the overflow bucket: the hidden values are gone rather
// than aggregated, so the grand total, and thus any share-of-total, is unknown
// (a bare row count can't tell "all values fit" apart from "the rest were dropped").
export const topKShareInfo = (
  rows: readonly Pick<TopKRow, 'value' | 'isOthers'>[],
  metric: AggregationType,
  omitOthers = false,
) => {
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  const othersRow = rows.find(row => row.isOthers)
  const rankedCount = rows.length - (othersRow ? 1 : 0)
  const allNonNegative = rows.every(row => row.value >= 0)
  const showShare = !omitOthers && SHARE_METRICS.has(metric) && total > 0 && allNonNegative
  const othersShare = othersRow && total > 0 ? clamp01(othersRow.value / total) : null
  return { total, rankedCount, showShare, othersShare }
}
