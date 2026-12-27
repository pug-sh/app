import { describe, expect, it } from 'vitest'
import { type EventNameMeta, PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import {
  AggregationType,
  InsightType,
  RetentionJoin,
  RetentionMeasure,
} from '@/api/genproto/shared/insights/v1/insights_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { createEntry, type EventFilterEntry } from '@/hooks/use-event-filters'
import { pickBindings } from '../overview/tile-bindings'
import { parseSpecRetention } from './retention-options'
import { fillIn, type RetentionShortcut } from './retention-shortcuts'

const { SUM, AVG } = AggregationType
const { TRENDS, RETENTION } = InsightType
const { PER_PERSON, TOTAL: IN_TOTAL, RETURN_ON_SPEND } = RetentionMeasure
const { UNSPECIFIED, FIRST_EVER } = RetentionJoin
const { EQUALS } = FilterOperator

const is = (property: string, value: string) => createFilter(property, PropertySource.CUSTOM, EQUALS, value)
const inGoa = is('$region', 'Goa')
const inUSD = is('currency', 'USD')

const row = (kind: string, aggregation?: AggregationType, aggregationProperty?: string) =>
  createEntry(kind, { aggregation, aggregationProperty })
const filtered = (kind: string, ...filters: EventFilterEntry['filters']) => createEntry(kind, { filters })
const added = (kind: string, aggregationProperty: string, retentionMeasure = PER_PERSON) =>
  createEntry(kind, { aggregation: SUM, aggregationProperty, retentionMeasure })

// Each event as often as it's written here, the busiest first.
const project = (...names: string[]) =>
  pickBindings(names.map((name, i) => ({ name, count: BigInt(names.length - i) }) as EventNameMeta))
const SHOP = ['page_view', 'signin', 'signup', 'purchase']
const ADVERTISER = [...SHOP, 'ad_spend']

type Given = {
  insightType?: InsightType
  entries?: EventFilterEntry[]
  breakdowns?: string[]
  retention?: Partial<ReturnType<typeof parseSpecRetention>>
}
const fill = (
  shortcut: RetentionShortcut,
  names: string[],
  { insightType = TRENDS, entries = [], breakdowns = [], retention }: Given = {},
) =>
  fillIn(
    shortcut,
    { insightType, entries, breakdowns, retention: { ...parseSpecRetention(), ...retention } },
    project(...names),
  )

// `signup, amount of purchase`, with a `?` for what isn't picked yet.
const read = ({ entries: [first, second] }: ReturnType<typeof fill>) => {
  expect(second.aggregation).toBe(SUM)
  return `${first.kind || '?'}, ${second.aggregationProperty || '?'} of ${second.kind || '?'}`
}
const SHORTCUTS = ['lifetime-value', 'return-on-spend'] as const

describe('the events of a lifetime value', () => {
  it.each([
    ['what makes somebody new', SHOP, 'signup, amount of purchase'],
    ['an account created', ['signin', 'account_created', 'invoice_paid'], 'account_created, amount of invoice_paid'],
    // Signing in is no start: the same person does it again and again.
    ['visits where nobody signs up', ['page_view', 'signin', 'purchase'], 'page_view, amount of purchase'],
    ['the first payment itself', ['purchase'], 'purchase, amount of purchase'],
    // Many a project calls its payments something else.
    ['a sign-up, with the payment left to choose', ['signup', 'order_paid'], 'signup, ? of ?'],
    ['nothing in a project without events', [], '?, ? of ?'],
  ])('start with %s', (_, names, expected) => {
    const filled = fill('lifetime-value', names)
    expect(read(filled)).toBe(expected)
    expect(filled).toMatchObject({ insightType: RETENTION, breakdowns: [] })
    expect(filled.entries.map(({ retentionMeasure }) => retentionMeasure)).toEqual([undefined, PER_PERSON])
  })

  it('leave a first event that the form has', () => {
    const entries = [row('trial'), row('add_to_cart')]
    expect(read(fill('lifetime-value', SHOP, { insightType: RETENTION, entries }))).toBe('trial, amount of purchase')
    // A trend's first event is one of several, and no start.
    expect(read(fill('lifetime-value', SHOP, { insightType: TRENDS, entries }))).toBe('signup, amount of purchase')
  })
})

describe('what people pay, for either shortcut', () => {
  it.each<[string, InsightType, EventFilterEntry[], string]>([
    ['other events', TRENDS, [row('page_view'), row('add_to_cart')], 'amount of purchase'],
    // What the form has in its place already stays.
    ['a sum', TRENDS, [row('order', SUM, 'total')], 'total of order'],
    ['an average', TRENDS, [row('signup'), row('order', AVG, 'total')], 'total of order'],
    ['the second of two sums', TRENDS, [row('cart', SUM, 'size'), row('order', SUM, 'total')], 'total of order'],
    ['a sum of nothing yet', RETENTION, [row('trial'), added('order', '')], 'amount of purchase'],
    ['a sum in total', RETENTION, [row('trial'), added('order', 'total', IN_TOTAL)], 'total of order'],
  ])('is filled in over %s', (_, insightType, entries, expected) => {
    for (const shortcut of SHORTCUTS) {
      expect(read(fill(shortcut, SHOP, { insightType, entries })).split(', ')[1]).toBe(expected)
    }
  })

  it('is a row of its own, beside the one that a trend added up', () => {
    const { entries } = fill('lifetime-value', SHOP, { insightType: RETENTION, entries: [row('order', SUM, 'total')] })
    expect(entries.map(({ kind }) => kind)).toEqual(['order', 'purchase'])
    expect(new Set(entries.map(({ id }) => id)).size).toBe(2)
  })

  it('is any event that the form has there, where no payment has a known name', () => {
    for (const shortcut of SHORTCUTS) {
      for (const second of [row('order'), added('order', '')]) {
        const given = { insightType: RETENTION, entries: [row('signup'), second] }
        expect(read(fill(shortcut, ['signup', 'order'], given))).toBe('signup, ? of order')
      }
    }
  })
})

describe('the filters that a form has on an event', () => {
  const filters = ({ entries }: ReturnType<typeof fill>) => entries.map(entry => entry.filters)

  it('stay with it', () => {
    const entries = [filtered('signup', inGoa), filtered('page_view', inGoa), filtered('purchase', inUSD)]
    for (const shortcut of SHORTCUTS) {
      expect(filters(fill(shortcut, SHOP, { entries }))).toEqual([[inGoa], [inUSD]])
    }
  })

  it('stay in the row they are in, where both have the same event', () => {
    const given = (kind: string) => ({
      insightType: RETENTION,
      entries: [filtered(kind, inGoa), filtered(kind, inUSD)],
    })
    expect(filters(fill('lifetime-value', SHOP, given('purchase')))).toEqual([[inGoa], [inUSD]])
    expect(filters(fill('return-on-spend', ['page_view'], given('page_view')))).toEqual([[inGoa], [inUSD]])
  })

  // An assistant can save such an event.
  it('are an event by themselves', () => {
    const inDollars = createEntry('', { filters: [inUSD], aggregation: SUM, aggregationProperty: 'total' })
    const given = { insightType: RETENTION, entries: [filtered('', inGoa), inDollars] }
    const filled = fill('lifetime-value', SHOP, given)
    expect(read(filled)).toBe('?, total of ?')
    expect(filters(filled)).toEqual([[inGoa], [inUSD]])
    expect(filled.retention.join).toBe(UNSPECIFIED)
  })
})

describe('a return on ad spend', () => {
  const roas = (names: string[], given?: Given) => fill('return-on-spend', names, given)

  // A sign-up mostly has no campaign, and a later visit can have one that brought nobody.
  it('starts with the first visit ever, by the campaign it came from', () => {
    const { retention, ...filled } = roas(ADVERTISER)
    expect(read({ ...filled, retention })).toBe('page_view, amount of purchase')
    expect(filled).toMatchObject({ insightType: RETENTION, breakdowns: ['$utmCampaign'] })
    expect(filled.entries[1].retentionMeasure).toBe(RETURN_ON_SPEND)
    expect(retention).toMatchObject({ join: FIRST_EVER, spend: { kind: 'ad_spend', aggregationProperty: 'amount' } })
  })

  it('starts with the visit also where a retention has another first event', () => {
    expect(read(roas(ADVERTISER, { insightType: RETENTION, entries: [row('trial')] }))).toMatch(/^page_view, /)
  })

  it('starts with a page view also where an app sends more than the website', () => {
    expect(read(roas(['screen_view', ...ADVERTISER]))).toMatch(/^page_view, /)
  })

  // An app sends no campaigns, so every row but one would have no spend.
  it('starts with the main event of a project without page views, by no campaign', () => {
    const filled = roas(['screen_view', 'signup', 'purchase', 'ad_spend'])
    expect(read(filled)).toBe('screen_view, amount of purchase')
    expect(filled.breakdowns).toEqual([])
  })

  it('leaves a breakdown that the chart has', () => {
    expect(roas(ADVERTISER, { breakdowns: ['$country'] }).breakdowns).toEqual(['$country'])
  })

  it('leaves the spend to choose where the project sends none by that name', () => {
    expect(roas(SHOP).retention.spend).toMatchObject({ kind: '' })
  })

  it('leaves a spend that the form has', () => {
    const spend = createEntry('ads_bill', { filters: [inUSD], aggregationProperty: 'cost' })
    const spendProperties = { $utmCampaign: 'name' }
    const { retention } = roas(ADVERTISER, { retention: { spend, spendProperties } })
    expect(retention).toEqual({ ...parseSpecRetention(), spend, spendProperties, join: FIRST_EVER })
  })
})

describe('who starts a lifetime value', () => {
  const joinOf = (names: string[], given?: Given) => fill('lifetime-value', names, given).retention.join

  it('is left to the form where people sign up, or it has a first event', () => {
    for (const join of [UNSPECIFIED, FIRST_EVER]) {
      expect(joinOf(SHOP, { retention: { join } })).toBe(join)
      const given = { insightType: RETENTION, entries: [row('trial')], retention: { join } }
      expect(joinOf(['page_view', 'purchase'], given)).toBe(join)
    }
  })

  // They visit again and again, so a regular would look like somebody new.
  it('is whoever does the main event for the first time ever where nobody signs up', () => {
    expect(joinOf(['page_view', 'signin', 'purchase'])).toBe(FIRST_EVER)
    expect(joinOf(['purchase'], { insightType: TRENDS, entries: [row('purchase', SUM, 'amount')] })).toBe(FIRST_EVER)
    expect(joinOf([])).toBe(UNSPECIFIED)
  })
})
