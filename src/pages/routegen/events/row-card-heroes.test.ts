import type { JsonObject } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { pageHero, propertyHero } from './row-card-heroes'

const LAPTOP = { $screenWidth: '1440', $screenHeight: '900' }

// The hero, and the properties it drew in any order: the card's rows only ask whether a key was drawn.
const draw = (kind: string, custom: JsonObject, auto: JsonObject = {}) => {
  const fit = propertyHero(kind, custom, auto)
  return fit && { hero: fit.hero, keys: [...fit.keys].sort() }
}

describe('propertyHero: pages and screens', () => {
  it('leads a page view with its page, split into the host and the rest of the address', () => {
    const auto = { $url: 'https://pug.sh/pricing?plan=team', $pageTitle: 'Pricing' }

    expect(draw('page_view', { section: 'plans' }, auto)).toEqual({
      hero: { type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing?plan=team' },
      keys: [],
    })
  })

  it('names the screen an app showed, and the class that drew it', () => {
    expect(draw('screen_view', { screen_name: 'Home', screen_class: 'HomeViewController' })).toEqual({
      hero: { type: 'screen', name: 'Home', detail: 'HomeViewController' },
      keys: ['screen_class', 'screen_name'],
    })
  })
})

describe('propertyHero: shopping', () => {
  it('tags a product with its price, under its name', () => {
    const custom = {
      product_name: 'Floating Fetch Stick',
      brand: 'Fetch & Co',
      category: 'toys',
      price: 8,
      currency: 'USD',
      product_id: 'prod-0024',
      sku: 'PUG-TOY-024',
    }

    expect(draw('product_viewed', custom)).toEqual({
      hero: { type: 'product', name: 'Floating Fetch Stick', price: '$8.00', detail: 'Fetch & Co · toys' },
      keys: ['brand', 'category', 'currency', 'price', 'product_name'],
    })
  })

  it('names a saved product by its ID when the event has no name for it', () => {
    const custom = { product_id: 'prod-0011', price: 28, currency: 'USD', wishlist_id: 'wl-1' }

    expect(draw('wishlist_added', custom)).toEqual({
      hero: { type: 'product', id: 'prod-0011', price: '$28.00', saved: 'added' },
      keys: ['currency', 'price', 'product_id'],
    })
  })

  it('multiplies a price by the quantity added, and shows both', () => {
    const custom = { price: 26, currency: 'USD', quantity: 5, brand: 'Fetch & Co', category: 'toys', cart_id: 'c1' }

    expect(draw('add_to_cart', custom)).toEqual({
      hero: {
        type: 'cart-line',
        change: 'add',
        quantity: 5,
        total: '$130.00',
        each: '$26.00',
        detail: 'Fetch & Co · toys',
      },
      keys: ['brand', 'category', 'currency', 'price', 'quantity'],
    })
  })

  it('puts a quantity of one on the badge alone, with no multiplication beside it', () => {
    expect(draw('remove_from_cart', { price: 24, currency: 'USD', quantity: 1 })).toEqual({
      hero: { type: 'cart-line', change: 'remove', quantity: 1, total: '$24.00' },
      keys: ['currency', 'price', 'quantity'],
    })
    // A count that isn't one stays a row, and the badge assumes one.
    expect(draw('add_to_cart', { price: 24, currency: 'USD', quantity: 1.5 })).toEqual({
      hero: { type: 'cart-line', change: 'add', total: '$24.00' },
      keys: ['currency', 'price'],
    })
  })

  it('counts what a cart holds, and what it comes to', () => {
    expect(draw('cart_viewed', { amount: 74, currency: 'EUR', item_count: 5, cart_id: 'c1' })).toEqual({
      hero: { type: 'cart', stage: 'cart', items: 5, total: '€74.00' },
      keys: ['amount', 'currency', 'item_count'],
    })
    expect(draw('checkout_started', { amount: 26, currency: 'USD', item_count: 1 })?.hero).toEqual({
      type: 'cart',
      stage: 'checkout',
      items: 1,
      total: '$26.00',
    })
  })

  it('places a checkout step by its index, which counts from zero', () => {
    expect(draw('checkout_step_completed', { step: 'payment', step_index: 1, checkout_id: 'chk-1' })).toEqual({
      hero: { type: 'step', step: 'Payment', index: 1 },
      keys: ['step', 'step_index'],
    })
  })

  it('writes a purchase out as a receipt: what was bought, then the total and how it was paid', () => {
    const custom = {
      product_name: 'No-Pull Harness',
      quantity: 2,
      brand: 'Tailwind',
      category: 'gear',
      amount: 69,
      currency: 'USD',
      payment_method: 'apple_pay',
      order_id: 'ord-86ebc547',
      product_id: 'prod-0031',
    }

    expect(draw('purchase', custom)).toEqual({
      hero: {
        type: 'receipt',
        item: 'No-Pull Harness',
        quantity: 2,
        detail: 'Tailwind · gear',
        total: '$69.00',
        payment: 'Apple pay',
        order: 'ord-86ebc547',
      },
      keys: ['amount', 'brand', 'category', 'currency', 'order_id', 'payment_method', 'product_name', 'quantity'],
    })
  })

  it('prints a currency Intl cannot format beside the number', () => {
    expect(draw('purchase', { amount: 1250, currency: 'dollars' })?.hero).toMatchObject({ total: '1,250 dollars' })
  })

  it('draws nothing for an amount that is not a number, or on an event Pug has no schema for', () => {
    expect(draw('purchase', { amount: 'lots', currency: 'USD' })).toBeUndefined()
    expect(draw('deposit_made', { amount: 50, currency: 'USD' })).toBeUndefined()
  })

  it('gives a refund its reason in words', () => {
    const custom = { amount: 57.99, currency: 'USD', reason: 'changed_mind', order_id: 'ord-664cab32' }

    expect(draw('order_refunded', custom)).toEqual({
      hero: { type: 'refund', total: '$57.99', reason: 'Changed mind', order: 'ord-664cab32' },
      keys: ['amount', 'currency', 'order_id', 'reason'],
    })
  })

  it('makes a coupon a ticket: what it took off, and its code', () => {
    const custom = { discount_amount: 15, currency: 'USD', coupon_code: 'GOODBOY15', coupon_id: 'cpn-1', cart_id: 'c1' }

    expect(draw('coupon_applied', custom)).toEqual({
      hero: { type: 'coupon', off: '$15.00', code: 'GOODBOY15', removed: false },
      keys: ['coupon_code', 'currency', 'discount_amount'],
    })
    expect(draw('coupon_removed', { coupon_code: 'GOODBOY15', reason: 'expired' })?.hero).toEqual({
      type: 'coupon',
      code: 'GOODBOY15',
      removed: true,
      reason: 'Expired',
    })
  })

  it('names a product list, and leaves out a category that only repeats its name', () => {
    expect(
      draw('product_list_viewed', { list_name: 'Treats', category: 'treats', item_count: 7, list_id: 'l1' }),
    ).toEqual({
      hero: { type: 'list', name: 'Treats', items: 7 },
      keys: ['category', 'item_count', 'list_name'],
    })
    expect(draw('product_list_viewed', { list_name: 'Bestsellers', category: 'treats' })?.hero).toEqual({
      type: 'list',
      name: 'Bestsellers',
      detail: 'treats',
    })
  })
})

describe('propertyHero: finding things', () => {
  it('shows what was searched for', () => {
    expect(draw('search', { query: "cat's bed (for me)", page_type: 'Search' })).toEqual({
      hero: { type: 'search', query: "cat's bed (for me)" },
      keys: ['query'],
    })
  })

  it('places a clicked result in its list, counting from zero', () => {
    expect(draw('search_result_clicked', { query: 'harness', index: 2, result_id: 'prod-0029' })).toEqual({
      hero: { type: 'result', query: 'harness', index: 2, item: 'prod-0029' },
      keys: ['index', 'query', 'result_id'],
    })
  })

  it('falls back to the search alone when a result has no place in the list', () => {
    expect(draw('search_result_clicked', { query: 'harness', index: -1 })?.hero).toEqual({
      type: 'search',
      query: 'harness',
    })
  })

  it('places a recommendation among the ones shown with it', () => {
    const custom = { index: 0, source: 'homepage', item_id: 'prod-0009', recommendation_id: 'rec-1' }

    expect(draw('recommendation_clicked', custom)).toEqual({
      hero: { type: 'recommendation', clicked: true, index: 0, source: 'Homepage', item: 'prod-0009' },
      keys: ['index', 'item_id', 'source'],
    })
  })

  it('reads a filter as its key and value, and a sort as its key and direction', () => {
    expect(draw('filter_applied', { key: 'price', value: 'under-25' })?.hero).toEqual({
      type: 'filter',
      key: 'price',
      value: 'under-25',
    })
    expect(draw('sort_changed', { key: 'price', direction: 'DESC' })).toEqual({
      hero: { type: 'sort', key: 'price', direction: 'desc' },
      keys: ['direction', 'key'],
    })
    // A direction it can't read stays a row rather than turning into an arrow.
    expect(draw('sort_changed', { key: 'price', direction: 'constructor' })).toEqual({
      hero: { type: 'sort', key: 'price' },
      keys: ['key'],
    })
  })

  it('titles a help article', () => {
    expect(
      draw('help_article_viewed', { article_title: 'Harness sizes', category: 'sizing', article_id: 'a1' }),
    ).toEqual({
      hero: { type: 'article', title: 'Harness sizes', detail: 'sizing' },
      keys: ['article_title', 'category'],
    })
  })
})

describe('propertyHero: media', () => {
  it('reads a position sent as seconds, or as a Duration', () => {
    expect(draw('video_play', { video_id: 'vid-1', position: 4 })).toEqual({
      hero: { type: 'media', medium: 'video', action: 'play', at: '0:04', id: 'vid-1' },
      keys: ['position', 'video_id'],
    })
    expect(draw('audio_pause', { audio_id: 'ep-9', position: '3725.5s' })?.hero).toEqual({
      type: 'media',
      medium: 'audio',
      action: 'pause',
      at: '1:02:05',
      id: 'ep-9',
    })
  })

  it('says which way a seek went', () => {
    expect(draw('video_seeked', { video_id: 'vid-1', from_position: '65s', to_position: '12s' })?.hero).toEqual({
      type: 'media',
      medium: 'video',
      action: 'seek',
      from: '1:05',
      at: '0:12',
      forward: false,
      id: 'vid-1',
    })
  })

  it('marks a video watched to the end', () => {
    expect(draw('video_completed', { video_id: 'vid-1' })?.hero).toEqual({
      type: 'media',
      medium: 'video',
      action: 'end',
      id: 'vid-1',
    })
  })
})

describe('propertyHero: scroll depth', () => {
  it('shows how far down the page the visitor got', () => {
    expect(draw('scroll', { percent: 63, scroll_y: 3150, page_type: 'Collections' })).toEqual({
      hero: { type: 'depth', percent: 63, pixels: '3,150 px' },
      keys: ['percent', 'scroll_y'],
    })
  })
})

describe('propertyHero: clicks', () => {
  it('places a click in the window, from where it landed and the screen it landed on', () => {
    const custom = { x: 360, y: 675, text: 'Add to cart', tag: 'BUTTON', id: 'add', class: 'btn primary' }

    expect(draw('click', custom, LAPTOP)).toEqual({
      hero: {
        type: 'click',
        variant: 'click',
        spot: { left: 0.25, top: 0.75, aspect: 1.6 },
        text: 'Add to cart',
        selector: 'button#add.btn.primary',
      },
      keys: ['class', 'id', 'tag', 'text', 'x', 'y'],
    })
  })

  it('counts the clicks of a rage click, and keeps the spot inside the window', () => {
    const custom = { x: 744, y: 1200, element: '#checkout-submit', click_count: 5 }

    expect(draw('rage_click', custom, { $screenSize: '1366x768' })).toEqual({
      hero: {
        type: 'click',
        variant: 'rage',
        spot: { left: 744 / 1366, top: 1, aspect: 1366 / 768 },
        selector: '#checkout-submit',
        count: 5,
      },
      keys: ['click_count', 'element', 'x', 'y'],
    })
  })

  it('keeps a click it can neither place nor name as rows', () => {
    expect(draw('click', { x: 10, y: 20 })).toBeUndefined()
  })

  it('leaves the window out when the event does not say how big the screen was', () => {
    expect(draw('dead_click', { x: 10, y: 20, element: '#apply', text: 'Apply' })).toEqual({
      hero: { type: 'click', variant: 'dead', text: 'Apply', selector: '#apply' },
      keys: ['element', 'text', 'x', 'y'],
    })
  })
})

describe('propertyHero: forms', () => {
  it('names a form, and where a submitted one went', () => {
    const custom = { form_name: 'pupdates', form_id: 'pupdates-form', action: '/api/pupdates' }

    expect(draw('form_submit', custom)).toEqual({
      hero: { type: 'form', stage: 'submit', name: 'pupdates', action: '/api/pupdates' },
      keys: ['action', 'form_name'],
    })
    expect(draw('form_start', { form_id: 'signup-form' })?.hero).toEqual({
      type: 'form',
      stage: 'start',
      name: 'signup-form',
    })
  })
})

describe('propertyHero: errors', () => {
  it('reads an error by its severity, whether it was caught, and where it was thrown', () => {
    const custom = {
      error_code: 'inventory_sync_timeout',
      message: 'Sync timed out',
      severity: 'error',
      unhandled: true,
      stack: 'Error: Sync timed out\n    at sync (inventory.js:42:7)\n    at run (worker.js:9:3)',
    }

    expect(draw('error_occurred', custom)).toEqual({
      hero: {
        type: 'error',
        tone: 'negative',
        label: 'Error',
        handled: false,
        code: 'inventory_sync_timeout',
        message: 'Sync timed out',
        frame: 'at sync (inventory.js:42:7)',
      },
      keys: ['error_code', 'message', 'severity', 'stack', 'unhandled'],
    })
  })

  it('tones a warning down, and marks a caught one', () => {
    expect(
      draw('error_occurred', { error_code: 'search_timeout', severity: 'warning', unhandled: false })?.hero,
    ).toEqual({ type: 'error', tone: 'caution', label: 'Warning', handled: true, code: 'search_timeout' })
  })

  it("splits a crash's message into the exception and what it says", () => {
    expect(draw('app_crashed', { error_message: 'TooManySquirrelsException: viewport overflow' })).toEqual({
      hero: {
        type: 'error',
        tone: 'negative',
        label: 'Crash',
        code: 'TooManySquirrelsException',
        message: 'viewport overflow',
      },
      keys: ['error_message'],
    })
    expect(draw('app_crashed', { error_message: 'SIGSEGV in ImageDecoder' })?.hero).toEqual({
      type: 'error',
      tone: 'negative',
      label: 'Crash',
      message: 'SIGSEGV in ImageDecoder',
    })
  })
})

describe('propertyHero: messages and feedback', () => {
  it('names the channel a notification came through, and its campaign', () => {
    expect(draw('notification_clicked', { notification_type: 'push', campaign_id: 'camp-club-renewal' })).toEqual({
      hero: { type: 'notification', state: 'clicked', channel: 'Push notification', campaign: 'camp-club-renewal' },
      keys: ['campaign_id', 'notification_type'],
    })
  })

  it('places an NPS score on its scale, and only a real one', () => {
    expect(draw('nps_submitted', { score: 6, comment: 'Too many squirrels' })).toEqual({
      hero: { type: 'nps', score: 6, comment: 'Too many squirrels' },
      keys: ['comment', 'score'],
    })
    expect(draw('nps_submitted', { score: 11 })).toBeUndefined()
    expect(draw('nps_submitted', { score: 6.5 })).toBeUndefined()
  })

  it('quotes feedback', () => {
    expect(draw('feedback_submitted', { comment: 'Bed fits.', category: 'product', feedback_id: 'fb-1' })).toEqual({
      hero: { type: 'feedback', comment: 'Bed fits.', detail: 'product' },
      keys: ['category', 'comment'],
    })
  })
})

describe('propertyHero: apps and billing', () => {
  it('names the version installed and the store it came from', () => {
    expect(draw('app_install', { app_version: '2.2.0', install_source: 'play_store' })).toEqual({
      hero: { type: 'release', version: '2.2.0', source: 'Google Play' },
      keys: ['app_version', 'install_source'],
    })
    expect(draw('app_update', { app_version: '2.2.1', previous_version: '2.1.0' })?.hero).toEqual({
      type: 'release',
      version: '2.2.1',
      previous: '2.1.0',
    })
  })

  it("names a trial's plan, and puts a failed payment's money and reason in its tone", () => {
    expect(draw('trial_started', { plan_name: 'Good Boy', plan_id: 'good-boy-monthly', trial_id: 't1' })).toEqual({
      hero: { type: 'billing', state: 'Trial started', tone: 'neutral', plan: 'Good Boy' },
      keys: ['plan_name'],
    })
    const failed = { amount: 49, currency: 'USD', reason: 'card_declined', payment_id: 'p1', plan_id: 'pro' }
    expect(draw('payment_failed', failed)?.hero).toEqual({
      type: 'billing',
      state: 'Payment failed',
      tone: 'negative',
      plan: 'pro',
      money: '$49.00',
      reason: 'Card declined',
    })
  })

  it('shows a plan change as the plan it left and the one it took', () => {
    expect(draw('subscription_changed', { previous_plan_id: 'basic', new_plan_id: 'pro' })?.hero).toEqual({
      type: 'billing',
      state: 'Changed plan',
      tone: 'neutral',
      plan: 'pro',
      previous: 'basic',
    })
  })
})

describe('pageHero', () => {
  it('reads the page an event happened on, without the slash after a bare host', () => {
    expect(pageHero({ $url: 'https://pug.sh/', $pageTitle: 'Pug' })).toEqual({
      type: 'page',
      title: 'Pug',
      host: 'pug.sh',
    })
  })

  it('has nothing to show for an event from an app', () => {
    expect(pageHero({ $platform: 'android' })).toBeUndefined()
  })
})
