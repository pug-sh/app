import { expect, it } from 'vitest'
import {
  AggregationType,
  Granularity,
  InsightType,
  type QueryRequest,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { asks, opened } from '@/test/insights-address'
import { buildCountryMapQuery as buildProductMapQuery } from '../dashboards/activity-map'
import { buildBreakdownQuery, buildFunnelQuery, buildTopEventsQuery, buildTrendsQuery } from './analytics-queries'
import {
  buildAiVisitsBreakdownQuery,
  buildAiVisitsQuery,
  buildCrawlerAgentsQuery,
  buildCrawlerPagesQuery,
  buildCrawlerProblemsQuery,
  buildCrawlerPurposeQuery,
} from './crawler-queries'
import { overviewLinks } from './overview-links'
import {
  buildEventKindTopKQuery,
  buildSessionBreakdownQuery,
  buildTopKBreakdownQuery,
  buildCountryMapQuery as buildTrafficMapQuery,
  buildTrafficStatQuery,
} from './traffic-queries'

const { TRENDS } = InsightType
const VISIT = 'page_view'
const WINDOW = {
  range: { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-07T23:59:59.999Z') },
  granularity: Granularity.DAY,
  timeZone: 'UTC',
}

const chartOn = (id: Parameters<typeof buildTrafficStatQuery>[1]) => buildTrafficStatQuery(VISIT, id, TRENDS)

// i: Open in Insights, e: See events, p: See people.
it.each<[string, QueryRequest, string]>([
  ['the chart on visitors', chartOn('users'), 'iep'],
  ['the chart on pageviews', chartOn('pageviews'), 'iep'],
  ['the chart on sessions', chartOn('sessions'), 'iep'],
  ['the chart on pages per session', chartOn('pagesPerSession'), 'iep'],
  ['the chart on bounce rate', chartOn('bounceRate'), 'iep'],
  ['the chart on visit duration', chartOn('avgDuration'), 'iep'],
  ['Pages', buildTopKBreakdownQuery(VISIT, '$pathname', AggregationType.UNIQUE_USERS), 'iep'],
  ["an app's Screens", buildTopKBreakdownQuery('screen_view', 'screenName', AggregationType.TOTAL), 'iep'],
  ['Sources', buildSessionBreakdownQuery(VISIT, SessionMetric.SESSIONS, '$utmSource'), 'iep'],
  ['Entry pages', buildSessionBreakdownQuery(VISIT, SessionMetric.ENTRY, '$pathname'), 'ep'],
  ['Exit pages', buildSessionBreakdownQuery(VISIT, SessionMetric.EXIT, '$pathname'), 'ep'],
  ['the map', buildTrafficMapQuery(VISIT), 'iep'],
  ['Events', buildEventKindTopKQuery(), 'iep'],
  ['a product number', buildTrendsQuery('signup', AggregationType.UNIQUE_USERS), 'iep'],
  ['the product map', buildProductMapQuery(VISIT), 'iep'],
  ['Platform breakdown', buildBreakdownQuery(VISIT, '$os'), 'iep'],
  ['Most frequent events', buildTopEventsQuery(), 'iep'],
  ['the auto funnel', buildFunnelQuery(['signup', 'purchase']), 'ie'],
  ['the crawler chart', buildCrawlerPurposeQuery('answers', TRENDS, []), 'ie'],
  ['the crawler table', buildCrawlerAgentsQuery([]), 'ie'],
  ['crawler pages', buildCrawlerPagesQuery('answers', []), 'ie'],
  ['crawler problems', buildCrawlerProblemsQuery([]), 'ie'],
  ['visits from AI', buildAiVisitsQuery(VISIT, TRENDS), ''],
  ['where visits from AI began', buildAiVisitsBreakdownQuery(VISIT, '$referrerDomain'), ''],
])('gives %s its links, and its own query to Insights', (_, query, letters) => {
  const { insights, events, people } = overviewLinks(query, WINDOW)
  expect([insights && 'i', events && 'e', people && 'p'].filter(Boolean).join('')).toBe(letters)

  if (!insights || !query.spec) return
  const { spec, timeRange, granularity } = opened(insights.slice('/insights?'.length))
  const own = { filterGroupsOperator: 'LOGICAL_OPERATOR_AND', ...asks(query.spec) }
  // Insights draws 25 values of a breakdown, whatever the tile asked for.
  expect(asks(spec)).toEqual(query.spec.breakdowns.length > 0 ? { ...own, breakdownLimit: 25 } : own)
  expect({ timeRange, granularity }).toEqual({ timeRange: WINDOW.range, granularity: WINDOW.granularity })
})

it("leaves the tile's own query as it was", () => {
  const query = buildBreakdownQuery(VISIT, '$os')
  overviewLinks(query, WINDOW)
  expect(query.spec?.breakdownLimit).toBe(50)
})
