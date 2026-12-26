import { create, type JsonValue } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type EventNameMeta, EventNameMetaSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry } from '@/hooks/use-event-filters'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { buttonEvent, pageEvent, screenEvent } from '@/test/goal-events'
import { opened } from '@/test/insights-address'
import { eventChartHref, eventListChartHref, peopleChartHref, traitChartHref } from './open-in-insights'

const NOW = new Date(2026, 4, 20, 15, 30)
const DAY_MS = 86_400_000
const MAY = { from: new Date(2026, 4, 1), to: new Date(2026, 4, 15, 23, 59, 59, 999) }
const LAST_30_DAYS = { from: new Date(2026, 3, 20), to: NOW }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

const preset = (label: string) => {
  const found = TIME_RANGE_PRESETS.find(item => item.label === label)
  if (!found) throw new Error(`no preset ${label}`)
  return { ...found.resolve(), label }
}

const inIndia = createFilter('$country', PropertySource.AUTO, FilterOperator.EQUALS, 'IN')
const onPro = createFilter('plan', PropertySource.PROFILE, FilterOperator.EQUALS, 'pro')
const over100 = createFilter('amount', PropertySource.CUSTOM, FilterOperator.GT, '100')
const gptBot = createFilter('$bot_reason', PropertySource.AUTO, FilterOperator.EQUALS, 'GPTBot')

const project = (counts: Record<string, number>) =>
  Object.entries(counts).map(([name, count]) => create(EventNameMetaSchema, { name, count: BigInt(count) }))
const rows = (...kinds: string[]) => kinds.map(kind => ({ kind }))

const chartOf = (list: Partial<Parameters<typeof eventListChartHref>[0]> = {}) => {
  const href = eventListChartHref({
    entries: [],
    propFilters: [],
    range: MAY,
    includeBots: false,
    projectEvents: project({ page_view: 10 }),
    listed: [],
    ...list,
  })
  return href ? opened(href.replace('/insights?', '')) : undefined
}
const kindsOf = (chart: ReturnType<typeof chartOf>) => chart?.spec.events.map(({ event }) => event?.kind)

describe('eventListChartHref', () => {
  it("charts each chosen event, by how often it happened, with its own filters and the page's", () => {
    const chart = chartOf({
      entries: [createEntry('purchase', { filters: [over100] }), createEntry('signup')],
      propFilters: [inIndia, onPro],
    })

    expect(chart?.spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [
        { event: { kind: 'purchase', filters: toProtoFilters([over100]) }, aggregation: AggregationType.TOTAL },
        { event: { kind: 'signup', filters: [] }, aggregation: AggregationType.TOTAL },
      ],
      filterGroups: [{ filters: toProtoFilters([inIndia, onPro]) }],
      // Their events are in the list.
      includeCookieless: true,
    })
    expect(chart?.timeRange).toEqual(MAY)
  })

  it.each([true, false])('shows bots as the list does: %s', includeBots => {
    expect(chartOf({ entries: [createEntry('signup')], includeBots })?.spec.includeBots).toBe(includeBots)
  })

  it('has the dates a preset stands for now, not when it was picked', () => {
    const range = preset('Today')
    vi.setSystemTime(new Date(2026, 4, 21, 9, 0))

    expect(chartOf({ range })?.timeRange).toEqual({ from: new Date(2026, 4, 21), to: new Date(2026, 4, 21, 9, 0) })
  })

  it('ends now, as the list does, and not where this minute began', () => {
    const now = new Date(2026, 4, 20, 15, 30, 40, 250)
    vi.setSystemTime(now)
    expect(chartOf({ range: preset('Today') })?.timeRange?.to).toEqual(now)
  })

  it.each([
    ['Today', Granularity.HOUR],
    ['Last 30 days', Granularity.DAY],
    ['Last 12 months', Granularity.WEEK],
  ])('has the points that suit the dates: %s', (label, granularity) => {
    expect(chartOf({ range: preset(label) })?.granularity).toBe(granularity)
  })

  it('is missing for dates that no chart can cover', () => {
    expect(chartOf({ range: undefined })).toBeUndefined()
    expect(chartOf({ range: { from: new Date(2014, 0, 1), to: NOW } })).toBeUndefined()
  })

  describe('with no event chosen', () => {
    it.each([
      ["a site's page views, however many clicks it has", { click: 500, page_view: 10 }, 'page_view'],
      ["an app's screens", { page_view: 2, screen_view: 80 }, 'screen_view'],
      ["page views by the project's own name for them", { signup: 50, pageview: 10 }, 'pageview'],
      ['the main event of a project that has neither', { click: 90, signup: 5, order_created: 40 }, 'order_created'],
    ])('charts what the Overview counts visitors by: %s', (_name, counts, kind) => {
      expect(kindsOf(chartOf({ projectEvents: project(counts), propFilters: [inIndia] }))).toEqual([kind])
    })

    it('charts the event listed most where the filters leave none of that one', () => {
      const projectEvents = project({ page_view: 500, purchase: 10, refund: 3 })
      const listed = rows('refund', 'purchase', 'purchase')

      const chart = chartOf({ projectEvents, propFilters: [over100], listed })
      expect(kindsOf(chart)).toEqual(['purchase'])
      expect(chart?.spec.filterGroups[0].filters).toMatchObject(toProtoFilters([over100]))

      expect(kindsOf(chartOf({ projectEvents, propFilters: [over100], listed: rows('refund', 'page_view') }))).toEqual([
        'page_view',
      ])
      // The newest events of a full list can all be of another kind.
      expect(kindsOf(chartOf({ projectEvents, listed }))).toEqual(['page_view'])
    })

    it("is null until the project's events are known, and missing where there are none", () => {
      const list = { entries: [], propFilters: [], range: MAY, includeBots: false, listed: [] }
      expect(eventListChartHref({ ...list, projectEvents: null })).toBeNull()
      expect(eventListChartHref({ ...list, projectEvents: [] })).toBeUndefined()

      // Neither waits for them.
      expect(kindsOf(chartOf({ projectEvents: null, entries: [createEntry('signup')] }))).toEqual(['signup'])
      expect(eventListChartHref({ ...list, projectEvents: null, range: undefined })).toBeUndefined()
    })

    it('is null until the list has answered, where the event depends on it', () => {
      const list = { entries: [], range: MAY, includeBots: false, listed: null }
      const projectEvents = project({ page_view: 500, purchase: 10 })
      expect(eventListChartHref({ ...list, projectEvents, propFilters: [over100] })).toBeNull()
      // No main event to go by.
      expect(eventListChartHref({ ...list, projectEvents: [], propFilters: [] })).toBeNull()

      expect(kindsOf(chartOf({ projectEvents, listed: null }))).toEqual(['page_view'])
      const chosen = { entries: [createEntry('signup')], propFilters: [over100] }
      expect(kindsOf(chartOf({ projectEvents, listed: null, ...chosen }))).toEqual(['signup'])
    })

    it('charts crawler requests where only crawlers came, once the list shows them', () => {
      const projectEvents = project({ [CRAWLER_REQUEST_EVENT]: 10 })
      expect(chartOf({ projectEvents })).toBeUndefined()

      const chart = chartOf({ projectEvents, listed: rows(CRAWLER_REQUEST_EVENT), includeBots: true })
      expect(kindsOf(chart)).toEqual([CRAWLER_REQUEST_EVENT])
      expect(chart?.spec.includeBots).toBe(true)
    })
  })
})

describe('eventChartHref', () => {
  const eventAt = (time: Date, autoProperties = {}) => ({
    kind: 'purchase',
    occurTime: timestampFromDate(time),
    autoProperties,
  })
  const botsOwn = { $bot: true, $bot_reason: 'asn:64500' }
  type Args = Parameters<typeof eventChartHref>
  const chartIt = (event: Args[0], page: Partial<Args[1]> = {}) => {
    const href = eventChartHref(event, { range: MAY, includeBots: false, ...page })
    return href ? opened(href.replace('/insights?', '')) : undefined
  }

  it("charts how often the event happened to everybody, over the page's dates", () => {
    const chart = chartIt(eventAt(new Date(2026, 4, 10)))

    expect(chart?.spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'purchase', filters: [] }, aggregation: AggregationType.TOTAL }],
      filterGroups: [],
      includeCookieless: true,
    })
    expect(chart?.timeRange).toEqual(MAY)
    expect(chart?.granularity).toBe(Granularity.DAY)
  })

  // As a filter of the event, which the insights page shows and can remove.
  it.each([
    ['page', { kind: 'page_view', autoProperties: { $pathname: '/pricing' } }, pageEvent('/pricing', '/pricing/')],
    ['button', { kind: 'click', customProperties: { text: 'Book a call' } }, buttonEvent('Book a call')],
    ['screen', { kind: 'screen_view', customProperties: { screenName: 'Checkout' } }, screenEvent('Checkout')],
  ])('charts only the %s that the event is about', (_name, sent, event) => {
    const chart = chartIt({ ...eventAt(NOW), ...sent })
    expect(chart?.spec).toMatchObject({ events: [{ event, aggregation: AggregationType.TOTAL }], filterGroups: [] })
  })

  it.each([true, false])('shows bots as the page does: %s', includeBots => {
    expect(chartIt(eventAt(NOW), { includeBots })?.spec.includeBots).toBe(includeBots)
  })

  it("shows bots for a bot's event, or it wouldn't be in its own chart", () => {
    expect(chartIt(eventAt(NOW, botsOwn))?.spec.includeBots).toBe(true)
  })

  it("is missing for a bot's event on a page that has no bots switch", () => {
    expect(chartIt(eventAt(NOW, botsOwn), { includeBots: undefined })).toBeUndefined()
    expect(chartIt(eventAt(NOW), { includeBots: undefined })?.spec.includeBots).toBe(false)
  })

  it('covers the last 30 days on a page without dates', () => {
    expect(chartIt(eventAt(new Date(2026, 4, 19)), { range: undefined })?.timeRange).toEqual(LAST_30_DAYS)
  })

  it('goes back to the event where that is longer ago', () => {
    const longAgo = new Date(2025, 7, 2, 11, 45)
    expect(chartIt(eventAt(longAgo), { range: undefined })?.timeRange?.from).toEqual(longAgo)
    expect(chartIt(eventAt(longAgo), { range: undefined })?.granularity).toBe(Granularity.WEEK)

    // Listed when the page opened, and past its dates since.
    const range = preset('Last 24 hours')
    const listed = new Date(NOW.getTime() - DAY_MS / 2)
    vi.setSystemTime(new Date(NOW.getTime() + DAY_MS))
    expect(chartIt(eventAt(listed), { range })?.timeRange?.from).toEqual(listed)
  })

  describe.each([
    ['with dates', 'Last 24 hours'],
    ['without dates', undefined],
  ])('on a page %s', (_name, label) => {
    it.each([
      ['of this minute', new Date(2026, 4, 20, 15, 30, 20)],
      ['of this very moment', new Date(2026, 4, 20, 15, 30, 40)],
      ['from a device whose clock runs ahead', new Date(2026, 4, 20, 18, 0)],
    ])('has an event %s in it', (_event, time) => {
      vi.setSystemTime(new Date(2026, 4, 20, 15, 30, 40))
      const chart = chartIt(eventAt(time), { range: label ? preset(label) : undefined })
      // A chart counts up to its end, and not what happened at it.
      expect(chart?.timeRange?.to.getTime()).toBeGreaterThan(time.getTime())
    })
  })

  it('is missing where the event or the dates go back further than any chart', () => {
    expect(chartIt(eventAt(new Date(2010, 0, 1)), { range: undefined })).toBeUndefined()
    expect(chartIt(eventAt(NOW), { range: { from: new Date(2014, 0, 1), to: NOW } })).toBeUndefined()
  })
})

describe('peopleChartHref', () => {
  const hrefOf = (list: Partial<Parameters<typeof peopleChartHref>[0]> = {}) =>
    peopleChartHref({
      propFilters: [],
      projectEvents: project({ purchase: 90, page_view: 10 }),
      ...list,
    })
  const chartOfPeople = (list?: Parameters<typeof hrefOf>[0]) => {
    const href = hrefOf(list)
    return href ? opened(href.replace('/insights?', '')) : undefined
  }

  it("charts the visitors of the Overview's event over the last 30 days, with the list's filters", () => {
    const chart = chartOfPeople({ propFilters: [inIndia, onPro] })

    expect(chart?.spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view', filters: [] }, aggregation: AggregationType.UNIQUE_USERS }],
      filterGroups: [{ filters: toProtoFilters([inIndia, onPro]) }],
      // They are never listed.
      includeCookieless: false,
    })
    expect(chart?.timeRange).toEqual(LAST_30_DAYS)
  })

  it('ends now, and not where this minute began', () => {
    const now = new Date(2026, 4, 20, 15, 30, 40, 250)
    vi.setSystemTime(now)
    expect(chartOfPeople()?.timeRange?.to).toEqual(now)
  })

  it('leaves bots to Insights, which shows them for a filter that fits nobody else', () => {
    expect(chartOfPeople({ propFilters: [inIndia] })?.spec.includeBots).toBe(false)
    expect(chartOfPeople({ propFilters: [gptBot] })?.spec.includeBots).toBe(true)
    expect(hrefOf({ propFilters: [gptBot] })).not.toContain('bots=')
  })

  // Profiles then lists everybody without a profile too, and a chart leaves them out.
  describe.each([
    ['not equals', FilterOperator.NOT_EQUALS, 'pro'],
    ['not contains', FilterOperator.NOT_CONTAINS, 'pro'],
    ['not in', FilterOperator.NOT_IN, ['pro', 'team']],
    ['is not set', FilterOperator.IS_NOT_SET, undefined],
  ])('%s', (_name, operator, value) => {
    it("leaves the list without a chart where it is asked of a person's property", () => {
      const onPlan = createFilter('plan', PropertySource.PROFILE, operator, value)
      expect(hrefOf({ propFilters: [inIndia, onPlan] })).toBeUndefined()
      expect(hrefOf({ propFilters: [onPlan], projectEvents: null })).toBeUndefined()
    })

    it('comes along where it is asked of anything else', () => {
      const elsewhere = createFilter('$country', PropertySource.AUTO, operator, value)
      expect(chartOfPeople({ propFilters: [elsewhere] })?.spec.filterGroups[0].filters).toMatchObject(
        toProtoFilters([elsewhere]),
      )
    })
  })

  it('takes along a range that a number of a person must not be in', () => {
    const outside = createFilter('seats', PropertySource.PROFILE, FilterOperator.NOT_BETWEEN, ['2', '10'])
    expect(chartOfPeople({ propFilters: [outside] })?.spec.filterGroups[0].filters).toMatchObject(
      toProtoFilters([outside]),
    )
  })

  it("is null until the project's events are known, and missing where there are none", () => {
    expect(hrefOf({ projectEvents: null })).toBeNull()
    expect(hrefOf({ projectEvents: [] })).toBeUndefined()
  })
})

describe('traitChartHref', () => {
  const hrefOf = (key: string, value: JsonValue, projectEvents: EventNameMeta[] | null = project({ page_view: 10 })) =>
    traitChartHref({ key, value }, projectEvents)

  it.each<[string, JsonValue, string]>([
    ['plan', 'pro', 'pro'],
    ['company', 'Harbour & Lights = "50%" + more', 'Harbour & Lights = "50%" + more'],
    ['seats', 3, '3'],
    ['score', 4.5, '4.5'],
    ['trial', false, 'false'],
    ['address.city', 'Panaji', 'Panaji'],
  ])('charts the visitors who have the same %s: %j', (property, value, asked) => {
    const chart = opened(hrefOf(property, value)?.replace('/insights?', '') ?? '')

    expect(chart.spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: 'page_view', filters: [] }, aggregation: AggregationType.UNIQUE_USERS }],
      filterGroups: [
        { filters: [{ property, source: PropertySource.PROFILE, operator: FilterOperator.EQUALS, value: asked }] },
      ],
      includeBots: false,
      includeCookieless: false,
    })
    expect(chart.timeRange).toEqual(LAST_30_DAYS)
  })

  it('is missing where it would chart one person', () => {
    expect(hrefOf('email', 'ana@example.com')).toBeUndefined()
    expect(hrefOf('FirstName', 'Ana')).toBeUndefined()
    expect(hrefOf('contact', 'ana@example.com')).toBeUndefined()
    expect(hrefOf('contact', 15550100199)).toBeUndefined()
  })

  it.each<[string, string, JsonValue]>([
    ['a list', 'tags', ['a', 'b']],
    ['an object', 'address', { city: 'Panaji' }],
    ['nothing', 'gone', null],
    ['an empty text', 'nickname', ''],
    ['a name that no filter can have', 'Favourite colour', 'green'],
  ])('is missing for %s', (_name, key, value) => {
    expect(hrefOf(key, value)).toBeUndefined()
    expect(hrefOf(key, value, null)).toBeUndefined()
  })

  it("is null until the project's events are known, and missing where there are none", () => {
    expect(hrefOf('plan', 'pro', null)).toBeNull()
    expect(hrefOf('plan', 'pro', [])).toBeUndefined()
  })
})
