import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { InsightQuerySpecSchema } from '@/api/genproto/shared/insights/v1/insights_pb'
import {
  OLD_TRIAL,
  OLD_TRIAL_KIND,
  READ,
  READ_BY_AI,
  READ_BY_AI_KIND,
  READ_KIND,
  SIGNED_UP,
  SIGNED_UP_KIND,
} from '@/test/saved-events'
import { crawlerOf, isCrawlerId, onlyBotsFinish, readsBotOnlyData, specReadsBotOnlyData } from './crawlers'

const scope = (kind: string, property?: string) => ({
  kind,
  filters: property ? [{ property, operator: FilterOperator.EQUALS, value: 'x' }] : [],
})

describe('specReadsBotOnlyData', () => {
  // Each insight type puts its event somewhere else, so one slot passing says nothing about the rest.
  it.each([
    ['an event row', { events: [{ event: scope('crawler_request') }] }],
    ['a top-K scope', { topK: { scope: scope('crawler_request') } }],
    ['a map scope', { map: { scope: scope('crawler_request') } }],
    ['a user-flow scope', { userFlow: { scope: scope('crawler_request') } }],
    ['the event that paths start at', { userFlow: { after: scope('crawler_request') } }],
    ['the event that paths get to', { userFlow: { before: scope('crawler_request') } }],
    ['a session scope', { session: { scope: scope('crawler_request') } }],
    ["the event with an ad's spend", { retentionSpend: { event: scope('crawler_request') } }],
  ])('sees crawler_request in %s', (_, spec) => {
    expect(specReadsBotOnlyData(spec)).toBe(true)
  })

  it.each([
    ['a breakdown', { breakdowns: [{ property: '$crawler_category' }] }],
    ['a top-K dimension', { topK: { property: '$bot_reason' } }],
    ['a user-flow node', { userFlow: { nodeProperty: '$crawler_company' } }],
    ['what a funnel counts once per', { sameProperties: ['$bot_reason'] }],
    [
      'a global filter',
      { filterGroups: [{ filters: [{ property: '$crawler_verified', operator: FilterOperator.IS_SET }] }] },
    ],
    ['an event row filter', { events: [{ event: scope('page_view', '$crawler_category') }] }],
  ])('sees a crawler property in %s', (_, spec) => {
    expect(specReadsBotOnlyData(spec)).toBe(true)
  })

  it('sees it in what a saved event counts, once that is known', () => {
    const rowOf = (kind: string) => ({ events: [{ event: { kind } }] })
    const saved = [SIGNED_UP, READ_BY_AI, READ]
    expect(specReadsBotOnlyData(rowOf(READ_BY_AI_KIND), saved)).toBe(true)
    expect(specReadsBotOnlyData(rowOf(READ_KIND), saved)).toBe(true)
    expect(specReadsBotOnlyData(rowOf(READ_BY_AI_KIND), null)).toBe(false)
    expect(specReadsBotOnlyData(rowOf(SIGNED_UP_KIND), saved)).toBe(false)
  })

  it('sees the bot flag itself', () => {
    const flag = { property: '$bot', operator: FilterOperator.EQUALS, value: 'true' }
    expect(specReadsBotOnlyData({ filterGroups: [{ filters: [flag] }] })).toBe(true)
    expect(specReadsBotOnlyData({ breakdowns: [{ property: '$bot' }] })).toBe(true)
  })

  // A negation also matches every row without the property, which is mostly people.
  it('leaves a negated filter on a bot-only property alone', () => {
    const negations = [
      { property: '$crawler_category', operator: FilterOperator.IS_NOT_SET },
      { property: '$bot_reason', operator: FilterOperator.NOT_EQUALS, value: 'GPTBot' },
      { property: '$crawler_company', operator: FilterOperator.NOT_IN, values: ['OpenAI'] },
      { property: '$crawler_verified', operator: FilterOperator.NOT_CONTAINS, value: 'fail' },
    ]
    expect(specReadsBotOnlyData({ events: [{ event: { kind: 'page_view', filters: negations } }] })).toBe(false)
    expect(specReadsBotOnlyData({ filterGroups: [{ filters: negations }] })).toBe(false)
  })

  // What people do has the flag too, as "false".
  it.each([
    ['is false', { operator: FilterOperator.EQUALS, value: 'false' }, false],
    ['is not false', { operator: FilterOperator.NOT_EQUALS, value: 'false' }, true],
    ['is not true', { operator: FilterOperator.NOT_EQUALS, value: 'true' }, false],
    ['is set', { operator: FilterOperator.IS_SET }, false],
    ['is among true alone', { operator: FilterOperator.IN, values: ['true'] }, true],
    ['is among true and false', { operator: FilterOperator.IN, values: ['true', 'false'] }, false],
    ['is not among false', { operator: FilterOperator.NOT_IN, values: ['false'] }, true],
    ['contains a part of both', { operator: FilterOperator.CONTAINS, value: 'e' }, false],
    ['lacks a part of false', { operator: FilterOperator.NOT_CONTAINS, value: 'fa' }, true],
  ])('sees a filter on the bot flag only where no person passes it: it %s', (_, filter, isSeen) => {
    expect(specReadsBotOnlyData({ filterGroups: [{ filters: [{ property: '$bot', ...filter }] }] })).toBe(isSeen)
  })

  it('leaves an ordinary query alone', () => {
    expect(
      specReadsBotOnlyData({
        events: [{ event: scope('page_view', '$country') }],
        breakdowns: [{ property: '$browser' }],
        filterGroups: [{ filters: [{ property: 'crawler_note', operator: FilterOperator.IS_SET }] }],
      }),
    ).toBe(false)
    expect(specReadsBotOnlyData({})).toBe(false)
  })
})

// A funnel can need bots for what only they do in it, and still have people by the rest.
describe('onlyBotsFinish', () => {
  const view = { event: { kind: 'page_view' } }
  const { filters } = scope('', '$crawler_category')
  it.each([
    ['an event of crawlers', { events: [view, { event: { kind: 'crawler_request' } }] }, true],
    ['a saved one that only they do', { events: [view, { event: { kind: READ_BY_AI_KIND } }] }, true],
    ['one that people do too', { events: [view, { event: { kind: READ_KIND } }] }, false],
    ['that one with a filter that people fail', { events: [{ event: scope(READ_KIND, '$crawler_category') }] }, true],
    ['one that people alone do', { events: [view, { event: { kind: SIGNED_UP_KIND } }] }, false],
    ['a deleted one, of which nobody knows', { events: [view, { event: { kind: OLD_TRIAL_KIND } }] }, false],
    ['a filter of its own that people fail', { events: [view], filterGroups: [{ filters }] }, true],
  ])('tells it of a funnel with %s', (_, spec, onlyBots) => {
    const funnel = create(InsightQuerySpecSchema, spec)
    expect(onlyBotsFinish(funnel, [SIGNED_UP, READ_BY_AI, READ, OLD_TRIAL])).toBe(onlyBots)
  })
})

describe('readsBotOnlyData', () => {
  it('reads kinds and filters as the explorer holds them', () => {
    const filter = (property: string, operator: FilterOperator) => ({ property, operator })
    expect(readsBotOnlyData(['page_view', 'crawler_request'], [])).toBe(true)
    expect(readsBotOnlyData([''], [filter('$bot_reason', FilterOperator.EQUALS)])).toBe(true)
    expect(readsBotOnlyData(['page_view'], [filter('$pathname', FilterOperator.EQUALS)])).toBe(false)
    expect(readsBotOnlyData(['page_view'], [filter('$bot_reason', FilterOperator.IS_NOT_SET)])).toBe(false)
  })
})

describe('crawler identity', () => {
  it('reads the agent off a crawler request', () => {
    expect(
      crawlerOf({
        $bot_reason: 'GPTBot',
        $crawler_company: 'OpenAI',
        $crawler_category: 'training',
        $crawler_verified: 'verified',
      }),
    ).toEqual({ name: 'GPTBot', company: 'OpenAI', category: 'training', verified: 'verified' })
  })

  it('leaves what the request lacks unset', () => {
    expect(crawlerOf({ $bot_reason: 'AhrefsBot', $crawler_category: 'seo' })).toEqual({
      name: 'AhrefsBot',
      company: undefined,
      category: 'seo',
      verified: undefined,
    })
    expect(crawlerOf(undefined).name).toBe('Crawler')
  })

  it('knows the reserved id prefix', () => {
    expect(isCrawlerId('crawler-gptbot')).toBe(true)
    expect(isCrawlerId('cookieless-abc')).toBe(false)
    expect(isCrawlerId('user-crawler-1')).toBe(false)
  })
})
