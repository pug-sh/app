import { create } from '@bufbuild/protobuf'
import { describe, expect, it, vi } from 'vitest'
import { EventNameMetaSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { SIGNED_UP_KIND } from '@/test/saved-events'
import { asName, eventMeantBy, eventsAlike, isUnseen, nameRefusal } from './event-names'

const names = (...list: string[]) => list.map(name => create(EventNameMetaSchema, { name, count: 5n }))
const LETTERS = "An event's name can have the letters A to Z, digits, _ . and -"

describe('a typed text as a name', () => {
  it.each([
    ['wishlist added', 'wishlist_added'],
    ['  wishlist   added ', 'wishlist_added'],
    ['Wishlist.Added-2', 'Wishlist.Added-2'],
    ['   ', ''],
  ])('reads %j as %j', (typed, name) => {
    expect(asName(typed)).toBe(name)
  })
})

// The server's own rule, which the picker reads from the proto.
describe('a name the server refuses', () => {
  it.each(['café_opened', 'корзина', 'a/b', 'a:b', '收藏'])('says which letters it can have for %s', name => {
    expect(nameRefusal(name)).toBe(LETTERS)
  })

  // Its pattern takes it, for a chart that has one.
  it('is the id of a saved event as well, which nobody types', () => {
    expect(nameRefusal(SIGNED_UP_KIND)).toBe(LETTERS)
  })

  it('says how long it can be', () => {
    expect(nameRefusal('a'.repeat(255))).toBeUndefined()
    expect(nameRefusal('a'.repeat(256))).toBe('An event name can be at most 255 characters')
  })

  it.each(['wishlist_added', 'Wishlist.Added-2', '7'])('takes %s', name => {
    expect(nameRefusal(name)).toBeUndefined()
  })

  // The rule is the proto's and the sentence is ours, so this is what fails when the server takes another sign.
  it('says neither more nor less than the rule', () => {
    const ascii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i))
    expect(ascii.filter(sign => !nameRefusal(sign)).join('')).toBe(
      '-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz',
    )
  })
})

describe('two names alike', () => {
  const isAlike = (a: string, b: string) => eventsAlike(a, names(b)).length > 0

  it.each([
    ['product_veiwed', 'product_viewed'],
    ['product_viewd', 'product_viewed'],
    ['product-viewed', 'product_viewed'],
    ['ProductViewed', 'product_viewed'],
    ['viewed_product', 'product_viewed'],
    ['sign_up', 'signup'],
    ['Purchase', 'purchase'],
    ['wishlist_add', 'wishlist_added'],
    ['sigup', 'signup'],
    ['login', 'signin'],
    ['step-1', 'step_1'],
  ])('takes %s for %s', (typed, name) => {
    expect(isAlike(typed, name)).toBe(true)
    expect(isAlike(name, typed)).toBe(true)
  })

  it.each([
    ['click', 'scroll'],
    ['wishlist_added', 'wishlist_removed'],
    ['video_started', 'audio_started'],
    ['purchase', 'purchase'],
    // Three letters leave no room for a slip.
    ['add', 'and'],
    ['tap', 'top'],
    ['step_1', 'step_2'],
    ['onboarding_step_3', 'onboarding_step'],
    ['constructor', 'purchase'],
    // Nothing but signs is no name to compare.
    ['_', '-'],
    ['', 'a'],
  ])('keeps %s apart from %s', (typed, name) => {
    expect(isAlike(typed, name)).toBe(false)
  })
})

describe('the events that somebody may have meant', () => {
  const meant = (kind: string, ...list: string[]) => eventsAlike(kind, names(...list)).map(({ name }) => name)

  it('are the closest first', () => {
    expect(meant('product_viewd', 'purchase', 'product_views', 'product_viewed')).toEqual([
      'product_views',
      'product_viewed',
    ])
    expect(meant('product_veiwed', 'product_view', 'product-viewed', 'product_viewed')).toEqual([
      'product-viewed',
      'product_viewed',
    ])
    expect(meant('viewed_product', 'product_viewer', 'product_viewed')).toEqual(['product_viewed'])
  })

  it('are the busiest first of those that are as close', () => {
    expect(meant('checkout_step', 'checkout_stepp', 'checkout_steps')).toEqual(['checkout_stepp', 'checkout_steps'])
  })

  it('are none where nothing is like it', () => {
    expect(meant('loyalty_card_opened', 'purchase', 'product_viewed')).toEqual([])
  })

  // The picker compares what somebody types with a thousand names, on every key.
  it('are given up on as soon as they are too far off, however long they are', () => {
    const compared = vi.spyOn(Math, 'min')
    expect(meant('a'.repeat(255), 'b'.repeat(255))).toEqual([])
    expect(compared.mock.calls.length).toBeLessThan(2000)
  })
})

describe('an event that was meant by one that has not come in', () => {
  it('is the one alike, where that is the only one missing', () => {
    expect(eventMeantBy(['purchse'], names('purchase'))).toBe('purchase')
    expect(eventMeantBy(['purchse', 'refund'], names('purchase'))).toBeUndefined()
  })

  // It has an id there, which nobody mistypes.
  it('is none for a saved event', () => {
    expect(eventMeantBy(['@purchse'], names('purchase'))).toBeUndefined()
  })
})

describe('an event that has not come in', () => {
  const many = (count: number) => names(...Array.from({ length: count }, (_, i) => `event_${i}`))

  it('is one that the project’s names lack', () => {
    expect(isUnseen(names('purchase'), 'wishlist_added')).toBe(true)
    expect(isUnseen(names('purchase'), 'purchase')).toBe(false)
  })

  it('is told by a capital letter, as the server tells them apart', () => {
    expect(isUnseen(names('purchase'), 'Purchase')).toBe(true)
  })

  it('is any event of a project that has none', () => {
    expect(isUnseen([], 'purchase')).toBe(true)
  })

  it('is never any event, or a row without one', () => {
    expect(isUnseen(names('purchase'), '')).toBe(false)
  })

  it('can’t be told without the names', () => {
    expect(isUnseen(null, 'wishlist_added')).toBe(false)
    expect(isUnseen(undefined, 'wishlist_added')).toBe(false)
  })

  // The server lists the 1,000 busiest, so a longer list may lack one that does come in.
  it('can’t be told once the list is as long as the server makes it', () => {
    expect(isUnseen(many(999), 'wishlist_added')).toBe(true)
    expect(isUnseen(many(1000), 'wishlist_added')).toBe(false)
  })
})
