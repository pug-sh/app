import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  type PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import { buttonEvent, pageEvent, screenEvent } from '@/test/goal-events'
import { aboutWhat, listedEvent, saysWhich } from './listed-event'
import { QUERY_LIMITS } from './query-limits'

const LONGEST = QUERY_LIMITS.valueLength ?? 0
const plain = (kind: string) => create(EventFilterSchema, { kind })
const page = ($pathname: string) => listedEvent({ kind: 'page_view', autoProperties: { $pathname } })
const click = (text: string) => listedEvent({ kind: 'click', customProperties: { text } })
const screen = (customProperties: Record<string, string>) => listedEvent({ kind: 'screen_view', customProperties })

describe('a listed event', () => {
  it.each([
    ['/pricing', ['/pricing', '/pricing/']],
    ['/pricing/', ['/pricing', '/pricing/']],
    ['/', ['/']],
    // Its own path is always one of them, or it would not be among the events that match.
    ['/pricing//', ['/pricing/', '/pricing//']],
  ])('is a view of its page, with a slash at its end and without: %s', (path, values) => {
    expect(page(path)).toEqual(pageEvent(...values))
  })

  it('is a click on its button', () => {
    const event = {
      kind: 'click',
      autoProperties: { $pathname: '/pricing' },
      customProperties: { text: 'Book a call' },
    }
    expect(listedEvent(event)).toEqual(buttonEvent('Book a call'))
  })

  it('is a view of its screen', () => {
    expect(screen({ screenName: 'Checkout', screenClass: 'CheckoutScreen' })).toEqual(screenEvent('Checkout'))
  })

  // Pug keeps a key as it was sent, and a filter asks for that key.
  it('is a view of its screen under the key it was sent with', () => {
    const snake = create(EventFilterSchema, {
      kind: 'screen_view',
      filters: [
        {
          property: 'screen_name',
          source: PropertySource.CUSTOM,
          operator: FilterOperator.EQUALS,
          value: 'Checkout',
        },
      ],
    })
    expect(screen({ screen_name: 'Checkout' })).toEqual(snake)
    expect(screen({ screen_name: 'Checkout', screenName: '' })).toEqual(snake)
    expect(screen({ screen_name: 'Cart', screenName: 'Checkout' })).toEqual(screenEvent('Checkout'))
  })

  it.each(['form_submit', 'rage_click', 'tour_booked'])('is any %s otherwise, wherever it happened', kind => {
    const properties = { text: 'Book a call', screenName: 'Checkout' }
    const event = { kind, autoProperties: { $pathname: '/pricing' }, customProperties: properties }
    expect(listedEvent(event)).toEqual(plain(kind))
  })

  it.each(['page_view', 'click', 'screen_view'])('is any %s where it does not say which', kind => {
    expect(listedEvent({ kind })).toEqual(plain(kind))
    for (const blank of ['', ' \n']) {
      const properties = { autoProperties: { $pathname: blank }, customProperties: { text: blank, screenName: blank } }
      expect(listedEvent({ kind, ...properties })).toEqual(plain(kind))
    }
  })

  // The server counts characters, of which an emoji is one.
  it('is any of its kind where a filter has no room for which', () => {
    const longest = '🚀'.repeat(LONGEST)
    expect(click(longest)).toEqual(buttonEvent(longest))
    expect(click(`${longest}!`)).toEqual(plain('click'))
    expect(screen({ screenName: `${longest}!` })).toEqual(plain('screen_view'))
    expect(page(`/${longest}`)).toEqual(plain('page_view'))
  })

  // An account button can show its person's own address.
  it('is any of its kind where an email address says which', () => {
    expect(click('ana@example.com')).toEqual(plain('click'))
    expect(click('Signed in as ana@example.com')).toEqual(plain('click'))
    expect(screen({ screenName: 'Chat with ana@example.com' })).toEqual(plain('screen_view'))
    expect(page('/users/ana@example.com')).toEqual(plain('page_view'))
    expect(page('/users/ana%40example.com/orders')).toEqual(plain('page_view'))
  })

  it('is a view of its page where that has an ID in its path, as many public ones do', () => {
    const path = '/listings/64b7f0c2e4b0a1a2b3c4d5e6'
    expect(page(path)).toEqual(pageEvent(path, `${path}/`))
  })

  it('is a view of the longest path without a slash at its end alone', () => {
    const path = `/${'a'.repeat(LONGEST - 1)}`
    expect(page(path)).toEqual(pageEvent(path))
  })

  it('keeps the name it was sent under', () => {
    const { filters } = pageEvent('/pricing', '/pricing/')
    expect(listedEvent({ kind: 'pageview', autoProperties: { $pathname: '/pricing' } })).toEqual(
      create(EventFilterSchema, { kind: 'pageview', filters }),
    )
  })
})

describe('whether a listed event says which page, button or screen it was', () => {
  type Listed = Parameters<typeof saysWhich>[0]

  it.each<[string, Listed]>([
    ['a page by its path', { kind: 'page_view', autoProperties: { $pathname: '/pricing' } }],
    ['a button by its text', { kind: 'click', customProperties: { text: 'Book a call' } }],
    ['a screen by its name', { kind: 'screen_view', customProperties: { screen_name: 'Checkout' } }],
    // It was none of them.
    ['any other event as it is', { kind: 'tour_booked' }],
  ])('it says %s', (_, event) => {
    expect(saysWhich(event)).toBe(true)
  })

  it.each<[string, Listed]>([
    ['a page without a path', { kind: 'page_view' }],
    ['one under the name it was sent with', { kind: 'pageview' }],
    ['a button without a text', { kind: 'click', customProperties: { tag: 'button' } }],
    ['a screen with a blank name', { kind: 'screen_view', customProperties: { screenName: ' ' } }],
    ['a page with an email address in it', { kind: 'page_view', autoProperties: { $pathname: '/ana@example.com' } }],
    ['a longer text than a filter takes', { kind: 'click', customProperties: { text: 'a'.repeat(LONGEST + 1) } }],
  ])('it does not: %s', (_, event) => {
    expect(saysWhich(event)).toBe(false)
  })
})

describe('what an event is about', () => {
  const { EQUALS, NOT_EQUALS, IN } = FilterOperator
  type Filter = MessageInitShape<typeof PropertyFilterSchema>
  const event = (kind: string, ...filters: Filter[]) => create(EventFilterSchema, { kind, filters })
  const onPricing = { property: '$pathname', operator: EQUALS, value: '/pricing' }
  const oneOf = (property: string, ...values: string[]) => ({ property, operator: IN, values })

  it.each<[string, EventFilter]>([
    ['/pricing', pageEvent('/pricing', '/pricing/')],
    ['/', pageEvent('/')],
    ['/pricing', event('pageview', onPricing)],
    ['Book a call', buttonEvent('Book a call')],
    ['Checkout', screenEvent('Checkout')],
    ['Checkout', event('screen_view', oneOf('screen_name', 'Checkout'))],
    // Only a page is the same with a slash at its end.
    ['Checkout/', event('screen_view', oneOf('screenName', 'Checkout/'))],
  ])('is %s', (what, of) => {
    expect(aboutWhat(of)).toBe(what)
  })

  it.each<[string, EventFilter]>([
    ['any page', event('page_view')],
    ['two pages', pageEvent('/pricing', '/docs')],
    ['two buttons, one with a slash at its end', event('click', oneOf('text', 'Next', 'Next/'))],
    ['every page but one', event('page_view', { ...onPricing, operator: NOT_EQUALS })],
    ['a page in one country', event('page_view', onPricing, { property: '$country', operator: EQUALS, value: 'IN' })],
    ['any button of a page', event('click', onPricing)],
    ['another event on a page', event('form_submit', onPricing)],
    ['an event with the name of something else in the code', event('constructor', onPricing)],
  ])('is nothing of its own for %s', (_, of) => {
    expect(aboutWhat(of)).toBeUndefined()
  })
})
