import { clone, create } from '@bufbuild/protobuf'
import { atom } from 'jotai'
import {
  InsightType,
  type QueryRequest,
  QueryRequestSchema,
  type QueryResponse,
  SessionQuerySchema,
  TrendSeriesSchema,
  TrendsResultSchema,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { sessionStatsRefusedAtom } from '../overview/overview.atoms'
import { refusesInsightType } from '../overview/session-stats'
import { sessionMetricReadsAsZero } from './helpers'
import { ANY_SESSION_KIND } from './sessions'

// The same question of SESSION_STATS, which answers with a chart's line and the number for its whole range. None where a
// chart needs no such number, as a count's days add up to it, and none for a split, which SESSION_STATS doesn't take.
const statsRequest = (request: QueryRequest) => {
  const asked = clone(QueryRequestSchema, request)
  const { spec } = asked
  if (spec?.insightType !== InsightType.TRENDS || !spec.session || spec.breakdowns.length > 0) return undefined
  const { scope, metric } = spec.session
  if (sessionMetricReadsAsZero(metric)) return undefined
  spec.insightType = InsightType.SESSION_STATS
  spec.session = create(SessionQuerySchema, { scope, metrics: [metric] })
  return asked
}

// As a trend of the same sessions would be answered, with the number for the whole range on its series. A range without
// a session has no series, and no number either.
const asTrend = (answer: QueryResponse, { spec }: QueryRequest): QueryResponse => {
  if (answer.result.case !== 'sessionStats') return answer
  const eventKind = spec?.session?.scope?.kind || ANY_SESSION_KIND
  const series = answer.result.value.metrics
    .filter(({ points }) => points.length > 0)
    .map(({ points, total }) => Object.assign(create(TrendSeriesSchema, { eventKind, points }), { total }))
  return { ...answer, result: { case: 'trends', value: create(TrendsResultSchema, { series }) } }
}

/**
 * Asks a chart's question with `ask`. A month's bounce rate isn't the average of its days', so an average of sessions
 * is asked for with the number of the whole range (see rangeTotal), if the server is new enough to send one.
 */
export const askWithTotalAtom = atom(
  null,
  async (get, set, request: QueryRequest, ask: (request: QueryRequest) => Promise<QueryResponse>) => {
    const stats = get(sessionStatsRefusedAtom) ? undefined : statsRequest(request)
    if (!stats) return ask(request)
    try {
      return asTrend(await ask(stats), request)
    } catch (err) {
      if (!refusesInsightType(err)) throw err
      set(sessionStatsRefusedAtom, true)
      return ask(request)
    }
  },
)
