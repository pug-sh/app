import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { EventNameMetaSchema } from '@/api/genproto/common/v1/filter_schema_pb'
import { typeText } from '@/test/type-text'
import { EventChip, EventPopoverList } from './pickers'

vi.mock('@/analytics/pug', () => ({ trackFeature: vi.fn() }))

const names = (...list: string[]) =>
  list.map((name, i) => create(EventNameMetaSchema, { name, count: BigInt(900 - i) }))
const SHOP = names('product_viewed', 'purchase', 'add_to_cart')
const field = () => screen.getByRole('combobox')

// Each row's name, and beside it what stands where a count would.
const rows = () =>
  screen.queryAllByRole('option').map(row =>
    [row.querySelector('[translate="no"]') ?? row, row.querySelector('[data-slot="command-shortcut"]')]
      .map(part => part?.textContent)
      .filter(Boolean)
      .join(' | '),
  )
const headings = () => [...document.querySelectorAll('[cmdk-group-heading]')].map(({ textContent }) => textContent)

const open = (props: Partial<ComponentProps<typeof EventPopoverList>> = {}) => {
  const onSelect = vi.fn()
  render(<EventPopoverList events={SHOP} loaded schemaError={null} onSelect={onSelect} offersUnseen {...props} />)
  return onSelect
}

const type = (text: string) => typeText(field(), text)
const pressEnter = () => fireEvent.keyDown(field(), { key: 'Enter' })

beforeEach(() => vi.mocked(trackFeature).mockClear())

describe('the events to pick from', () => {
  it('are those that come in, until somebody types', () => {
    open()
    expect(rows()).toEqual(['product_viewed | 900', 'purchase | 899', 'add_to_cart | 898'])
    expect(headings()).toEqual([])
  })

  it('have the standard events that fit below, each with what it means', () => {
    open()
    type('wishlist')
    expect(rows()).toEqual(['wishlist_added | none yet', 'wishlist_removed | none yet', 'wishlist | none yet'])
    expect(headings()).toEqual(['Standard events'])
    expect(screen.getByRole('option', { name: /wishlist_added/ }).textContent).toContain(
      'A product was saved to a wishlist.',
    )
  })

  it('keep the project’s own on top', () => {
    open({ events: names('purchase', 'wishlist_shared') })
    type('wishlist')
    expect(rows()[0]).toBe('wishlist_shared | 899')
  })

  it('never offer more than four standard ones, the best fit first', () => {
    open({ events: [] })
    type('share')
    expect(rows()).toEqual(['share | none yet', 'chat_call_screen_shared | none yet'])
    type('chat')
    expect(rows()).toHaveLength(5)
    type('started')
    expect(rows()).toHaveLength(5)
  })

  it('leave a standard event that comes in to the project’s own', () => {
    open({ events: names('wishlist_added') })
    type('wishlist_added')
    expect(rows()).toEqual(['wishlist_added | 900'])
  })
})

describe('a name of their own', () => {
  it('is the last row, with a space read as _', () => {
    const onSelect = open()
    type('loyalty card opened')
    expect(rows()).toEqual(['loyalty_card_opened | none yet'])
    expect(screen.getByText('Use this name before it comes in')).toBeTruthy()
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('loyalty_card_opened')
  })

  it('is customer data, to a translator of the page', () => {
    open()
    type('loyalty_card_opened')
    expect(screen.getByText('loyalty_card_opened').getAttribute('translate')).toBe('no')
  })

  it.each([
    ['café_opened', "An event's name can have the letters A to Z, digits, _ . and -"],
    ['a'.repeat(256), 'An event name can be at most 255 characters'],
  ])('can’t be one that the server refuses, and it says why', (name, reason) => {
    const onSelect = open()
    type(name)
    expect(rows()).toEqual([])
    expect(screen.getByText(reason)).toBeTruthy()
    pressEnter()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('is nothing while only spaces are typed', () => {
    open()
    type('  ')
    expect(rows()).toHaveLength(3)
  })
})

describe('a slip', () => {
  it.each([
    ['product_veiwed', 'product_viewed'],
    ['product-viewed', 'product_viewed'],
    ['viewed_product', 'product_viewed'],
    ['Purchase', 'purchase'],
    ['add to cart', 'add_to_cart'],
  ])('%s and Enter take %s', (typed, name) => {
    const onSelect = open()
    type(typed)
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(name)
  })

  it('is asked about on top, and can be meant', () => {
    const onSelect = open()
    type('product_veiwed')
    expect(rows()).toEqual(['product_viewed | 900', 'product_veiwed | none yet'])
    expect(headings()).toEqual(['Did you mean'])
    fireEvent.click(screen.getByText('product_veiwed'))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('product_veiwed')
  })

  // The server tells them apart.
  it('in a capital letter leaves both to pick from', () => {
    open()
    type('Purchase')
    expect(rows()).toEqual(['purchase | 899', 'Purchase | none yet'])
  })

  it('is asked about for a name that the server refuses too', () => {
    const onSelect = open()
    type('purchasé')
    expect(rows()).toEqual(['purchase | 899'])
    expect(screen.getByText(/^An event's name can have/)).toBeTruthy()
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('purchase')
  })
})

describe('any event', () => {
  it('is found like the others, so Enter doesn’t take it for a name', () => {
    const onSelect = open({ anyLabel: 'Any event' })
    expect(rows()[0]).toBe('Any event')
    type('purch')
    expect(rows()).toEqual(['purchase | 899', 'purch | none yet'])
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('purchase')
  })

  it('is found by its own name', () => {
    const onSelect = open({ anyLabel: 'Any event' })
    type('any')
    expect(rows()[0]).toBe('Any event')
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('')
  })
})

describe('a project with as many names as the server lists', () => {
  // One that is missing from them may well come in.
  it('takes a name without saying that it hasn’t come in', () => {
    const onSelect = open({ events: names(...Array.from({ length: 1000 }, (_, i) => `event_${i}`)) })
    type('wishlist_added')
    expect(rows()).toEqual(['wishlist_added'])
    type('loyalty_card_opened')
    expect(rows()).toEqual(['loyalty_card_opened'])
    expect(screen.getByText('Use this name')).toBeTruthy()
    pressEnter()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('loyalty_card_opened')
  })
})

describe('no name is offered', () => {
  it.each([
    ['where only what came in counts', { offersUnseen: false }, 'No events found'],
    ['while the names load', { events: [], loaded: false }, 'Loading event names...'],
    ['when they couldn’t be read', { events: [], loaded: false, schemaError: 'down' }, 'Failed to load events'],
  ])('%s', (_, props, says) => {
    open(props)
    type('wishlist_added')
    expect(rows()).toEqual([])
    expect(screen.getByText(says)).toBeTruthy()
  })
})

describe('what we count', () => {
  it.each([
    ['wishlist', 'wishlist_added', 'standard'],
    ['loyalty_card_opened', 'loyalty_card_opened', 'own'],
  ])('is the kind of name picked, never the name', (typed, name, category) => {
    open()
    type(typed)
    fireEvent.click(screen.getByText(name))
    expect(trackFeature).toHaveBeenCalledExactlyOnceWith(
      { featureId: 'events.pick_unseen', featureName: 'Pick an event before it comes in' },
      { category },
    )
  })

  it('is no event that comes in', () => {
    open()
    fireEvent.click(screen.getByText('purchase'))
    expect(trackFeature).not.toHaveBeenCalled()
  })
})

describe('a picked event', () => {
  const chip = (props: Partial<ComponentProps<typeof EventChip>> = {}) =>
    render(
      <EventChip
        value="wishlist_added"
        onChange={() => {}}
        events={SHOP}
        eventsLoaded
        schemaError={null}
        unseen={['wishlist_added']}
        {...props}
      />,
    ).container

  it('says that none has come in', () => {
    expect(chip().textContent).toBe('eventwishlist_addednone yet')
  })

  it('says nothing of one that comes in', () => {
    expect(chip({ value: 'purchase' }).textContent).toBe('eventpurchase')
  })

  it.each([
    ['with a page that says which are missing, though none is', { unseen: [] }, true],
    ['with a page about what has happened', { unseen: undefined }, false],
  ])('makes way for one that has not come in only %s', (_, props, isOffered) => {
    chip(props)
    fireEvent.click(screen.getByText('wishlist_added'))
    type('loyalty_card_opened')
    expect(!!screen.queryByText('Use this name before it comes in')).toBe(isOffered)
  })

  it('keeps what is typed into its list out of our own events', () => {
    chip()
    fireEvent.click(screen.getByText('wishlist_added'))
    type('loyalty_card_opened')
    expect(field().closest('[data-pug-no-capture]')).toBeTruthy()
    expect(screen.getByText('loyalty_card_opened').closest('[data-pug-no-capture]')).toBeTruthy()
  })
})
