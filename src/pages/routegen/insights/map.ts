import { create } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import {
  AggregationType,
  type InsightQuerySpec,
  type MapQuery,
  MapQuerySchema,
  type TopKRow,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import type { CountryActivity } from '@/components/activity-map-view'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import type { ChartPart } from '@/lib/insights-link'
import { COUNTRY_PROPERTY } from '@/lib/property-values'
import { AGGREGATION_VALUES, PROPERTY_AGGREGATIONS } from './constants'

const VALID_METRICS = new Set(AGGREGATION_VALUES)

// Editor state for a map insight. It has no dimension to pick, since the country is what makes this insight type a map,
// and no limit, since the country set is closed. Like top-k, the optional event scope rides on the shared event-filters
// entries (capped at 1) rather than living here.
export type MapState = {
  metric: AggregationType
  metricProperty: string
}

export const DEFAULT_MAP: MapState = {
  metric: AggregationType.TOTAL,
  metricProperty: '',
}

// Works for both MapState and the MapQuery proto message (same field names).
export const mapIncompleteReason = (map: Pick<MapState, 'metric' | 'metricProperty'>) => {
  if (PROPERTY_AGGREGATIONS.has(map.metric) && !map.metricProperty.trim()) {
    return t`Select a numeric property for this measure`
  }
  return null
}

// Null when the spec is a runnable map query; otherwise the reason it isn't.
export const mapSpecIncompleteReason = (spec?: InsightQuerySpec) => {
  if (!spec?.map) return t`Configure the map to start`
  return mapIncompleteReason(spec.map)
}

export const buildMapQuery = (map: MapState, scope?: EventFilterEntry): MapQuery =>
  create(MapQuerySchema, {
    scope: scope ? { kind: scope.kind, filters: toProtoFilters(scope.filters) } : undefined,
    metric: map.metric,
    metricProperty: PROPERTY_AGGREGATIONS.has(map.metric) ? map.metricProperty : '',
  })

// Coerce untrusted input (URL params, saved specs) into a valid MapState.
export const normalizeMapState = (raw: { metric?: unknown; metricProperty?: unknown }): MapState => {
  const metric =
    typeof raw.metric === 'number' && VALID_METRICS.has(raw.metric as AggregationType)
      ? (raw.metric as AggregationType)
      : DEFAULT_MAP.metric
  const metricProperty = typeof raw.metricProperty === 'string' ? raw.metricProperty.trim() : ''
  return {
    metric,
    metricProperty: PROPERTY_AGGREGATIONS.has(metric) ? metricProperty : '',
  }
}

export const parseMapFromSpec = (spec?: InsightQuerySpec): MapState => {
  if (!spec?.map) return DEFAULT_MAP
  return normalizeMapState(spec.map)
}

// A MAP insight answers in top-k rows keyed by ISO alpha-2 (the server rewrites it to a top-k over
// $country). is_others never appears, as the map query omits the bucket, but it is filtered anyway
// rather than trusted, since a bucket row would resolve to no country and silently vanish.
//
// Zero and negative values are kept: SUM/AVG/MIN/MAX are legitimate map metrics, and the heatmap
// normalizes over min..max, so a country whose profit is 0 or negative still shades.
export const countryCountsFromTopKRows = (rows: readonly TopKRow[]): CountryActivity[] =>
  rows
    .filter(row => !row.isOthers && row.dimensionValue && Number.isFinite(row.value))
    .map(row => ({ iso: row.dimensionValue.toUpperCase(), count: row.value }))
    .sort((a, b) => b.count - a.count || a.iso.localeCompare(b.iso))

// What a country counts. The server sends only codes as it stores them, so its events are found by the same code.
export const countryPart = (iso: string): ChartPart => ({ values: { [COUNTRY_PROPERTY]: iso } })
