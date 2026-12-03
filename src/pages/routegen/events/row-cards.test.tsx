import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CardHero } from './row-card-heroes'
import type { Card } from './row-card-sections'
import { RowCard } from './row-cards'

const CARD: Card = {
  sections: [
    {
      rows: [
        ['amount', '49'],
        ['currency', 'USD'],
      ],
    },
  ],
  hidden: 3,
}

// The row opens and closes on click, and a card's clicks reach it: React bubbles through the portal.
const renderInRow = (card = CARD) => {
  const toggleRow = vi.fn()
  const expand = vi.fn()
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the event row's clickable <tr>
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <div onClick={toggleRow}>
      <RowCard card={card} onExpand={expand} />
    </div>,
  )
  return { toggleRow, expand }
}

const heroCard = (hero: CardHero): Card => ({ hero, sections: [], hidden: 0 })

describe('RowCard', () => {
  it('opens the row from "+N more" without the click also toggling it', () => {
    const { toggleRow, expand } = renderInRow()

    fireEvent.click(screen.getByRole('button', { name: '+3 more' }))

    expect(expand).toHaveBeenCalledTimes(1)
    expect(toggleRow).not.toHaveBeenCalled()
  })

  it('leaves the row alone when the card itself is clicked', () => {
    const { toggleRow } = renderInRow()

    fireEvent.click(screen.getByText('USD'))

    expect(toggleRow).not.toHaveBeenCalled()
  })

  it("leads with the page's title above its address", () => {
    renderInRow(heroCard({ type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing' }))

    const title = screen.getByText('Pricing')
    const host = screen.getByText('pug.sh')
    expect(title.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('/pricing')).toBeTruthy()
  })

  // One of each, with the words that say each one was drawn whole.
  const EVERY_HERO: [CardHero, string][] = [
    [{ type: 'screen', name: 'Home', detail: 'HomeViewController' }, 'HomeViewController'],
    [{ type: 'product', name: 'Fetch Stick', price: '$8.00', saved: 'added' }, 'Saved to the wishlist'],
    [{ type: 'cart-line', change: 'add', quantity: 5, total: '$130.00', each: '$26.00' }, '5 × $26.00'],
    [{ type: 'cart', stage: 'checkout', items: 1, total: '$26.00' }, '1 item at checkout'],
    [{ type: 'step', step: 'Payment', index: 1 }, 'Step 2 done'],
    [{ type: 'receipt', item: 'Harness', quantity: 2, total: '$69.00', order: 'ord-1' }, '$69.00'],
    [{ type: 'refund', total: '$57.99', reason: 'Changed mind' }, '−$57.99'],
    [{ type: 'coupon', off: '$15.00', code: 'GOODBOY15', removed: false }, '$15.00 off'],
    [{ type: 'list', name: 'Treats', items: 7 }, '7 products'],
    [{ type: 'search', query: 'harness' }, 'harness'],
    [{ type: 'result', query: 'bed', index: 2, item: 'prod-0029' }, 'prod-0029'],
    [{ type: 'recommendation', clicked: true, index: 5, source: 'Homepage' }, '6th recommendation · Homepage'],
    [{ type: 'filter', key: 'price', value: 'under-25' }, 'under-25'],
    [{ type: 'sort', key: 'price', direction: 'desc' }, 'Descending'],
    [{ type: 'article', title: 'Harness sizes', detail: 'sizing' }, 'Harness sizes'],
    [{ type: 'media', medium: 'video', action: 'pause', at: '0:12', id: 'vid-1' }, 'Paused at 0:12'],
    [{ type: 'media', medium: 'audio', action: 'seek', from: '1:05', at: '0:12', forward: false }, 'Went back to 0:12'],
    [{ type: 'depth', percent: 63, pixels: '3,150 px' }, '63%'],
    [{ type: 'click', variant: 'rage', spot: { left: 0.5, top: 1, aspect: 1.6 }, count: 5 }, '5 clicks in a row'],
    [{ type: 'form', stage: 'submit', name: 'pupdates', action: '/api/pupdates' }, '/api/pupdates'],
    [{ type: 'error', tone: 'caution', label: 'Warning', handled: true, code: 'search_timeout' }, 'Caught'],
    [{ type: 'notification', state: 'clicked', channel: 'Push notification' }, 'Opened'],
    [{ type: 'nps', score: 6, comment: 'Squirrels' }, 'Detractor'],
    [{ type: 'feedback', comment: 'Bed fits.', detail: 'product' }, 'Bed fits.'],
    [{ type: 'release', version: '2.2.1', previous: '2.1.0' }, 'Updated'],
    [
      { type: 'billing', state: 'Payment failed', tone: 'negative', money: '$49.00', reason: 'Card declined' },
      'Payment failed: Card declined',
    ],
  ]

  it.each(EVERY_HERO)('draws a $type hero', (hero, words) => {
    renderInRow(heroCard(hero))

    expect(screen.getByText(words)).toBeTruthy()
  })

  it('leaves a click with no known screen undrawn, with what it landed on', () => {
    renderInRow(heroCard({ type: 'click', variant: 'dead', text: 'Apply' }))

    expect(screen.getByText('Apply')).toBeTruthy()
    expect(screen.getByText('Nothing happened')).toBeTruthy()
    expect(document.querySelector('svg')).toBeNull()
  })
})
