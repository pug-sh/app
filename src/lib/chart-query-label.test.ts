import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilterSchema, FilterOperator, type PropertyFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { AnnotationSchema } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { InsightQuerySpecSchema, InsightType, SessionMetric } from '@/api/genproto/shared/insights/v1/insights_pb'
import { SavedEventSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { SIGNED_UP } from '@/test/saved-events'
import { speak } from '@/test/speak'
import { chartFiltersLabel, chartQueryLabel, countsLabel, eventKinds, sharesEventKind } from './chart-query-label'

type SpecInit = MessageInitShape<typeof InsightQuerySpecSchema>

const spec = (fields: SpecInit) => create(InsightQuerySpecSchema, fields)
const trendsOf = (...kinds: string[]) =>
  spec({ insightType: InsightType.TRENDS, events: kinds.map(kind => ({ event: { kind } })) })
const sessions = (kind?: string) =>
  spec({
    insightType: InsightType.TRENDS,
    session: { metric: SessionMetric.SESSIONS, scope: kind === undefined ? undefined : { kind } },
  })

describe('eventKinds', () => {
  it('lists each event of a chart once, in its order', () => {
    expect(eventKinds(trendsOf('signup', 'purchase', 'signup'))).toEqual(['signup', 'purchase'])
  })

  // These have no events of their own to list: each reads those its one scope lets in.
  it.each<[string, SpecInit]>([
    ['a session metric', { session: { scope: { kind: 'page_view' } } }],
    ['a ranking', { topK: { scope: { kind: 'page_view' } } }],
    ['a map', { map: { scope: { kind: 'page_view' } } }],
    ['a user flow', { userFlow: { scope: { kind: 'page_view' } } }],
  ])("finds the event of %s in the query's scope", (_name, fields) => {
    expect(eventKinds(spec(fields))).toEqual(['page_view'])
  })

  it('lists the events that paths start at and get to', () => {
    const [signup, purchase] = [{ kind: 'signup' }, { kind: 'purchase' }]
    expect(eventKinds(spec({ userFlow: { after: signup } }))).toEqual(['signup'])
    expect(eventKinds(spec({ userFlow: { before: purchase } }))).toEqual(['purchase'])
    expect(eventKinds(spec({ userFlow: { after: signup, before: purchase } }))).toEqual(['signup', 'purchase'])
  })

  it('lists none for a chart of every event', () => {
    expect(eventKinds(sessions())).toEqual([])
    expect(eventKinds(sessions(''))).toEqual([])
    expect(eventKinds(trendsOf('signup', ''))).toEqual([])
  })
})

describe('sharesEventKind', () => {
  it.each([
    ['is on a chart of its event', trendsOf('signup'), trendsOf('signup'), true],
    ['shares one event of several', trendsOf('signup', 'purchase'), trendsOf('purchase', 'search'), true],
    ['is on a chart of other events', trendsOf('signup'), trendsOf('purchase', 'search'), false],
    ["is on the session chart it's from", sessions('page_view'), sessions('page_view'), true],
    ['is from a chart of every event', sessions(), trendsOf('purchase'), true],
    ['is on a chart of every event', trendsOf('signup'), sessions(), true],
    ['has no chart', undefined, trendsOf('purchase'), true],
    ['is on a chart that says nothing of its query', trendsOf('signup'), undefined, true],
  ])('a note that %s', (_name, chartQuery, chart, shares) => {
    expect(sharesEventKind(create(AnnotationSchema, { chartQuery }), chart)).toBe(shares)
  })
})

describe('chartQueryLabel', () => {
  const INDIA = { property: '$country', operator: FilterOperator.EQUALS, value: 'IN' }
  const narrowedBy = (...filters: MessageInitShape<typeof PropertyFilterSchema>[]) =>
    chartQueryLabel(spec({ events: [{ event: { kind: 'checkout_completed' } }], filterGroups: [{ filters }] }))

  it('names the events, then what they are narrowed to', () => {
    expect(chartQueryLabel(trendsOf('signup', 'purchase'))).toBe('signup, purchase')
    expect(narrowedBy(INDIA)).toBe('checkout_completed, country India')
  })

  it.each([
    ['a list', { ...INDIA, operator: FilterOperator.IN, values: ['IN', 'NP'] }, 'country in India, Nepal'],
    ['an exclusion', { ...INDIA, operator: FilterOperator.NOT_EQUALS }, 'country not equals India'],
    ['a number', { property: 'amount', operator: FilterOperator.GT, value: '100' }, 'amount greater than 100'],
    ['a presence', { property: '$utmSource', operator: FilterOperator.IS_SET }, 'utmSource is set'],
    [
      'the page that visits began on',
      {
        property: '$pathname',
        source: PropertySource.SESSION_ENTRY,
        operator: FilterOperator.EQUALS,
        value: '/search',
      },
      'Entry page /search',
    ],
    [
      'any other property where visits end',
      { ...INDIA, source: PropertySource.SESSION_EXIT },
      'country at the end India',
    ],
  ])('says how %s narrows them', (_name, filter, words) => {
    expect(narrowedBy(filter)).toBe(`checkout_completed, ${words}`)
  })

  it("has an event's own filters too, and each filter once", () => {
    const own = { property: 'plan', operator: FilterOperator.EQUALS, value: 'pro' }
    const label = chartQueryLabel(
      spec({
        events: [{ event: { kind: 'signup', filters: [own] } }, { event: { kind: 'purchase', filters: [own] } }],
        filterGroups: [{ filters: [INDIA] }],
      }),
    )
    expect(label).toBe('signup, purchase, plan pro, country India')
  })

  it('has two filters at most, and counts the rest', () => {
    const named = ['a', 'b', 'c', 'd'].map(property => ({ property, operator: FilterOperator.EQUALS, value: '1' }))
    expect(narrowedBy(...named)).toBe('checkout_completed, a 1, b 1 and 2 more')
  })

  it('puts the comma of the language between them', () => {
    speak('zh')
    expect(chartQueryLabel(trendsOf('signup', 'purchase'))).toBe('signup、purchase')
    expect(narrowedBy({ ...INDIA, operator: FilterOperator.IN, values: ['IN', 'NP'] })).toMatch(/ 印度、尼泊尔$/)
    expect(narrowedBy(INDIA, { ...INDIA, property: 'plan', value: 'pro' })).toBe(
      'checkout_completed、country 印度、plan pro',
    )
  })

  it('says so of a chart of every event', () => {
    expect(chartQueryLabel(sessions())).toBe('all events')
  })

  it('names the event of a chart that has no rows', () => {
    expect(chartQueryLabel(sessions('signup'))).toBe('signup')
  })

  it('names a saved event, and never by its id', () => {
    const chart = trendsOf('@d5l0a1b2c3d4e5f6g7h8', 'purchase')
    expect(chartQueryLabel(chart, kind => (kind === 'purchase' ? kind : 'Signed up'))).toBe('Signed up, purchase')
    expect(chartQueryLabel(chart)).toBe('Saved event, purchase')
  })

  it('names a row of any event as the chart does, also beside another', () => {
    expect(chartQueryLabel(trendsOf(''))).toBe('Any event')
    expect(chartQueryLabel(trendsOf('signup', '', ''))).toBe('signup, Any event')
  })
})

describe('chartFiltersLabel', () => {
  const equals = (property: string, value: string) => ({ property, operator: FilterOperator.EQUALS, value })
  const chart = (...filters: MessageInitShape<typeof PropertyFilterSchema>[]) =>
    spec({ events: [{ event: { kind: 'signup' } }], filterGroups: [{ filters }] })

  it('has what narrows a chart, and nothing of what it reads', () => {
    expect(chartFiltersLabel(chart(equals('$country', 'IN'), equals('plan', 'pro')))).toBe('country India, plan pro')
    expect(chartFiltersLabel(chart())).toBe('')
  })

  it('says a filter in the words it is given, and those once', () => {
    const chosen = chart(equals('plan', 'pro'), equals('plan', 'team'), equals('seats', '5'), equals('role', 'admin'))
    expect(chartFiltersLabel(chosen, ({ property }) => property)).toBe('plan, seats and 1 more')
  })
})

describe('what a saved event counts, in words', () => {
  const counts = (...events: MessageInitShape<typeof EventFilterSchema>[]) =>
    countsLabel(create(SavedEventSchema, { events }))
  const PRO = { property: 'plan', operator: FilterOperator.EQUALS, value: 'pro' }

  it('names each event, with its filters in brackets', () => {
    expect(countsLabel(SIGNED_UP)).toBe('page_view (pathname /welcome) or account_created')
    expect(counts({ kind: 'signin' }, { kind: 'login' }, { kind: 'page_view', filters: [PRO] })).toBe(
      'signin, login, or page_view (plan pro)',
    )
  })

  it('names all the filters of one alone', () => {
    const country = { property: '$country', operator: FilterOperator.IN, values: ['IN', 'NP'] }
    expect(counts({ kind: 'page_view', filters: [PRO, country] })).toBe('page_view (plan pro, country in India, Nepal)')
  })
})
