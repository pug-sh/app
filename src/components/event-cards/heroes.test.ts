import type { JsonObject } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { appHero, appStateHero, deviceKindOf, familyHero, pageHero, propertyHero } from './heroes'

const LAPTOP = { $screenWidth: '1440', $screenHeight: '900' }

// The SDKs send fields camelCased (`screenName`), so each event here is drawn again with its keys camelCased, and must
// draw the same, with the drawn keys as sent.
const camelCase = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())

// The hero, and the properties it drew in any order: the card's rows only ask whether a key was drawn.
const draw = (kind: string, custom: JsonObject, auto: JsonObject = {}) => {
  const fit = propertyHero(kind, custom, auto)
  const camel = propertyHero(kind, Object.fromEntries(Object.entries(custom).map(([k, v]) => [camelCase(k), v])), auto)
  expect(camel?.hero).toEqual(fit?.hero)
  expect(camel && [...camel.keys].sort()).toEqual(fit && fit.keys.map(camelCase).sort())
  return fit && { hero: fit.hero, keys: [...fit.keys].sort() }
}

describe('propertyHero: pages and screens', () => {
  it('leads a page view with its page on a laptop, split into its scheme, its host and the rest of the address', () => {
    const auto = { $url: 'https://pug.sh/pricing?plan=team', $pageTitle: 'Pricing' }

    expect(draw('page_view', { section: 'plans' }, auto)).toEqual({
      hero: {
        type: 'page',
        title: 'Pricing',
        scheme: 'https://',
        host: 'pug.sh',
        path: '/pricing?plan=team',
        device: 'desktop',
      },
      keys: [],
    })
  })

  it("draws a crawler's request on the same laptop", () => {
    expect(draw('crawler_request', {}, { $url: 'https://pug.sh/', $pageTitle: 'Pug' })?.hero).toEqual({
      type: 'page',
      title: 'Pug',
      scheme: 'https://',
      host: 'pug.sh',
      device: 'desktop',
    })
  })

  it('names the screen an app showed, and the class that drew it', () => {
    expect(draw('screen_view', { screen_name: 'Home', screen_class: 'HomeViewController' })).toEqual({
      hero: { type: 'screen', name: 'Home', detail: 'HomeViewController', device: 'screen' },
      keys: ['screen_class', 'screen_name'],
    })
  })

  it('draws a screen on the device the app ran on', () => {
    expect(draw('screen_view', { screen_name: 'Home' }, { $deviceType: 'tv' })?.hero).toEqual({
      type: 'screen',
      name: 'Home',
      device: 'tv',
    })
  })
})

describe('deviceKindOf', () => {
  it('takes the device the app SDK declared over its platform', () => {
    expect(deviceKindOf({ $deviceType: 'tv', $platform: 'android' })).toBe('tv')
    expect(deviceKindOf({ $deviceType: 'mobile' })).toBe('phone')
    expect(deviceKindOf({ $deviceType: 'desktop' })).toBe('desktop')
  })

  it('reads a desktop platform as a computer and iOS as a phone', () => {
    expect(deviceKindOf({ $platform: 'macos' })).toBe('desktop')
    expect(deviceKindOf({ $platform: 'Windows' })).toBe('desktop')
    expect(deviceKindOf({ $platform: 'linux' })).toBe('desktop')
    expect(deviceKindOf({ $platform: 'ios' })).toBe('phone')
  })

  // React Native, and Flutter before 0.0.4, say only `android`, which is as likely a TV as a phone.
  it('draws a plain screen for a device it cannot name', () => {
    expect(deviceKindOf({ $platform: 'android' })).toBe('screen')
    expect(deviceKindOf({ $deviceType: 'tablet', $platform: 'android' })).toBe('screen')
    expect(deviceKindOf({ $platform: 'web' })).toBe('screen')
    expect(deviceKindOf(undefined)).toBe('screen')
  })
})

const PUG_TV = {
  $appName: 'Pug TV',
  $appPackage: 'sh.pug.tv',
  $appVersion: '2.4.0',
  $appBuild: '112',
  $deviceType: 'tv',
}

describe('propertyHero: app lifecycle', () => {
  it.each([
    ['app_open', 'open'],
    ['app_close', 'close'],
    ['app_backgrounded', 'background'],
    ['app_foregrounded', 'foreground'],
  ])('draws %s as the app on its device', (kind, state) => {
    expect(draw(kind, {}, PUG_TV)).toEqual({
      hero: { type: 'app-state', state, name: 'Pug TV', version: '2.4.0', build: '112', device: 'tv' },
      keys: [],
    })
  })

  it('knows the kinds by any spelling', () => {
    expect(propertyHero('appOpen', {}, PUG_TV)?.hero).toMatchObject({ type: 'app-state', state: 'open' })
    expect(propertyHero('App Backgrounded', {}, PUG_TV)?.hero).toMatchObject({ state: 'background' })
  })

  // The seed's mobile sessions send no name, and the version under its old spelling.
  it("draws an app that sends no name, with the seed's version", () => {
    expect(draw('app_open', {}, { $app_version: '3.1.0' })?.hero).toEqual({
      type: 'app-state',
      state: 'open',
      version: '3.1.0',
      device: 'screen',
    })
  })
})

describe('appStateHero', () => {
  it('lists the System properties its drawing shows, as sent', () => {
    expect(appStateHero('open', { ...PUG_TV, $deviceManufacturer: 'NVIDIA' }).keys.sort()).toEqual([
      '$appBuild',
      '$appName',
      '$appVersion',
      '$deviceType',
    ])
    expect(appStateHero('close', { $app_version: '3.1.0', $deviceType: 'tablet' }).keys).toEqual(['$app_version'])
  })
})

describe('appHero', () => {
  it('names the app, its build and its device, with the System properties it shows', () => {
    const lead = appHero({ ...PUG_TV, $deviceManufacturer: 'NVIDIA', $locale: 'en-GB' })
    expect(lead?.hero).toEqual({
      type: 'app',
      name: 'Pug TV',
      id: 'sh.pug.tv',
      version: '2.4.0',
      build: '112',
      maker: 'NVIDIA',
      device: 'tv',
    })
    expect(lead?.keys.sort()).toEqual([
      '$appBuild',
      '$appName',
      '$appPackage',
      '$appVersion',
      '$deviceManufacturer',
      '$deviceType',
    ])
  })

  it('leads with the package when the app sends no name', () => {
    expect(appHero({ $appPackage: 'sh.pug.tv' })?.hero).toEqual({ type: 'app', id: 'sh.pug.tv', device: 'screen' })
  })

  it('has no lead for an app known only by its version', () => {
    expect(appHero({ $app_version: '3.1.0', $platform: 'android' })).toBeUndefined()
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
        payment: 'Apple Pay',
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
        sent: true,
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
    ).toEqual({ type: 'error', tone: 'caution', label: 'Warning', sent: true, handled: true, code: 'search_timeout' })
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

  it("names a change's plans by their names where the event gives them", () => {
    const change = { previous_plan_name: 'Basic', new_plan_name: 'Pro', previous_plan_id: 'basic', new_plan_id: 'pro' }
    expect(draw('subscription_changed', change)).toEqual({
      hero: { type: 'billing', state: 'Changed plan', tone: 'neutral', plan: 'Pro', previous: 'Basic' },
      keys: ['new_plan_name', 'previous_plan_name'],
    })
    expect(draw('subscription_changed', { previous_plan_name: 'Basic', new_plan_name: 'Pro' })?.hero).toEqual({
      type: 'billing',
      state: 'Changed plan',
      tone: 'neutral',
      plan: 'Pro',
      previous: 'Basic',
    })
  })

  // A change is drawn from one plan to another, so the plan left alone has nothing to point at: it stays a row.
  it('leaves the plan left as a row when no plan was taken', () => {
    expect(draw('subscription_changed', { previous_plan_id: 'basic', amount: 19, currency: 'USD' })).toEqual({
      hero: { type: 'billing', state: 'Changed plan', tone: 'neutral', money: '$19.00' },
      keys: ['amount', 'currency'],
    })
  })
})

describe('propertyHero: chat', () => {
  it('reads a message by what was sent, where, and how long it was', () => {
    const custom = {
      conversation_id: 'conv-7c1e9a',
      message_id: 'msg-4b02f1',
      conversation_type: 'group',
      message_type: 'text',
      character_count: 42,
      attachment_count: 2,
      thread_id: 'thr-91aa',
      parent_message_id: 'msg-0001',
    }

    expect(draw('chat_message_sent', custom)).toEqual({
      hero: {
        type: 'message',
        action: 'sent',
        shape: 'text',
        place: 'group',
        thread: 'reply',
        characters: 42,
        attachments: 2,
      },
      keys: ['attachment_count', 'character_count', 'conversation_type', 'message_type'],
    })
  })

  it('marks the message that starts a thread, and names a message type it has no drawing for', () => {
    expect(
      draw('chat_message_received', { conversation_type: 'dm', message_type: 'poll', thread_id: 't' })?.hero,
    ).toEqual({ type: 'message', action: 'received', noun: 'a poll', place: 'dm', thread: 'start' })
  })

  it('gives a failed message its reason, and keeps one it knows nothing about as rows', () => {
    const failed = { conversation_type: 'channel', reason: 'rate_limited', thread_id: 't' }
    expect(draw('chat_message_failed', failed)?.hero).toEqual({
      type: 'message',
      action: 'failed',
      place: 'channel',
      thread: 'in',
      reason: 'Rate limited',
    })
    expect(draw('chat_message_read', { conversation_id: 'c', message_id: 'm' })).toBeUndefined()
  })

  it('shows the reaction itself', () => {
    expect(draw('chat_reaction_added', { conversation_id: 'c', message_id: 'm', reaction: ':tada:' })).toEqual({
      hero: { type: 'reaction', removed: false, reaction: ':tada:' },
      keys: ['reaction'],
    })
    expect(draw('chat_reaction_removed', { reaction: ':tada:' })?.hero).toMatchObject({ removed: true })
  })

  it('says where someone is typing, and nothing without a place', () => {
    expect(draw('chat_typing_started', { conversation_id: 'c', conversation_type: 'dm' })).toEqual({
      hero: { type: 'typing', stopped: false, place: 'dm' },
      keys: ['conversation_type'],
    })
    expect(draw('chat_typing_stopped', { conversation_id: 'c' })).toBeUndefined()
  })

  it('counts the people a conversation starts with, and reads a type it has no name for', () => {
    expect(draw('chat_created', { conversation_id: 'c', conversation_type: 'group', participant_count: 5 })).toEqual({
      hero: { type: 'conversation', action: 'created', place: 'group', people: 5 },
      keys: ['conversation_type', 'participant_count'],
    })
    expect(draw('chat_left', { conversation_type: 'support_room', reason: 'resolved' })?.hero).toEqual({
      type: 'conversation',
      action: 'left',
      place: 'a support room',
      reason: 'Resolved',
    })
    expect(draw('chat_archived', { conversation_type: 'event' })?.hero).toMatchObject({ place: 'an event' })
  })

  it("shows a member's role, a role change, and how long a mute lasts", () => {
    expect(draw('chat_member_added', { conversation_id: 'c', member_id: 'mem-1', role: 'admin' })).toEqual({
      hero: { type: 'member', change: 'added', role: 'Admin' },
      keys: ['role'],
    })
    const changed = { workspace_id: 'w', member_id: 'mem-1', previous_role: 'viewer', new_role: 'editor' }
    expect(draw('workspace_role_changed', changed)?.hero).toEqual({
      type: 'member',
      change: 'role',
      scope: 'workspace',
      previous: 'Viewer',
      role: 'Editor',
    })
    expect(draw('chat_member_muted', { member_id: 'mem-1', mute_duration: '28800s' })?.hero).toEqual({
      type: 'member',
      change: 'muted',
      until: '8 hours',
    })
    // The schema leaves the duration out of a mute that lasts until someone lifts it.
    expect(draw('chat_member_muted', { member_id: 'mem-1' })?.hero).toEqual({
      type: 'member',
      change: 'muted',
    })
    expect(draw('chat_member_added', { conversation_id: 'c', member_id: 'mem-1' })).toBeUndefined()
  })

  it('names who was blocked, and draws a block that names no one', () => {
    expect(draw('chat_user_blocked', { user_id: 'u-1' })).toEqual({
      hero: { type: 'blocked', user: 'u-1' },
      keys: ['user_id'],
    })
    expect(draw('chat_user_blocked', { user_id: '' })?.hero).toEqual({ type: 'blocked' })
  })

  it('names a call by what it carried, and how long it ran', () => {
    expect(draw('chat_call_left', { call_id: 'call-1', call_type: 'video', duration: '754s' })).toEqual({
      hero: { type: 'call', action: 'left', medium: 'video', duration: '12:34' },
      keys: ['call_type', 'duration'],
    })
    expect(draw('chat_call_started', { call_type: 'screen_share' })?.hero).toEqual({
      type: 'call',
      action: 'started',
      medium: 'screen',
    })
    expect(draw('chat_call_joined', { call_type: 'huddle' })?.hero).toEqual({
      type: 'call',
      action: 'joined',
      label: 'Huddle',
    })
    expect(draw('chat_call_joined', { call_id: 'call-1' })).toBeUndefined()
  })

  it("draws a screen share and a recording, leaving the call's ids as rows", () => {
    const ids = { conversation_id: 'conv-1', call_id: 'call-1' }
    expect(draw('chat_call_screen_shared', ids)).toEqual({
      hero: { type: 'call', action: 'started', medium: 'screen' },
      keys: [],
    })
    expect(draw('chat_call_recording_started', ids)).toEqual({ hero: { type: 'recording' }, keys: [] })
  })
})

describe('propertyHero: accounts and sharing', () => {
  it('draws every account event, even one that sends nothing', () => {
    expect(draw('signup', {})).toEqual({ hero: { type: 'account', action: 'signup' }, keys: [] })
    expect(draw('signout', {})?.hero).toEqual({ type: 'account', action: 'signout' })
    expect(draw('email_verified', {})?.hero).toEqual({ type: 'account', action: 'verified' })
    expect(draw('password_reset_requested', {})?.hero).toEqual({ type: 'account', action: 'reset-requested' })
    expect(draw('password_reset_completed', {})?.hero).toEqual({ type: 'account', action: 'reset-done' })
    expect(propertyHero('signin', undefined, undefined)?.hero).toEqual({ type: 'account', action: 'signin' })
  })

  it('names how someone signed up or in, under the names GA4 and Firebase send', () => {
    expect(draw('signin', { method: 'magic_link' })).toEqual({
      hero: { type: 'account', action: 'signin', method: 'magic link' },
      keys: ['method'],
    })
    expect(draw('login', { method: 'google.com' })?.hero).toEqual({
      type: 'account',
      action: 'signin',
      method: 'Google',
    })
    expect(draw('sign_up', { method: 'GitHub' })?.hero).toEqual({ type: 'account', action: 'signup', method: 'GitHub' })
    expect(draw('signin', { method: 'oidc' })?.hero).toMatchObject({ method: 'OpenID Connect' })
    expect(draw('signin', { method: 'Reddit' })?.hero).toMatchObject({ method: 'Reddit' })
  })

  it("keeps a method its drawing doesn't say as a row", () => {
    expect(draw('signout', { method: 'google' })).toEqual({ hero: { type: 'account', action: 'signout' }, keys: [] })
  })

  it('says what was shared and how, and keeps the item as a row', () => {
    expect(draw('share', { content_type: 'article', method: 'whatsapp', item_id: 'post-1' })).toEqual({
      hero: { type: 'share', content: 'an article', method: 'WhatsApp' },
      keys: ['content_type', 'method'],
    })
    expect(draw('share', { content_type: 'Summer sale banner' })?.hero).toEqual({
      type: 'share',
      content: 'a Summer sale banner',
    })
    expect(draw('share', {})?.hero).toEqual({ type: 'share' })
  })
})

describe('propertyHero: files and exports', () => {
  it('names a file, its format and its size', () => {
    const custom = {
      file_id: 'file-1',
      file_name: 'Q3 pupdate.pdf',
      file_type: 'application/pdf',
      size_bytes: '2400000',
    }

    expect(draw('file_uploaded', custom)).toEqual({
      hero: { type: 'file', direction: 'up', name: 'Q3 pupdate.pdf', format: 'PDF', size: '2.4 MB', attachment: false },
      keys: ['file_name', 'file_type', 'size_bytes'],
    })
  })

  it('reads the format from the type when the name has no extension', () => {
    expect(draw('file_downloaded', { file_name: 'invoice', file_type: 'image/png' })?.hero).toMatchObject({
      format: 'PNG',
    })
    expect(draw('file_downloaded', { file_type: 'application/vnd.ms-excel' })?.hero).toMatchObject({ format: 'File' })
    expect(draw('file_downloaded', { file_type: 'csv', size_bytes: 512 })?.hero).toMatchObject({
      format: 'CSV',
      size: '512 B',
    })
    expect(draw('file_downloaded', { file_id: 'f', size_bytes: 'big' })).toBeUndefined()
  })

  it('draws a chat attachment as a file, by its type', () => {
    const custom = { message_id: 'm', attachment_id: 'a', attachment_type: 'image', size_bytes: 640000 }

    expect(draw('chat_attachment_uploaded', custom)).toEqual({
      hero: { type: 'file', direction: 'up', format: 'Image', size: '640 KB', attachment: true },
      keys: ['attachment_type', 'size_bytes'],
    })
  })

  it('names an export, and its size once it is done', () => {
    expect(draw('export_started', { export_id: 'exp-1', export_type: 'csv' })).toEqual({
      hero: { type: 'export', done: false, name: 'CSV export' },
      keys: ['export_type'],
    })
    expect(draw('export_completed', { export_type: 'events_report', size_bytes: 1250000 })?.hero).toEqual({
      type: 'export',
      done: true,
      name: 'Events report',
      size: '1.3 MB',
    })
  })
})

describe('propertyHero: workspaces and access', () => {
  it('names a workspace when it is made, the role someone joined it as, and a setting changed in it', () => {
    expect(draw('workspace_created', { workspace_id: 'ws-1', workspace_name: 'Pug & Pals' })).toEqual({
      hero: { type: 'workspace', action: 'created', name: 'Pug & Pals' },
      keys: ['workspace_name'],
    })
    expect(draw('workspace_joined', { workspace_id: 'ws-1', role: 'editor' })?.hero).toEqual({
      type: 'workspace',
      action: 'joined',
      role: 'Editor',
    })
    expect(draw('workspace_settings_updated', { setting: 'billing_email' })?.hero).toEqual({
      type: 'workspace',
      action: 'setting',
      setting: 'Billing email',
    })
    expect(draw('workspace_deleted', { workspace_id: 'ws-1' })).toBeUndefined()
  })

  it('addresses an invite to its invitee, with the role it offers', () => {
    const custom = { invite_id: 'inv-1', workspace_id: 'ws-1', invitee_email: 'ada@example.com', role: 'admin' }

    expect(draw('invite_sent', custom)).toEqual({
      hero: { type: 'invite', accepted: false, email: 'ada@example.com', role: 'Admin' },
      keys: ['invitee_email', 'role'],
    })
    expect(draw('invite_accepted', { invite_id: 'inv-1' })).toBeUndefined()
  })

  it('names an integration as its makers do, and why it was disconnected', () => {
    expect(draw('integration_connected', { integration_id: 'int-1', integration_type: 'github' })).toEqual({
      hero: { type: 'integration', connected: true, name: 'GitHub' },
      keys: ['integration_type'],
    })
    expect(draw('integration_disconnected', { integration_type: 'pagerduty', reason: 'token_expired' })?.hero).toEqual({
      type: 'integration',
      connected: false,
      name: 'Pagerduty',
      reason: 'Token expired',
    })
  })

  it('names an API key and its scope, and why it was revoked', () => {
    expect(draw('api_key_created', { api_key_id: 'key-1', name: 'CI deploys', scope: 'write' })).toEqual({
      hero: { type: 'api-key', revoked: false, name: 'CI deploys', scope: 'Write' },
      keys: ['name', 'scope'],
    })
    expect(draw('api_key_revoked', { api_key_id: 'key-1', reason: 'leaked' })?.hero).toEqual({
      type: 'api-key',
      revoked: true,
      reason: 'Leaked',
    })
    expect(draw('api_key_revoked', { api_key_id: 'key-1' })).toBeUndefined()
  })

  it('names the second step someone turned on or off', () => {
    expect(draw('mfa_enabled', { method: 'webauthn' })).toEqual({
      hero: { type: 'mfa', enabled: true, method: 'Security key' },
      keys: ['method'],
    })
    expect(draw('mfa_disabled', { method: 'carrier_pigeon' })?.hero).toEqual({
      type: 'mfa',
      enabled: false,
      method: 'Carrier pigeon',
      sent: true,
    })
  })

  it('names a payment method as its makers do', () => {
    expect(draw('payment_method_added', { payment_method_id: 'pm-1', payment_method_type: 'paypal' })).toEqual({
      hero: { type: 'payment-method', removed: false, method: 'PayPal' },
      keys: ['payment_method_type'],
    })
    expect(draw('payment_method_removed', { payment_method_type: 'sepa_debit' })?.hero).toEqual({
      type: 'payment-method',
      removed: true,
      method: 'SEPA Direct Debit',
    })
  })
})

describe('propertyHero: support, surveys and features', () => {
  it("weighs a ticket's priority, and quotes how it was resolved", () => {
    expect(draw('support_ticket_created', { ticket_id: 't-1', category: 'billing', priority: 'urgent' })).toEqual({
      hero: { type: 'ticket', resolved: false, category: 'Billing', priority: 'Urgent', level: 4, tone: 'negative' },
      keys: ['category', 'priority'],
    })
    expect(draw('support_ticket_created', { priority: 'p1' })?.hero).toEqual({
      type: 'ticket',
      resolved: false,
      priority: 'P1',
      level: 3,
      tone: 'caution',
    })
    expect(draw('support_ticket_resolved', { ticket_id: 't-1', resolution: 'Refunded the order' })?.hero).toEqual({
      type: 'ticket',
      resolved: true,
      resolution: 'Refunded the order',
    })
  })

  it('opens a support chat on its topic', () => {
    expect(draw('support_chat_started', { conversation_id: 'c', topic: 'Late delivery' })).toEqual({
      hero: { type: 'support-chat', topic: 'Late delivery' },
      keys: ['topic'],
    })
  })

  it('names a survey, and counts the questions of a completed one', () => {
    expect(draw('survey_started', { survey_id: 'onboarding-q1' })).toEqual({
      hero: { type: 'survey', done: false, name: 'onboarding-q1' },
      keys: ['survey_id'],
    })
    expect(draw('survey_completed', { survey_id: 'onboarding-q1', question_count: 5 })?.hero).toEqual({
      type: 'survey',
      done: true,
      name: 'onboarding-q1',
      questions: 5,
    })
  })

  it('names the feature used, and gives its id beside a name', () => {
    expect(draw('feature_used', { feature_id: 'share_chart', feature_name: 'Share chart' })).toEqual({
      hero: { type: 'feature', name: 'Share chart', id: 'share_chart' },
      keys: ['feature_id', 'feature_name'],
    })
    expect(draw('feature_used', { feature_id: 'share_chart' })?.hero).toEqual({ type: 'feature', name: 'share_chart' })
  })
})

describe('propertyHero: ads', () => {
  it('leads what a campaign cost with the amount, and how often its ads were shown and clicked', () => {
    const spent = { amount: 20, currency: 'USD', source: 'google', campaign: 'spring', impressions: 12400, clicks: 310 }
    expect(draw('ad_spend', spent)).toEqual({
      hero: { type: 'ad-spend', cost: '$20.00', campaign: 'spring', shown: 12400, clicks: 310 },
      keys: ['amount', 'campaign', 'clicks', 'currency', 'impressions'],
    })
  })

  it('draws an ad on the device it was shown on, with the part of a cent it earned', () => {
    const shown = { amount: 0.0042, currency: 'USD', source: 'admob', format: 'rewarded', placement: 'level_end' }
    expect(draw('ad_impression', shown, { $platform: 'ios' })).toEqual({
      hero: { type: 'ad', device: 'phone', earned: '$0.0042', format: 'rewarded', placement: 'level_end' },
      keys: ['amount', 'currency', 'format', 'placement'],
    })
  })

  it('draws an ad whose event says nothing of what it earned', () => {
    expect(draw('ad_impression', { format: 'banner' })?.hero).toEqual({
      type: 'ad',
      device: 'screen',
      format: 'banner',
    })
  })
})

// A customer can send their own snake_case beside the SDK's camelCase. The camelCase one is the field, and both are
// noted as drawn, so neither stays a row.
describe('propertyHero: a field sent both ways', () => {
  it("draws a schema's field by its camelCase spelling", () => {
    const fit = propertyHero('screen_view', { screen_name: 'Home', screenName: 'Settings' }, {})

    expect(fit?.hero).toMatchObject({ type: 'screen', name: 'Settings' })
    expect(fit && [...fit.keys].sort()).toEqual(['screenName', 'screen_name'])
  })

  // A failed refund has no plan in its schema, but the billing card reads one wherever an event sends it.
  it('draws a field read outside its schema by its camelCase spelling', () => {
    const custom = { plan_name: 'Basic', planName: 'Pro', amount: 49, currency: 'USD', reason: 'card_declined' }
    const fit = propertyHero('refund_failed', custom, {})

    expect(fit?.hero).toMatchObject({ type: 'billing', state: 'Refund failed', plan: 'Pro' })
    expect(fit && [...fit.keys].sort()).toEqual(['amount', 'currency', 'planName', 'plan_name', 'reason'])
  })
})

describe('pageHero', () => {
  it('reads the page an event happened on, without the slash after a bare host', () => {
    expect(pageHero({ $url: 'https://pug.sh/', $pageTitle: 'Pug' })).toEqual({
      type: 'page',
      title: 'Pug',
      scheme: 'https://',
      host: 'pug.sh',
    })
  })

  it('has nothing to show for an event from an app', () => {
    expect(pageHero({ $platform: 'android' })).toBeUndefined()
  })
})

describe('propertyHero: AI assistants', () => {
  const BY = { client_name: 'Acme Assistant', client_version: '2.1' }
  const call = (sent: JsonObject) => draw('mcp_tool_called', { tool_name: 'search_orders', ...sent })

  it('draws a call that worked, with how long it took and which assistant made it', () => {
    expect(call({ is_error: false, duration: '0.84s', server_name: 'acme-orders', ...BY })).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome: 'done', took: '840ms', client: 'Acme Assistant 2.1' },
      keys: ['client_name', 'client_version', 'duration', 'is_error', 'tool_name'],
    })
  })

  it('draws a call that says no more than its tool', () => {
    expect(call({})).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome: 'done' },
      keys: ['tool_name'],
    })
  })

  it.each([
    ['says so', { is_error: true, error_type: 'timeout' }, ['error_type', 'is_error', 'tool_name']],
    ['only names the kind of error', { error_type: 'timeout' }, ['error_type', 'tool_name']],
  ])('draws a call as failed when it %s', (_, sent, keys) => {
    expect(call(sent)).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome: 'failed', error: 'timeout' },
      keys,
    })
  })

  it('takes the word of a call that says it worked, and leaves its kind of error a row', () => {
    expect(call({ is_error: false, error_type: 'none' })).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome: 'done' },
      keys: ['is_error', 'tool_name'],
    })
  })

  // Whether the tool then reports an error is up to the server, so that and the time stay rows.
  it.each([
    ['decline', 'declined'],
    ['cancel', 'canceled'],
  ])("draws the person's %s as what came of the call", (user_action, outcome) => {
    expect(call({ user_action, is_error: true, error_type: 'refused', duration: '6.1s', ...BY })).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome, client: 'Acme Assistant 2.1' },
      keys: ['client_name', 'client_version', 'tool_name', 'user_action'],
    })
  })

  it('leaves it a row that the person agreed, beside what came of the call', () => {
    expect(call({ user_action: 'accept', is_error: true })).toEqual({
      hero: { type: 'mcp-tool', name: 'search_orders', outcome: 'failed' },
      keys: ['is_error', 'tool_name'],
    })
  })

  it.each([
    ['0s', '< 1ms'],
    ['0.0009s', '< 1ms'],
    ['0.001s', '1ms'],
    ['0.9996s', '1s'],
    ['5s', '5s'],
    ['30.24s', '30.2s'],
    ['59.96s', '1m 0s'],
    ['75.6s', '1m 16s'],
  ])('writes a call of %s as %s', (duration, took) => {
    expect(call({ duration })?.hero).toMatchObject({ took })
  })

  it('leaves a time it cannot read, and a version without a name, as rows', () => {
    expect(call({ duration: 'soon', client_version: '2.1' })?.keys).toEqual(['tool_name'])
  })

  it('draws a resource that was read, and one that could not be', () => {
    expect(draw('mcp_resource_read', { resource_name: 'Refund policy', duration: '0.12s', ...BY })).toEqual({
      hero: { type: 'mcp-resource', name: 'Refund policy', failed: false, took: '120ms', client: 'Acme Assistant 2.1' },
      keys: ['client_name', 'client_version', 'duration', 'resource_name'],
    })
    expect(draw('mcp_resource_read', { resource_name: 'Refund policy', error_type: 'not_found' })?.hero).toEqual({
      type: 'mcp-resource',
      name: 'Refund policy',
      failed: true,
      error: 'not_found',
    })
  })

  it('counts the tools an assistant got, none among them', () => {
    expect(draw('mcp_tools_listed', { tool_count: 12, client_name: 'Acme Assistant' })).toEqual({
      hero: { type: 'mcp-tools', count: 12, client: 'Acme Assistant' },
      keys: ['client_name', 'tool_count'],
    })
    expect(draw('mcp_tools_listed', { tool_count: 0 })?.hero).toEqual({ type: 'mcp-tools', count: 0 })
    expect(draw('mcp_tools_listed', { client_name: 'Acme Assistant' })).toBeUndefined()
  })

  it('names the prompt somebody picked', () => {
    expect(draw('mcp_prompt_used', { prompt_name: 'weekly_report', client_name: 'Acme Assistant' })).toEqual({
      hero: { type: 'mcp-prompt', name: 'weekly_report', client: 'Acme Assistant' },
      keys: ['client_name', 'prompt_name'],
    })
  })

  // A prompt or a resource can ask too, and has no tool to name.
  it('draws a question by its tool, or by itself', () => {
    expect(draw('mcp_user_input_requested', { tool_name: 'cancel_order' })).toEqual({
      hero: { type: 'mcp-question', tool: 'cancel_order' },
      keys: ['tool_name'],
    })
    expect(draw('mcp_user_input_requested', {})).toEqual({ hero: { type: 'mcp-question' }, keys: [] })
  })
})

describe('familyHero', () => {
  it("names a well-known kind in words, beside its family's icon", () => {
    expect(familyHero('add_to_cart')).toEqual({ type: 'family', family: 'commerce', name: 'Add to cart' })
  })

  it('sets the initialisms in kind names in capitals', () => {
    const kinds = ['api_key_created', 'mcp_tools_listed', 'mfa_enabled', 'nps_submitted']
    expect(kinds.map(kind => familyHero(kind)?.name)).toEqual([
      'API key created',
      'MCP tools listed',
      'MFA enabled',
      'NPS submitted',
    ])
  })

  it('names a kind sent under another name by the kind Pug reads it as', () => {
    expect(familyHero('pageView')).toEqual({ type: 'family', family: 'navigation', name: 'Page view' })
    expect(familyHero('refund')).toEqual({ type: 'family', family: 'commerce', name: 'Order refunded' })
  })

  it("has nothing for the customer's own kinds", () => {
    expect(familyHero('tab_selected')).toBeUndefined()
  })
})
