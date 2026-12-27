import { toJson } from '@bufbuild/protobuf'
import { expect } from 'vitest'
import {
  type InsightQuerySpec,
  InsightQuerySpecSchema,
  InsightType,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { buildInsightSpec } from '@/pages/routegen/dashboards/query'

// An event with no aggregation is counted in total, and a retention with no measure says who came back.
const IMPLIED: Record<string, string> = {
  aggregation: 'AGGREGATION_TYPE_TOTAL',
  retentionMeasure: 'RETENTION_MEASURE_CAME_BACK',
}

/** What a query asks for, whether its defaults are written out or left out. */
export const asks = (of: InsightQuerySpec) =>
  JSON.parse(JSON.stringify(toJson(InsightQuerySpecSchema, of)), (field, value) =>
    value === IMPLIED[field] ? undefined : value || undefined,
  )

/** The state the insights page starts from at an address, and the query it sends for it. */
export const opened = (search: string) => {
  const { eventFilters, insightType = InsightType.TRENDS, parseWarning, ...state } = readFilterQueryParams(`?${search}`)
  expect(parseWarning).toBeNull()
  const includeBots = readIncludeBotsParam(`?${search}`)
  return {
    ...state,
    spec: buildInsightSpec({
      ...state,
      insightType,
      entries: eventFilters,
      includeBots,
      breakdownLimit: 0,
      conversionWindow: undefined,
      savedGroups: undefined,
    }),
  }
}
