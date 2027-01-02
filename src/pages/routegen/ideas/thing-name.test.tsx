import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { buttonEvent, pageEvent, screenEvent } from '@/test/goal-events'
import { CALL } from '@/test/goals'
import { idea } from '@/test/ideas'
import { translatePage } from '@/test/page-translator'
import { speak } from '@/test/speak'
import { EventName, RawEvent, ThingName } from './thing-name'

const named = (property: string, value: string) => ({
  property,
  source: PropertySource.CUSTOM,
  operator: FilterOperator.EQUALS,
  value,
})

// What it reads as, and the part of it that is the customer's own, which no page translator may touch.
const read = (name: ReactNode) => {
  const { container, unmount } = render(name)
  const own = [...container.querySelectorAll('[translate="no"]')].map(({ textContent }) => textContent)
  const said = [container.textContent, own.join('')]
  unmount()
  return said
}
type Event = MessageInitShape<typeof EventFilterSchema>
const nameOf = (event: Event) => read(<ThingName idea={idea({ event })} />)

describe('what people do, as a name', () => {
  it.each<[string, Event, string, string]>([
    ['a standard event in words', { kind: 'wishlist_added' }, 'Save something to the wishlist', ''],
    ["the project's own event by its name", { kind: 'theme_changed' }, 'Theme changed', 'Theme changed'],
    ['a page', pageEvent('/pricing', '/pricing/'), 'Open /pricing', '/pricing'],
    ['a button', buttonEvent('Book a call'), 'Press “Book a call”', 'Book a call'],
    ['a screen', screenEvent('Home'), 'Open the screen “Home”', 'Home'],
    [
      'an event with filters',
      { kind: 'signup', filters: [named('plan', 'pro'), named('team', 'Blue')] },
      'Create an account, plan pro, team Blue',
      'plan pro, team Blue',
    ],
    ['a search by its words', { kind: 'search', filters: [named('query', 'leash')] }, 'Search for “leash”', 'leash'],
    [
      'a search narrowed by more',
      { kind: 'search', filters: [named('query', 'leash'), named('plan', 'pro')] },
      'Search, query leash, plan pro',
      'query leash, plan pro',
    ],
    // Two of them can differ only at the end.
    [
      'one with a long name in full',
      { kind: 'enterprise_subscription_checkout_confirmation_opened' },
      'Enterprise subscription checkout confirmation opened',
      'Enterprise subscription checkout confirmation opened',
    ],
    // A part that every object has isn't a name of ours.
    ['an event called constructor', { kind: 'constructor' }, 'Constructor', 'Constructor'],
  ])('has %s', (_, event, says, own) => {
    expect(nameOf(event)).toEqual([says, own])
  })

  it('goes by what somebody called the idea, or else by its goal', () => {
    const named = idea({ event: CALL.event, displayName: 'Asked for a call' })
    expect(read(<ThingName idea={named} goal={CALL} />)).toEqual(['Asked for a call', 'Asked for a call'])
    expect(read(<ThingName idea={idea({ event: CALL.event })} goal={CALL} />)).toEqual(['Call us', 'Call us'])
  })

  // A browser's translation would keep the words of the event before.
  it('goes with its event on a page that a browser has translated', () => {
    const { container, rerender } = render(<EventName event={create(EventFilterSchema, { kind: 'wishlist_added' })} />)
    translatePage(container)
    rerender(<EventName event={create(EventFilterSchema, { kind: 'signup' })} />)
    expect(container.textContent).toBe('Create an account')
  })

  it('lists what an event is about as Chinese does', () => {
    speak('zh')
    const event = { kind: 'lesson_started', filters: [named('lesson', 'Intro'), named('plan', 'pro')] }
    expect(nameOf(event)[0]).toBe('Lesson started、lesson Intro、plan pro')
  })
})

// For whoever looks for it in Insights.
describe("the event's own name", () => {
  const raw = (init: Parameters<typeof idea>[0], goal?: typeof CALL) =>
    read(<RawEvent idea={idea(init)} goal={goal} />)[0]

  it('stands beside one in words', () => {
    expect(raw({ event: { kind: 'wishlist_added' } })).toBe('wishlist_added')
    expect(raw({ event: { kind: 'theme_changed', filters: [named('plan', 'pro')] } })).toBe('theme_changed, plan pro')
  })

  it('says for a page or a button what it is, where that has another name', () => {
    expect(raw({ event: pageEvent('/pricing', '/pricing/') })).toBe('')
    expect(raw({ event: pageEvent('/pricing', '/pricing/'), displayName: 'Read the prices' })).toBe('Open /pricing')
    expect(raw({ event: CALL.event }, CALL)).toBe('Press “Book a call”')
  })
})
