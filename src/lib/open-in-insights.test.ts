import { create, type JsonValue } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type EventNameMeta, EventNameMetaSchema, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilter, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { AggregationType, Granularity, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { toProtoEventFilters, toProtoFilters } from '@/components/event-filters/filter-proto'
import { createEntry } from '@/hooks/use-event-filters'
import { readFilterQueryParams, readIncludeBotsParam } from '@/hooks/use-filter-query-params'
import { CRAWLER_REQUEST_EVENT } from '@/lib/crawlers'
import { TIME_RANGE_PRESETS } from '@/lib/date-presets'
import { browserTimezone } from '@/lib/timezone'
import { buttonEvent, pageEvent, plainEvent, screenEvent } from '@/test/goal-events'
import { opened } from '@/test/insights-address'
import { eventChartHref, eventListChartHref, peopleChartHref, traitChartHref, whoDidLink } from './open-in-insights'

const NOW = new Date(2026, 4, 20, 15, 30)
const DAY_MS = 86_400_000
const MAY = { from: new Date(2026, 4, 1), to: new Date(2026, 4, 15, 23, 59, 59, 999) }
const LAST_30_DAYS = { from: new Date(2026, 3, 20), to: NOW }
// The project's zone, in which those are whole days.
const HERE = browserTimezone()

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

// An event about one page, button or screen as it was sent, and what its links ask for.
const ABOUT_ONE: [string, Pick<ActivityEvent, 'kind'> & Partial<ActivityEvent>, EventFilter][] = [
  ['page', { kind: 'page_view', autoProperties: { $pathname: '/pricing' } }, pageEvent('/pricing', '/pricing/')],
  ['button', { kind: 'click', customProperties: { text: 'Book a call' } }, buttonEvent('Book a call')],
  ['screen', { kind: 'screen_view', customProperties: { screenName: 'Checkout' } }, screenEvent('Checkout')],
]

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
  it.each(ABOUT_ONE)('charts only the %s that the event is about', (_name, sent, event) => {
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

describe('whoDidLink', () => {
  const eventAt = (time: Date, kind = 'purchase') => ({ kind, occurTime: timestampFromDate(time) })
  const MAY_10 = eventAt(new Date(2026, 4, 10))
  type Args = Parameters<typeof whoDidLink>
  const whoDid = (event: Args[0], page: Partial<Args[1]> = {}) =>
    whoDidLink(event, { range: MAY, timeZone: HERE, includeBots: false, ...page })
  const listOf = (link: ReturnType<typeof whoDidLink>) => readFilterQueryParams(`?${link?.href.split('?')[1]}`)

  it("lists everybody who did the event, over the page's dates", () => {
    const link = whoDid(MAY_10)
    expect(link?.href).toMatch(/^\/profiles\?/)
    expect(link?.includeBots).toBe(false)

    const { eventFilters, propFilters, timeRange, parseWarning } = listOf(link)
    expect(parseWarning).toBeNull()
    expect(eventFilters).toMatchObject([{ kind: 'purchase', filters: [] }])
    expect(propFilters).toEqual([])
    expect(timeRange).toEqual(MAY)
  })

  // The first bar of a chart is a whole one. In Nepal an hour starts a quarter past UTC's.
  it.each([
    ["longer ago than the page's dates", '2026-03-03T08:00:00Z', '2026-03-02T18:15:00Z'],
    ['of this very moment', '2026-05-20T15:30:00Z', '2026-05-19T15:15:00Z'],
    ['from a device whose clock runs ahead', '2026-05-20T18:00:00Z', '2026-05-19T15:15:00Z'],
  ])('starts where the first bar does on the chart of an event %s, and ends with it', (_event, at, from) => {
    vi.setSystemTime(new Date('2026-05-20T15:30:00Z'))
    const event = eventAt(new Date(at))
    const page = { range: preset('Last 24 hours'), includeBots: false }
    const chart = opened(eventChartHref(event, page)?.replace('/insights?', '') ?? '')
    const { timeRange } = listOf(whoDid(event, { ...page, timeZone: 'Asia/Kathmandu' }))
    expect(timeRange).toEqual({ from: new Date(from), to: chart.timeRange?.to })
    expect(timeRange?.to.getTime()).toBeGreaterThan(new Date(at).getTime())
  })

  // The same one as its chart, and as a filter of the event here too, which Profiles shows and can remove.
  it.each(ABOUT_ONE)('lists only the people of the %s that the event is about', (_name, sent, event) => {
    const { eventFilters } = listOf(whoDid({ ...MAY_10, ...sent }))
    expect(toProtoEventFilters(eventFilters)).toEqual([plainEvent(event)])
  })

  it.each([true, false])('lists bots as the page does: %s', includeBots => {
    const link = whoDid(MAY_10, { includeBots })
    expect(link?.includeBots).toBe(includeBots)
    expect(readIncludeBotsParam(`?${link?.href.split('?')[1]}`)).toBe(includeBots)
  })

  it("lists bots for a bot's event, or the bot would be missing", () => {
    const link = whoDid({ ...MAY_10, autoProperties: { $bot: true } })
    expect(link?.includeBots).toBe(true)
    expect(readIncludeBotsParam(`?${link?.href.split('?')[1]}`)).toBe(true)
  })

  it("is missing for a bot's event on a page that has no bots switch, as its chart is", () => {
    expect(whoDid({ ...MAY_10, autoProperties: { $bot: true } }, { includeBots: undefined })).toBeUndefined()
  })

  it('says nothing about bots on a page that has no switch', () => {
    const link = whoDid(MAY_10, { includeBots: undefined })
    expect(link).toBeTruthy()
    expect(link?.includeBots).toBeUndefined()
  })

  // It would list everybody who viewed or clicked anything. The chart counts all of them too, and says so.
  it.each([
    ['page view without its page', { kind: 'page_view' }],
    ['click without its text', { kind: 'click' }],
    ['screen view without its name', { kind: 'screen_view' }],
    ['click on a button that has an email address', { kind: 'click', customProperties: { text: 'ada@example.com' } }],
  ])('is missing for a %s, though its chart is there', (_name, sent) => {
    const event = { ...MAY_10, ...sent }
    expect(whoDid(event)).toBeUndefined()
    expect(eventChartHref(event, { range: MAY, includeBots: false })).toBeTruthy()
  })

  it('is missing for the requests of crawlers, who are never people', () => {
    expect(whoDid(eventAt(NOW, CRAWLER_REQUEST_EVENT), { includeBots: true })).toBeUndefined()
  })

  it('is missing, as the chart is, for an event longer ago than a chart goes back', () => {
    expect(whoDid(eventAt(new Date(2010, 0, 1)))).toBeUndefined()
  })
})

describe('peopleChartHref', () => {
  const hrefOf = (list: Partial<Parameters<typeof peopleChartHref>[0]> = {}) =>
    peopleChartHref({
      entry: undefined,
      range: MAY,
      timeZone: HERE,
      propFilters: [],
      includeBots: false,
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
    expect(chartOfPeople({ entry: createEntry('purchase'), range: preset('Today') })?.timeRange?.to).toEqual(now)
  })

  // The Overview, whose visitors it charts, never counts them.
  it('leaves bots to Insights, which shows them for a filter that fits nobody else', () => {
    expect(chartOfPeople({ propFilters: [inIndia], includeBots: true })?.spec.includeBots).toBe(false)
    expect(chartOfPeople({ propFilters: [gptBot] })?.spec.includeBots).toBe(true)
    expect(hrefOf({ propFilters: [gptBot], includeBots: true })).not.toContain('bots=')
  })

  // Its chart counts the very people in the list.
  it.each([true, false])('shows bots as a list about an event does: %s', includeBots => {
    expect(chartOfPeople({ entry: createEntry('purchase'), includeBots })?.spec.includeBots).toBe(includeBots)
  })

  it('charts the event that a list is about, with its filters, over its dates', () => {
    const notPro = createFilter('plan', PropertySource.PROFILE, FilterOperator.NOT_EQUALS, 'pro')
    const chart = chartOfPeople({
      entry: createEntry('purchase', { filters: [over100, notPro] }),
      propFilters: [inIndia],
    })

    expect(chart?.spec).toMatchObject({
      events: [
        {
          event: { kind: 'purchase', filters: toProtoFilters([over100, notPro]) },
          aggregation: AggregationType.UNIQUE_USERS,
        },
      ],
      filterGroups: [{ filters: toProtoFilters([inIndia]) }],
    })
    expect(chart?.timeRange).toEqual(MAY)
  })

  // The server takes no filter by visits on an event.
  it("asks for the visits of a list's event in the whole chart", () => {
    const fromGoogle = createFilter(
      '$referrerDomain',
      PropertySource.SESSION_ENTRY,
      FilterOperator.EQUALS,
      'google.com',
    )
    const chart = chartOfPeople({
      entry: createEntry('purchase', { filters: [fromGoogle, over100] }),
      propFilters: [inIndia],
    })
    expect(chart?.spec.events[0].event?.filters).toMatchObject(toProtoFilters([over100]))
    expect(chart?.spec.filterGroups).toMatchObject([{ filters: toProtoFilters([inIndia, fromGoogle]) }])
  })

  // The first bar is a whole one, whatever the address says.
  it.each([
    ['hour', '2026-05-19T15:30:00Z', '2026-05-19T15:15:00Z', Granularity.HOUR],
    // With all of its first day it is over 90 days long, which are drawn by week.
    ['day', '2026-02-19T17:00:00Z', '2026-02-18T18:15:00Z', Granularity.DAY],
  ])('names the start that the chart counts from: a whole %s', (_name, from, start, granularity) => {
    const to = new Date('2026-05-20T15:30:00Z')
    const list = { entry: createEntry('purchase'), range: { from: new Date(from), to }, timeZone: 'Asia/Kathmandu' }
    expect(chartOfPeople(list)).toMatchObject({ granularity, timeRange: { from: new Date(start), to } })
  })

  it.each([
    [AggregationType.SUM, 'amount'],
    [AggregationType.TOTAL, ''],
  ])('keeps the measure that the list came with: %s', (aggregation, aggregationProperty) => {
    const entry = createEntry('purchase', { aggregation, aggregationProperty })
    expect(chartOfPeople({ entry })?.spec.events).toMatchObject([{ aggregation, aggregationProperty }])
  })

  it('keeps which percentile it came with', () => {
    const measure = { aggregation: AggregationType.PERCENTILE, aggregationProperty: 'amount', percentile: 75 }
    expect(chartOfPeople({ entry: createEntry('purchase', measure) })?.spec.events).toMatchObject([measure])
  })

  it('counts people where that measure has no property yet', () => {
    const entry = createEntry('purchase', { aggregation: AggregationType.SUM })
    expect(chartOfPeople({ entry })?.spec.events).toMatchObject([{ aggregation: AggregationType.UNIQUE_USERS }])
  })

  // Some match people without a profile too, in the chart as in the list.
  it.each([
    ['not equals', FilterOperator.NOT_EQUALS, 'pro'],
    ['not contains', FilterOperator.NOT_CONTAINS, 'pro'],
    ['not in', FilterOperator.NOT_IN, ['pro', 'team']],
    ['is not set', FilterOperator.IS_NOT_SET, undefined],
    ['not between', FilterOperator.NOT_BETWEEN, ['2', '10']],
  ])("takes along %s, asked of a person's property", (_name, operator, value) => {
    const asked = [inIndia, createFilter('plan', PropertySource.PROFILE, operator, value)]
    expect(chartOfPeople({ propFilters: asked })?.spec.filterGroups[0].filters).toMatchObject(toProtoFilters(asked))
    const buyers = chartOfPeople({ propFilters: asked, entry: createEntry('purchase') })
    expect(buyers?.spec.filterGroups[0].filters).toMatchObject(toProtoFilters(asked))
  })

  it('charts the people in a list about any event over its dates', () => {
    const chart = chartOfPeople({ entry: createEntry('') })

    expect(chart?.spec).toMatchObject({
      insightType: InsightType.TRENDS,
      events: [{ event: { kind: '', filters: [] }, aggregation: AggregationType.UNIQUE_USERS, combineKinds: true }],
    })
    expect(chart?.timeRange).toEqual(MAY)
  })

  it('is missing for dates that no chart can cover', () => {
    const range = { from: new Date(2014, 0, 1), to: NOW }
    expect(hrefOf({ entry: createEntry('purchase'), range })).toBeUndefined()
  })

  it("is null until the project's events are known, and missing where there are none", () => {
    expect(hrefOf({ projectEvents: null })).toBeNull()
    expect(hrefOf({ projectEvents: [] })).toBeUndefined()
    expect(chartOfPeople({ projectEvents: null, entry: createEntry('purchase') })?.timeRange).toEqual(MAY)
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
