import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import {
  type EventFilter,
  EventFilterSchema,
  FilterOperator,
  PropertyFilterSchema,
} from '@/api/genproto/common/v1/filters_pb'
import { CreateRequestSchema } from '@/api/genproto/shared/goals/v1/goals_pb'
import { createFilter } from '@/components/event-filters/filter-model'
import { createEntry } from '@/hooks/use-event-filters'
import { validator } from '@/network/validator'
import { buttonEvent, pageEvent, plainEvent } from '@/test/goal-events'
import { asStored, choiceOf, cleanName, eventOf, type GoalChoice, goalName, isComplete, sameEvent } from './goal-event'

const sent = (choice: GoalChoice) => plainEvent(create(EventFilterSchema, eventOf(choice)))

describe('a page', () => {
  it.each(['/pricing', '/pricing/'])('at "%s" is one page, with a slash at its end or without', path => {
    expect(sent({ type: 'page', path })).toEqual(plainEvent(pageEvent('/pricing', '/pricing/')))
  })

  // Pug stores a path decoded, so it can hold a question mark of its own.
  it.each([
    ['/', ['/']],
    ['/pricing', ['/pricing', '/pricing/']],
    ['/what?', ['/what?', '/what?/']],
    ['//old', ['//old', '//old/']],
  ])('at "%s" is sent and read back as that path', (path, forms) => {
    expect(sent({ type: 'page', path })).toEqual(plainEvent(pageEvent(...forms)))
    expect(choiceOf(pageEvent(...forms))).toEqual({ type: 'page', path })
  })
})

describe('a button', () => {
  it('is a click on its text, as it was sent', () => {
    expect(sent({ type: 'button', text: ' Start  free' })).toEqual(plainEvent(buttonEvent(' Start  free')))
    expect(choiceOf(buttonEvent(' Start  free'))).toEqual({ type: 'button', text: ' Start  free' })
  })
})

// An assistant can leave the source out, and the server counts the same without it.
describe('a goal without a source', () => {
  const without = (kind: string, filter: MessageInitShape<typeof PropertyFilterSchema>) =>
    create(EventFilterSchema, { kind, filters: [filter] })

  it.each<[EventFilter, GoalChoice]>([
    [
      without('page_view', { property: '$pathname', operator: FilterOperator.IN, values: ['/pricing', '/pricing/'] }),
      { type: 'page', path: '/pricing' },
    ],
    [
      without('click', { property: 'text', operator: FilterOperator.EQUALS, value: 'Start free' }),
      { type: 'button', text: 'Start free' },
    ],
  ])('still reads as a page or a button', (event, choice) => {
    expect(choiceOf(event)).toEqual(choice)
  })
})

describe('any other event', () => {
  // Shown as a page, it would lose a filter with the next save.
  it('keeps every filter of a page view with one more', () => {
    const event = pageEvent('/pricing', '/pricing/')
    event.filters.push(
      create(PropertyFilterSchema, {
        property: '$country',
        source: PropertySource.AUTO,
        operator: FilterOperator.EQUALS,
        value: 'IN',
      }),
    )
    expect(choiceOf(event).type).toBe('event')
    expect(sent(choiceOf(event))).toEqual(plainEvent(event))
  })

  it.each([
    ['a page with one of its two forms', pageEvent('/pricing')],
    ['two pages', pageEvent('/pricing', '/plans')],
    ['a click with another filter', create(EventFilterSchema, { ...buttonEvent('x'), kind: 'rage_click' })],
    ['an event with no filter', create(EventFilterSchema, { kind: 'signup' })],
    ['every page view', create(EventFilterSchema, { kind: 'page_view' })],
  ])('is %s', (_, event) => {
    expect(choiceOf(event).type).toBe('event')
  })

  // An assistant can set one that a newer server has.
  it('keeps an operator this build has no name for', () => {
    const event = create(EventFilterSchema, {
      kind: 'signup',
      filters: [
        { property: 'plan', source: PropertySource.CUSTOM, operator: 98 as FilterOperator, value: 'pro' },
        { property: 'seats', source: PropertySource.CUSTOM, operator: 99 as FilterOperator, values: ['2', '5'] },
      ],
    })
    expect(sent(choiceOf(event))).toEqual(plainEvent(event))
  })

  it('is sent as picked', () => {
    const paid = createFilter('plan', PropertySource.CUSTOM, FilterOperator.NOT_EQUALS, 'free')
    const event = sent({ type: 'event', entry: createEntry('signup', { filters: [paid] }) })
    expect(event.kind).toBe('signup')
    expect(event.filters).toHaveLength(1)
    expect(event.filters[0]).toMatchObject({ property: 'plan', operator: FilterOperator.NOT_EQUALS, value: 'free' })
  })
})

describe('two events', () => {
  const event = (filter: MessageInitShape<typeof PropertyFilterSchema> = {}) =>
    create(EventFilterSchema, {
      kind: 'signup',
      filters: [{ property: 'plan', operator: FilterOperator.IN, values: ['pro'], ...filter }],
    })

  // The app writes an empty value beside a list, and always a source. What the server sends can lack both.
  it('are the same with a field left out of one', () => {
    expect(sameEvent(event(), event({ value: '', source: PropertySource.CUSTOM }))).toBe(true)
  })

  it.each([
    ['kind', create(EventFilterSchema, { ...event(), kind: 'login' })],
    ['property', event({ property: 'seats' })],
    ['operator', event({ operator: FilterOperator.NOT_IN })],
    ['values', event({ values: ['pro', 'team'] })],
    ['value', event({ value: 'pro' })],
    ["holder, a person's property", event({ source: PropertySource.PROFILE })],
    ['number of filters', create(EventFilterSchema, { kind: 'signup' })],
    ['presence', undefined],
  ])('differ by their %s', (_, other) => {
    expect(sameEvent(event(), other)).toBe(false)
  })
})

// Anything not written the way pug stores it would count nobody.
describe('what someone typed', () => {
  it.each([
    ['pricing', '/pricing'],
    [' /pricing/ ', '/pricing'],
    ['https://acme.example/pricing/?ref=x#plans', '/pricing'],
    ['https://acme.example', '/'],
    ['/', '/'],
    ['https://acme.example/caf%C3%A9/our%20menu', '/café/our menu'],
    ['/what%3F', '/what?'],
    ['/100%', '/100%'],
    ['  ', ''],
  ])('"%s" is the page "%s"', (typed, path) => {
    expect(asStored.page(typed)).toBe(path)
  })

  it.each([
    [' Start \n  free ', 'Start free'],
    ['  ', ''],
  ])('"%s" is the button "%s"', (typed, text) => {
    expect(asStored.button(typed)).toBe(text)
  })
})

// The app checks a save by the proto's rules before it is sent, so a rule its engine can't run would refuse them all.
it.each<[string, GoalChoice]>([
  ['Pricing', { type: 'page', path: '/pricing' }],
  ['Réserver', { type: 'button', text: 'Book a call' }],
  ['Signed up', { type: 'event', entry: createEntry('signup') }],
])('"%s" passes the check of a save', (displayName, choice) => {
  const { kind } = validator.validate(
    CreateRequestSchema,
    create(CreateRequestSchema, { displayName, event: eventOf(choice) }),
  )
  expect(kind).toBe('valid')
})

// Suggest names the same things the same way, so a goal reads alike however it was picked.
describe('the name a goal starts with', () => {
  it.each<[string, GoalChoice]>([
    ['/pricing', { type: 'page', path: '/pricing/' }],
    ['/', { type: 'page', path: '/' }],
    ['Book a call', { type: 'button', text: ' Book\n  a call ' }],
    ['Contact click', { type: 'event', entry: createEntry('contact_click') }],
    ['Lead form sent', { type: 'event', entry: createEntry('lead-form.sent') }],
    ['', { type: 'page', path: ' ' }],
    ['', { type: 'button', text: '' }],
    ['', { type: 'event', entry: createEntry('') }],
  ])('is "%s"', (name, choice) => {
    expect(goalName(choice)).toBe(name)
  })
})

describe('a name', () => {
  it('is one line, without the spaces around it', () => {
    expect(cleanName('  Book\ta\r\ncall \u0000')).toBe('Book a call')
  })

  // The server counts characters, and an emoji is one.
  it('has at most 40 characters', () => {
    expect(cleanName(`${'a'.repeat(39)} and more`)).toBe('a'.repeat(39))
    expect(cleanName('🚀'.repeat(41))).toBe('🚀'.repeat(40))
  })
})

describe('a pick', () => {
  it.each<[boolean, string, GoalChoice]>([
    [true, 'a page', { type: 'page', path: '/pricing' }],
    [true, 'the home page', { type: 'page', path: '/' }],
    [false, 'no page yet', { type: 'page', path: ' ' }],
    [true, 'a button', { type: 'button', text: 'Start free' }],
    [false, 'no button yet', { type: 'button', text: ' ' }],
    [true, 'an event', { type: 'event', entry: createEntry('signup') }],
    [false, 'no event yet', { type: 'event', entry: createEntry('') }],
    [
      false,
      'an event with a filter left empty',
      {
        type: 'event',
        entry: createEntry('signup', {
          filters: [createFilter('plan', PropertySource.CUSTOM, FilterOperator.IN, [])],
        }),
      },
    ],
  ])('is complete: %s, with %s', (complete, _, choice) => {
    expect(isComplete(choice)).toBe(complete)
  })
})
