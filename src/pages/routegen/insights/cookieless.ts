import { t } from '@lingui/core/macro'
import { AggregationType, InsightType, TopKQuery_Dimension } from '@/api/genproto/shared/insights/v1/insights_pb'
import type { EventFilterEntry } from '@/hooks/use-event-filters'
import type { MapState } from './map'
import type { TopKState } from './top-k'

// Mirrors excludeCookielessForAgg: only metrics that count or divide by people consult the flag.
// Total over the enum because the backend's inclusion-list form failed open on a new member.
const COUNTS_PEOPLE = {
  [AggregationType.UNSPECIFIED]: false,
  [AggregationType.TOTAL]: false,
  [AggregationType.UNIQUE_USERS]: true,
  [AggregationType.PER_USER_AVG]: true,
  [AggregationType.SUM]: false,
  [AggregationType.AVG]: false,
  [AggregationType.MIN]: false,
  [AggregationType.MAX]: false,
  [AggregationType.PERCENTILE]: false,
  [AggregationType.TRIMMED_AVG]: false,
  [AggregationType.MODE]: false,
  [AggregationType.DISTINCT]: false,
  [AggregationType.STDDEV]: false,
} as const satisfies Record<AggregationType, boolean>

const PERSON_INSIGHT_TYPES = new Set([InsightType.FUNNEL, InsightType.RETENTION, InsightType.USER_FLOW])

// excludeCookielessForPersons: resolves events per person whatever the measure. A rotating id can
// never recur here, so what such a person does later is missing, not counted twice: the toggle says so.
export const isPersonBasedInsight = (insightType: InsightType, topK: TopKState) =>
  PERSON_INSIGHT_TYPES.has(insightType) ||
  (insightType === InsightType.TOP_K && topK.dimension === TopKQuery_Dimension.USER)

/** Why a chart about people can't count them at all, or undefined where that is for its owner to choose. */
export const cookielessBlockedReason = (insightType: InsightType) =>
  insightType === InsightType.NEW_AND_LOST
    ? t`Visitors who declined cookies get a new id every day, so each would look new. They are always left out here.`
    : undefined

// Whether includeCookieless changes this query's answer. The control is hidden when false: a chip
// that does nothing reads as proof there are no cookieless visitors, the opposite of the truth.
// Unless it says why it does nothing (cookielessBlockedReason).
export const cookielessAffectsQuery = ({
  insightType,
  entries,
  topK,
  map,
}: {
  insightType: InsightType
  entries: readonly EventFilterEntry[]
  topK: TopKState
  map: MapState
}) => {
  if (isPersonBasedInsight(insightType, topK)) return true
  // The server counts everybody's sessions, whatever the flag says.
  if (insightType === InsightType.SESSION_STATS) return false
  // Nor does it ever take them here: with an id for each day, they would all be new.
  if (insightType === InsightType.NEW_AND_LOST) return false
  // It is about people, whether it counts what they did or adds it up.
  if (insightType === InsightType.HOW_OFTEN) return true
  if (insightType === InsightType.TOP_K) return COUNTS_PEOPLE[topK.metric]
  if (insightType === InsightType.MAP) return COUNTS_PEOPLE[map.metric]
  return entries.some(entry => COUNTS_PEOPLE[entry.aggregation ?? AggregationType.TOTAL])
}
