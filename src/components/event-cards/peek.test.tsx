import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { CardHero } from './heroes'
import { EventPeek, RowCard, RowPeek } from './peek'
import type { Card } from './sections'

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

  // Live's journey lines have no row to open, and a button there would do nothing.
  it('counts what it leaves out as text when there is no row to open', () => {
    render(<RowCard card={CARD} />)

    expect(screen.getByText('+3 more')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '+3 more' })).toBeNull()
  })

  it("leads with the page's title above its address", () => {
    renderInRow(heroCard({ type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing' }))

    const title = screen.getByText('Pricing')
    const host = screen.getByText('pug.sh')
    expect(title.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('/pricing')).toBeTruthy()
  })

  it("shows the address's scheme before its host, as quiet as its path", () => {
    renderInRow(heroCard({ type: 'page', scheme: 'https://', host: 'pug.sh', path: '/pricing' }))

    const scheme = screen.getByText('https://')
    expect(scheme.compareDocumentPosition(screen.getByText('pug.sh')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(scheme.classList.contains('text-muted-foreground')).toBe(true)
  })

  // One of each, with the words that say each one was drawn whole.
  const EVERY_HERO: [CardHero, string][] = [
    [{ type: 'screen', name: 'Home', detail: 'HomeViewController', device: 'phone' }, 'HomeViewController'],
    [
      { type: 'app-state', state: 'open', name: 'Pug TV', version: '2.4.0', build: '112', device: 'tv' },
      'Opened Pug TV',
    ],
    [{ type: 'app-state', state: 'close', name: 'Pug TV', device: 'tv' }, 'Closed Pug TV'],
    [{ type: 'app-state', state: 'background', name: 'Pug', device: 'phone' }, 'Pug went to the background'],
    [{ type: 'app-state', state: 'foreground', name: 'Pug Desktop', device: 'desktop' }, 'Pug Desktop came back'],
    [
      { type: 'app', name: 'Pug TV', id: 'sh.pug.tv', version: '2.4.0', build: '112', maker: 'NVIDIA', device: 'tv' },
      '2.4.0 · build 112 · NVIDIA TV',
    ],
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
    [
      { type: 'message', action: 'failed', shape: 'text', place: 'group', thread: 'reply', reason: 'Rate limited' },
      "Couldn't send a text",
    ],
    [{ type: 'message', action: 'sent', place: 'group', thread: 'reply' }, 'In a group, replying in a thread'],
    [{ type: 'reaction', removed: false, reaction: ':tada:' }, ':tada:'],
    [{ type: 'typing', stopped: true, place: 'dm' }, 'Stopped typing'],
    [{ type: 'conversation', action: 'created', place: 'group', people: 5 }, '5 people'],
    [{ type: 'conversation', action: 'archived', place: 'channel' }, 'Archived a channel'],
    [{ type: 'member', change: 'muted', until: '8 hours' }, 'Muted for 8 hours'],
    [{ type: 'member', change: 'role', scope: 'workspace', previous: 'Viewer', role: 'Editor' }, 'In the workspace'],
    [{ type: 'call', action: 'left', medium: 'video', duration: '12:34' }, 'Left after 12:34'],
    [
      { type: 'file', direction: 'up', name: 'Q3 pupdate.pdf', format: 'PDF', size: '2.4 MB', attachment: false },
      'Uploaded · 2.4 MB',
    ],
    // A format too long for the file's label says itself in the line instead.
    [
      { type: 'file', direction: 'down', format: 'Quarterly report', attachment: false },
      'Downloaded · Quarterly report',
    ],
    [{ type: 'export', done: true, name: 'CSV export', size: '1.3 MB' }, 'Finished · 1.3 MB'],
    [{ type: 'workspace', action: 'setting', setting: 'Billing email' }, 'Billing email'],
    [{ type: 'invite', accepted: true, email: 'ada@example.com', role: 'Admin' }, 'Joined as Admin'],
    [{ type: 'integration', connected: false, name: 'GitHub', reason: 'Token expired' }, 'Disconnected: Token expired'],
    [{ type: 'api-key', revoked: false, name: 'CI deploys', scope: 'Write' }, 'Write'],
    [{ type: 'mfa', enabled: false, method: 'Security key' }, 'Two-step sign-in turned off'],
    [{ type: 'payment-method', removed: true, method: 'PayPal' }, 'PayPal'],
    [
      { type: 'ticket', resolved: false, category: 'Billing', priority: 'Urgent', level: 4, tone: 'negative' },
      'Urgent priority',
    ],
    [{ type: 'ticket', resolved: true, resolution: 'Refunded the order' }, 'Refunded the order'],
    [{ type: 'support-chat', topic: 'Late delivery' }, 'Started a chat with support'],
    [{ type: 'survey', done: true, name: 'onboarding-q1', questions: 5 }, 'Answered 5 questions'],
    [{ type: 'feature', name: 'Share chart', id: 'share_chart' }, 'share_chart'],
    [{ type: 'account', action: 'signin', method: 'magic link' }, 'With magic link'],
    [{ type: 'account', action: 'reset-requested' }, 'Requested'],
    [{ type: 'share', content: 'an article', method: 'WhatsApp' }, 'Via WhatsApp'],
    [{ type: 'blocked', user: 'u-1' }, 'Blocked a user'],
    [{ type: 'recording' }, 'Recording'],
    [{ type: 'mcp-tool', name: 'search_orders', outcome: 'done', took: '840ms' }, 'Answered in 840ms'],
    [{ type: 'mcp-tools', count: 12, client: 'Acme Assistant 2.1' }, 'Acme Assistant 2.1'],
    [{ type: 'mcp-resource', name: 'Refund policy', failed: false, took: '120ms' }, 'Read in 120ms'],
    [{ type: 'mcp-prompt', name: 'weekly_report' }, 'Picked as a prompt'],
    [{ type: 'mcp-question', tool: 'cancel_order' }, 'Asked the person first'],
  ]

  it.each(EVERY_HERO)('draws a $type hero', (hero, words) => {
    renderInRow(heroCard(hero))

    // A value the event sent has an element of its own inside our sentence, so whole elements are read.
    const read = [...document.querySelectorAll('span')].map(span => span.textContent)
    expect(read).toContain(words)
  })

  it('leaves a click with no known screen undrawn, with what it landed on', () => {
    renderInRow(heroCard({ type: 'click', variant: 'dead', text: 'Apply' }))

    expect(screen.getByText('Apply')).toBeTruthy()
    expect(screen.getByText('Nothing happened')).toBeTruthy()
    expect(document.querySelector('svg')).toBeNull()
  })

  // Only a failed send went wrong. A deletion's reason says why it was deleted, not that something failed.
  it("draws a failed send's reason as an error and a deletion's as a note", () => {
    renderInRow(heroCard({ type: 'message', action: 'failed', reason: 'Rate limited' }))
    renderInRow(heroCard({ type: 'message', action: 'deleted', reason: 'Sent by mistake' }))

    expect(screen.getByText('Rate limited').classList.contains('text-negative')).toBe(true)
    expect(screen.getByText('Sent by mistake').classList.contains('text-negative')).toBe(false)
  })

  // A survey is known only by its id, and ids are set in mono.
  it("sets a survey's id in mono", () => {
    renderInRow(heroCard({ type: 'survey', done: false, name: 'onboarding-q1' }))

    expect(screen.getByText('onboarding-q1').classList.contains('font-mono')).toBe(true)
  })
})

const PRICING: CardHero = { type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing' }
const ORIGIN: Card = { hero: PRICING, sections: [{ rows: [['Language', 'English (United States)']] }], hidden: 0 }
const EMPTY: Card = { sections: [], hidden: 0 }

// Inside the clickable row, under <main>'s no-capture marker, in the app's tooltip provider (which opens every
// other tooltip at once).
const renderPeek = (properties: Card, origin: Card = ORIGIN) => {
  const toggleRow = vi.fn()
  render(
    // biome-ignore lint/a11y/noStaticElementInteractions: stands in for the event row's clickable <tr>
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above
    <main data-pug-no-capture onClick={toggleRow}>
      <RowPeek origin={origin} properties={properties} accent="var(--link)" onExpand={vi.fn()} />
    </main>,
    { wrapper: TooltipProvider },
  )
  return { toggleRow }
}

const icon = () => screen.getByRole('button', { name: 'Event details' })
// Base UI's open delay is a rest delay: it counts from the pointer's last move over the trigger, so entering isn't enough.
const restOn = (element: HTMLElement) => {
  fireEvent.mouseEnter(element)
  fireEvent.mouseMove(element)
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('RowPeek', () => {
  it('opens both cards from its icon, once the cursor has rested on it', async () => {
    renderPeek(CARD)

    restOn(icon())
    await sleep(300)
    expect(screen.queryByText('USD')).toBeNull()

    expect(await screen.findByText('USD', undefined, { timeout: 2000 })).toBeTruthy()
    expect(screen.getByText('Pricing')).toBeTruthy()
  })

  it("shows a page view's page once", async () => {
    renderPeek(heroCard(PRICING))

    restOn(icon())

    expect(await screen.findByText('English (United States)', undefined, { timeout: 2000 })).toBeTruthy()
    expect(screen.getAllByText('Pricing')).toHaveLength(1)
  })

  it('leaves the row alone when its icon is clicked', () => {
    const { toggleRow } = renderPeek(CARD)

    fireEvent.click(icon())

    expect(toggleRow).not.toHaveBeenCalled()
  })

  // The cards are portaled out of <main> and its no-capture marker, and they show customer data.
  it('keeps its cards out of click capture', async () => {
    renderPeek(CARD)

    restOn(icon())

    const value = await screen.findByText('USD', undefined, { timeout: 2000 })
    expect(value.closest('main')).toBeNull()
    expect(value.closest('[data-pug-no-capture]')).not.toBeNull()
  })

  it('draws no icon when neither card has anything to show', () => {
    renderPeek(EMPTY, EMPTY)

    expect(screen.queryByRole('button', { name: 'Event details' })).toBeNull()
  })
})

// A page view with what the web SDK sends about the page, so both of its cards have something to show.
const PAGE_VIEW = create(ActivityEventSchema, {
  kind: 'page_view',
  distinctId: 'user_42',
  autoProperties: {
    $url: 'https://pug.sh/pricing',
    $pathname: '/pricing',
    $hostname: 'pug.sh',
    $pageTitle: 'Pricing',
    $locale: 'en-US',
  },
})

describe('EventPeek', () => {
  it('builds both cards from the event alone', async () => {
    render(<EventPeek event={PAGE_VIEW} onExpand={vi.fn()} />, { wrapper: TooltipProvider })

    restOn(icon())

    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()
    expect(screen.getByText('English (United States)')).toBeTruthy()
  })

  it("opens a well-known event's drawing when the event sent nothing else", async () => {
    const signin = create(ActivityEventSchema, {
      kind: 'signin',
      distinctId: 'user_42',
      autoProperties: PAGE_VIEW.autoProperties,
    })
    render(<EventPeek event={signin} onExpand={vi.fn()} />, { wrapper: TooltipProvider })

    restOn(icon())

    expect(await screen.findByText('Signed in', undefined, { timeout: 2000 })).toBeTruthy()
  })
})
