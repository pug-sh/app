import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  VisualizationOptions_YAxisFormat as Format,
  VisualizationOptionsSchema,
} from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import {
  AggregationType,
  InsightQuerySpecSchema,
  InsightType,
  SessionMetric,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { speakTestLanguage } from '@/test/test-language'
import { formatValue, tileValueFormat } from '../value-format'
import { chartFigure, type GivenFigure } from './chart-figure'

type Spec = MessageInitShape<typeof InsightQuerySpecSchema>
const event = (kind: string, aggregation: AggregationType, aggregationProperty = '', percentile?: number): Spec => ({
  events: [{ event: { kind }, aggregation, aggregationProperty, percentile }],
})
const amount = (aggregation: AggregationType, percentile?: number) =>
  event('purchase', aggregation, 'amount', percentile)
const { PERCENTILE, TRIMMED_AVG, MODE, DISTINCT, STDDEV } = AggregationType
const session = (metric: SessionMetric): Spec => ({ session: { metric, scope: { kind: 'page_view' } } })
const inIndia: Spec = {
  events: [
    {
      event: { kind: 'sign_up', filters: [{ property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }] },
      aggregation: AggregationType.UNIQUE_USERS,
    },
  ],
}
// As a tile has it whose owner has touched neither its unit nor its decimals.
const untouched = tileValueFormat(create(VisualizationOptionsSchema, { hideSparkline: true }))

it.each<[string, Spec, GivenFigure | undefined, string, string]>([
  [
    'what the page calls it',
    event('page_view', AggregationType.UNIQUE_USERS),
    { name: 'Visitors' },
    'Visitors',
    '45.23',
  ],
  ['events', event('sign_up', AggregationType.TOTAL), undefined, 'sign_up', '45.23'],
  ['events of an older chart', event('sign_up', AggregationType.UNSPECIFIED), undefined, 'sign_up', '45.23'],
  ['people', inIndia, undefined, 'Unique users: sign_up, country India', '45.23'],
  ['an average per person', event('sign_up', AggregationType.PER_USER_AVG), {}, 'Avg per user: sign_up', '45.23'],
  [
    'a sum, as its tile prints it',
    event('purchase', AggregationType.SUM, 'amount'),
    { format: { kind: Format.CURRENCY_USD } },
    'Sum of amount: purchase',
    '$45.23',
  ],
  ['a median', amount(PERCENTILE, 50), undefined, 'Median of amount: purchase', '45.23'],
  ['a percentile', amount(PERCENTILE, 90), undefined, '90th percentile of amount: purchase', '45.23'],
  ['the 1st', amount(PERCENTILE, 1), undefined, '1st percentile of amount: purchase', '45.23'],
  ['the 2nd', amount(PERCENTILE, 2), undefined, '2nd percentile of amount: purchase', '45.23'],
  ['the 93rd', amount(PERCENTILE, 93), undefined, '93rd percentile of amount: purchase', '45.23'],
  ['one with decimals', amount(PERCENTILE, 99.9), undefined, '99.9th percentile of amount: purchase', '45.23'],
  ['a trimmed average', amount(TRIMMED_AVG), undefined, 'Average of amount without extremes: purchase', '45.23'],
  ['the commonest value', amount(MODE), undefined, 'Most common value of amount: purchase', '45.23'],
  ['how many values', amount(DISTINCT), undefined, 'Different values of amount: purchase', '45.23'],
  ['how far apart', amount(STDDEV), undefined, 'Standard deviation of amount: purchase', '45.23'],
  ['sessions', session(SessionMetric.SESSIONS), undefined, 'Sessions', '45.23'],
  ['a bounce rate', session(SessionMetric.BOUNCE_RATE), undefined, 'Bounce rate', '45.2%'],
  ['a bounce rate on a tile', session(SessionMetric.BOUNCE_RATE), { format: untouched }, 'Bounce rate', '45.2%'],
  [
    'a bounce rate on a tile with a unit',
    session(SessionMetric.BOUNCE_RATE),
    { format: { kind: Format.NUMBER, suffix: ' of 100' } },
    'Bounce rate',
    '45.23 of 100',
  ],
  ['how long a session is', session(SessionMetric.AVG_DURATION), undefined, 'Session duration', '45s'],
  ['events a session', session(SessionMetric.AVG_EVENTS_PER_SESSION), undefined, 'Events per session', '45.2'],
])('%s', (_name, spec, given, name, printed) => {
  const figure = chartFigure(create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...spec }), given)
  expect(figure.name).toBe(name)
  expect(formatValue(45.23, figure.format, 'full')).toBe(printed)
})

it("keeps a page translator off an event's name alone", () => {
  const translate = (spec: Spec, given?: GivenFigure) =>
    chartFigure(create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...spec }), given).translate
  expect(translate(event('sign_up', AggregationType.TOTAL))).toBe('no')
  expect(translate(event('page_view', AggregationType.UNIQUE_USERS), { name: 'Visitors' })).toBeUndefined()
  expect(translate(session(SessionMetric.BOUNCE_RATE))).toBeUndefined()
})

it('can be translated, but for the event', () => {
  speakTestLanguage()
  const named = (spec: Spec) =>
    chartFigure(create(InsightQuerySpecSchema, { insightType: InsightType.TRENDS, ...spec })).name
  expect(named(session(SessionMetric.BOUNCE_RATE))).not.toMatch(/[a-z]/i)
  for (const spec of [amount(AggregationType.SUM), amount(PERCENTILE, 50), amount(PERCENTILE, 90), amount(STDDEV)]) {
    expect(named(spec).replace(/purchase|amount/g, '')).not.toMatch(/[a-z]/i)
  }
})
