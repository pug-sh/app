import { clone } from '@bufbuild/protobuf'
import { InsightQuerySpecSchema, type QueryRequest } from '@/api/genproto/shared/insights/v1/insights_pb'
import { BREAKDOWN_RESPONSE_LIMIT } from '@/hooks/use-filter-query-params'
import { type TileLinks, tileLinks } from '@/lib/insights-link'

// Where an Overview tile's menu leads. A list leaves out the page's filter on its own property, so it passes what the
// whole page asks as `pageQuery`, for the events and the people.
export const overviewLinks = (
  { spec }: QueryRequest,
  window: Parameters<typeof tileLinks>[1],
  pageQuery?: QueryRequest,
): TileLinks => {
  if (!spec) return {}
  const drawn = clone(InsightQuerySpecSchema, spec)
  // Insights always draws this many values of a breakdown, and a tile can ask for more.
  if (drawn.breakdowns.length > 0) drawn.breakdownLimit = BREAKDOWN_RESPONSE_LIMIT
  return tileLinks(drawn, window, pageQuery?.spec)
}
