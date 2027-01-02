import { describe, expect, it } from 'vitest'
import type { ActivityEvent } from '@/api/genproto/shared/activity/v1/activity_pb'
import { speakTestLanguage } from '@/test/test-language'
import { sessionForAI } from './ai-json'
import { storyOf } from './story'
import { ev, feed, passive } from './test-events'

// The JSON as it is copied: a round trip, so a key left out reads as missing.
const build = (events: ActivityEvent[], { truncated = false, identifying = true } = {}) => {
  const served = feed(...events)
  const value = sessionForAI({
    sessionId: 's-1',
    profileId: 'bo@acme.com',
    events: served,
    rows: storyOf(served),
    truncated,
    identifying,
  })
  return JSON.parse(JSON.stringify(value))
}

const A = 'https://shop.io/a'
const B = 'https://shop.io/b'
const app = { $appName: 'Pug Market', $appVersion: '2.1.0', $platform: 'android' }

describe('the session', () => {
  it('gives the session its id, profile, times, size, entry and exit', () => {
    const out = build([ev(0, 'page_view', { $url: 'https://pug.sh/' }), ev(75, 'signup', { $url: 'https://pug.sh/' })])
    expect(out.session).toEqual({
      id: 's-1',
      profile: 'bo@acme.com',
      start: '2026-12-03T10:00:00.000Z',
      end: '2026-12-03T10:01:15.000Z',
      duration: '1m 15s',
      events: 2,
      first_event: 'page_view',
      last_event: 'signup',
      truncated: false,
      context: { $url: 'https://pug.sh/' },
    })
    expect(Object.keys(out.session)).toEqual([
      'id',
      'profile',
      'start',
      'end',
      'duration',
      'events',
      'first_event',
      'last_event',
      'truncated',
      'context',
    ])
    expect(out.about).not.toContain('start is missing')
  })

  it('reads the same in any language', () => {
    const events = [ev(0, 'page_view', { $url: A }), ev(75, 'signup', { $url: A })]
    const english = build(events)
    speakTestLanguage()
    expect(build(events)).toEqual(english)
  })

  it('says when the start is missing', () => {
    const out = build([ev(0, 'page_view', { $url: 'https://pug.sh/' })], { truncated: true })
    expect(out.session.truncated).toBe(true)
    expect(out.about).toContain('Only its last 5,000 events are included; its start is missing.')
  })
})

describe('properties', () => {
  it('says a property once, at the widest level where it holds', () => {
    const device = { $os: 'Android', $city: 'Southampton' }
    const out = build([
      ev(0, 'page_view', { ...device, $url: A, $pageTitle: 'A' }),
      ev(2, 'add_to_cart', { ...device, $url: A }, { sku: 'X1' }),
      ev(4, 'share', { ...device, $url: A, $locale: 'en-GB' }, { to: 'mail' }),
      ev(9, 'page_view', { ...device, $url: 'https://shop.io/b', $pageTitle: 'B' }),
    ])
    expect(out.session.context).toEqual(device)
    expect(out.story[0]).toEqual({
      type: 'chapter',
      number: 1,
      at: '0:00',
      time_here: '9s',
      place: { type: 'page', title: 'A', url: A },
      properties: { $pageTitle: 'A' },
      context: { $url: A },
      steps: [
        { step: 1, at: '0:02', event: 'add_to_cart', properties: { sku: 'X1' } },
        { step: 2, at: '0:04', event: 'share', properties: { to: 'mail', $locale: 'en-GB' } },
      ],
    })
    expect(Object.keys(out.story[0].steps[1].properties)).toEqual(['to', '$locale'])
    expect(out.story[1]).toMatchObject({ context: {}, properties: { $url: 'https://shop.io/b', $pageTitle: 'B' } })
  })

  it('keeps a property on the events that have it when one lacks it', () => {
    const out = build([
      ev(0, 'page_view', { $url: A, $locale: 'en-GB' }),
      ev(1, 'add_to_cart', { $url: A, $locale: 'en-GB' }),
      ev(2, 'share', { $url: A }),
    ])
    expect(out.session.context).toEqual({ $url: A })
    expect(out.story[0].context).toEqual({})
    expect(out.story[0].properties).toEqual({ $locale: 'en-GB' })
    expect(out.story[0].steps.map((step: { properties: object }) => step.properties)).toEqual([
      { $locale: 'en-GB' },
      {},
    ])
  })

  it('never lifts custom properties', () => {
    const out = build([ev(0, 'a', { $url: A }, { plan: 'pro' }), ev(1, 'b', { $url: A }, { plan: 'pro' })])
    expect(out.session.context).toEqual({ $url: A })
    expect(out.story[0].steps.map((step: { properties: object }) => step.properties)).toEqual([
      { plan: 'pro' },
      { plan: 'pro' },
    ])
    expect(out.story[0]).not.toHaveProperty('properties')
  })

  it('lifts falsy values like any other', () => {
    const zero = { $url: A, $consent: false, $depth: 0, $utmTerm: '' }
    const out = build([ev(0, 'page_view', zero), ev(1, 'add_to_cart', zero, { qty: 0, gift: false })])
    expect(out.session.context).toEqual(zero)
    expect(out.story[0].steps[0].properties).toEqual({ qty: 0, gift: false })
  })

  it("keeps an event's own property when an auto one shares its name", () => {
    const out = build([
      ev(0, 'page_view', { $url: A }),
      ev(1, 'opened', { $url: A, $source: 'push' }, { $source: 'email' }),
    ])
    expect(out.story[0].steps[0].properties).toEqual({ $source: 'email' })
  })
})

describe('the story', () => {
  it('places a chapter on a screen, in an app, or nowhere', () => {
    const screen = build([ev(0, 'screen_view', { ...app, $url: 'Home' }, { screen_name: 'Home' })])
    expect(screen.story[0].place).toEqual({ type: 'screen', name: 'Home' })
    expect(build([ev(0, 'purchase', app)]).story[0].place).toEqual({
      type: 'app',
      name: 'Pug Market',
      version: '2.1.0',
    })
    expect(build([ev(0, 'purchase')]).story[0]).not.toHaveProperty('place')
  })

  it('maps a change of site, a marker and the trips away', () => {
    const sites = build([
      ev(0, 'page_view', { $url: 'https://pug.sh/' }),
      ev(5, 'page_view', { $url: 'https://docs.pug.sh/sdks', $referrer: 'https://pug.sh/' }),
    ])
    expect(sites.story.filter((entry: { type: string }) => entry.type === 'site')).toEqual([
      { type: 'site', host: 'pug.sh' },
      { type: 'site', host: 'docs.pug.sh' },
    ])
    const out = build([
      ev(0, 'app_open', app),
      ev(1, 'screen_view', { ...app, $url: 'Home' }, { screen_name: 'Home' }),
      ev(30, 'app_close', app),
      ev(40, 'notification_received', { ...app, $push: 'fcm' }, { title: 'Sale' }),
      ev(50, 'notification_received', { ...app, $push: 'fcm' }, { title: 'Last day' }),
      ev(282, 'app_open', app),
      ev(290, 'screen_view', { ...app, $url: 'Cart' }, { screen_name: 'Cart' }),
      ev(300, 'app_close', app),
    ])
    expect(out.story[0]).toEqual({ type: 'event', at: '0:00', event: 'app_open', properties: {} })
    expect(out.story[2]).toEqual({
      type: 'away',
      at: '0:30',
      duration: '4m 12s',
      context: { $push: 'fcm' },
      steps: [
        { step: 1, at: '0:40', event: 'notification_received', properties: { title: 'Sale' } },
        { step: 2, at: '0:50', event: 'notification_received', properties: { title: 'Last day' } },
      ],
    })
    expect(out.story.at(-1)).toEqual({ type: 'away', at: '5:00', context: {}, steps: [] })
  })

  it('numbers steps, counts folded repeats, and marks a tab opened in the background', () => {
    const results = 'https://shop.io/results'
    const out = build([
      ev(0, 'page_view', { $url: results }),
      ev(1, 'scroll', { $url: results }, { percent: 10 }),
      ev(2, 'scroll', { $url: results }, { percent: 50 }),
      ev(3, 'scroll', { $url: results }, { percent: 30 }),
      ev(4, 'click', { $url: results }, { x: 10, y: 10, text: 'A' }),
      ev(5, 'page_view', { $url: 'https://shop.io/a' }),
      ev(6, 'click', { $url: results }, { x: 10, y: 90, text: 'B' }),
      ev(20, 'scroll', { $url: 'https://shop.io/a' }, { percent: 60 }),
      ev(30, 'click', { $url: results }, { x: 10, y: 10, text: 'A' }),
    ])
    const [first, tab, back] = out.story
    expect(
      first.steps.map((step: Record<string, unknown>) => [step.step, step.event, step.count, step.new_tab]),
    ).toEqual([
      [1, 'scroll', 3, undefined],
      [2, 'click', undefined, undefined],
      [3, 'page_view', undefined, true],
      [4, 'click', undefined, undefined],
    ])
    // The tab's view is listed here, on another page, so the page's address stays on each step.
    expect(first.steps[0].properties).toEqual({ percent: 50, $url: results })
    expect(first.steps[2].properties).toEqual({ $url: 'https://shop.io/a' })
    expect(tab).toMatchObject({ number: 2, at: '0:20', opened_in_new_tab_at: '0:05' })
    expect(tab).not.toHaveProperty('properties')
    expect(back).toMatchObject({ number: 3, back: true })
    expect(back).not.toHaveProperty('properties')
  })

  it('says how long a chapter lasted, how often it was viewed, and how the visit arrived', () => {
    const out = build([
      ev(0, 'page_view', { $url: 'https://pug.sh/a', $channel: 'Organic Search', $referrerDomain: 'google.com' }),
      ev(4, 'page_view', { $url: 'https://pug.sh/a?x=1' }),
      ev(16, 'page_view', { $url: 'https://pug.sh/b', $referrer: 'https://news.ycombinator.com/' }),
    ])
    expect(out.story[0]).toMatchObject({
      time_here: '16s',
      views: 2,
      way_in: { channel: 'Organic Search', source: 'google.com' },
    })
    expect(out.story[1]).toMatchObject({ from: 'news.ycombinator.com' })
  })

  it("gives a session of views alone its context, and each chapter its view's properties", () => {
    const bot = { $bot: true, $crawler_company: 'OpenAI', $crawler_category: 'ai_assistant' }
    const out = build([
      ev(0, 'crawler_request', { ...bot, $url: 'https://pug.sh/' }),
      ev(1, 'crawler_request', { ...bot, $url: 'https://pug.sh/pricing', $pageTitle: 'Pricing' }),
    ])
    expect(out.session.context).toEqual(bot)
    expect(out.story.map((chapter: { properties: object }) => chapter.properties)).toEqual([
      { $url: 'https://pug.sh/' },
      { $url: 'https://pug.sh/pricing', $pageTitle: 'Pricing' },
    ])
  })
})

describe('leaving out what could identify the visitor', () => {
  const tracking = {
    $ip: '81.2.69.160',
    $latitude: 50.9,
    $longitude: -1.4,
    $postalCode: 'SO14',
    $metroCode: '0',
    $gclid: 'g1',
    $fbclid: 'f1',
    $msclkid: 'm1',
    $ttclid: 't1',
  }
  const RESET = 'https://shop.io/reset?token=abc&email=bo@acme.com'
  const events = () => [
    ev(
      0,
      'page_view',
      {
        ...tracking,
        $city: 'Southampton',
        $url: RESET,
        $referrer: 'https://mail.example.com/inbox?id=7#msg',
        $pageTitle: 'Reset',
      },
      { note: 'spring?x=1' },
    ),
    ev(3, 'password_reset', { ...tracking, $city: 'Southampton', $url: RESET }, { method: 'link' }),
  ]
  const keysDeep = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.flatMap(keysDeep)
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, v]) => [key, ...keysDeep(v)])
    return []
  }

  it('leaves them out by default', () => {
    const out = build(events(), { identifying: false })
    const keys = keysDeep(out)
    for (const key of Object.keys(tracking)) expect(keys).not.toContain(key)
    expect(out.session).not.toHaveProperty('profile')
    expect(JSON.stringify(out)).not.toContain('bo@acme.com')
    expect(JSON.stringify(out)).not.toContain('token=')
    expect(out.session.context).toEqual({ $city: 'Southampton', $url: 'https://shop.io/reset' })
    expect(out.story[0].place.url).toBe('https://shop.io/reset')
    expect(out.story[0].properties).toEqual({
      note: 'spring?x=1',
      $referrer: 'https://mail.example.com/inbox',
      $pageTitle: 'Reset',
    })
    expect(out.story[0].steps[0].properties).toEqual({ method: 'link' })
    expect(out.about).toContain('Details that could identify the visitor were left out on purpose')
  })

  it('keeps them, and names the profile, when the person includes them', () => {
    const out = build(events())
    expect(out.session.profile).toBe('bo@acme.com')
    expect(out.session.context).toMatchObject({ ...tracking, $url: RESET })
    expect(out.story[0].place.url).toBe(RESET)
    expect(out.about).not.toContain('left out')
  })

  it('keeps a route without its query, and drops any other fragment', () => {
    const cases = [
      ['https://app.io/#/orders/42?token=abc', 'https://app.io/#/orders/42'],
      ['https://app.io/#!/orders?x=1', 'https://app.io/#!/orders'],
      ['https://app.io/callback#access_token=abc', 'https://app.io/callback'],
      ['https://shop.io/a', 'https://shop.io/a'],
    ]
    for (const [url, kept] of cases) {
      const out = build([ev(0, 'page_view', { $url: url })], { identifying: false })
      expect(out.session.context.$url).toBe(kept)
      expect(out.story[0].place.url).toBe(kept)
    }
  })

  it('leaves a screen name alone, and cuts a page address shown as a path', () => {
    const screen = build([ev(0, 'search', { $url: 'Search?q' })], { identifying: false })
    expect(screen.session.context.$url).toBe('Search?q')
    const out = build(
      [
        ev(0, 'page_view', { $url: 'https://pug.sh/?ref=x' }),
        ev(5, 'page_view', { $url: 'https://docs.pug.sh/sdks?utm=1', $referrer: 'https://pug.sh/?ref=x' }),
      ],
      { identifying: false },
    )
    const chapters = out.story.filter((entry: { type: string }) => entry.type === 'chapter')
    expect(chapters.map((chapter: { place: { url: string } }) => chapter.place.url)).toEqual(['/', '/sdks'])
  })

  // The Flutter SDK sends an app's route, which can hold a query, as `$url` and `$referrer`, and as a screen view's
  // `screenName`.
  const ROUTE = '/reset?token=abc&email=bo@acme.com'

  it("cuts the query from an app's route in a web app", () => {
    const out = build([ev(0, 'page_view', { $url: ROUTE }), ev(4, 'page_view', { $url: '/home', $referrer: ROUTE })], {
      identifying: false,
    })
    expect(JSON.stringify(out)).not.toContain('token=')
    expect(out.story[0].properties).toEqual({ $url: '/reset' })
    expect(out.story[1].properties).toEqual({ $url: '/home', $referrer: '/reset' })
  })

  it("cuts the query from an app's route on a screen", () => {
    const out = build([ev(0, 'screen_view', { $url: ROUTE }, { screenName: ROUTE })], { identifying: false })
    expect(JSON.stringify(out)).not.toContain('token=')
    expect(out.session.context.$url).toBe('/reset')
    expect(out.story[0].place).toEqual({ type: 'screen', name: '/reset' })
    expect(out.story[0].properties).toEqual({ screenName: '/reset' })
  })

  it("cuts the query from every address and path in the app's own properties, and leaves other text alone", () => {
    const custom = {
      action: 'https://shop.io/session?next=/account&email=bo@acme.com',
      links: ['/r?code=1', 'plain?text'],
      meta: { back: 'https://shop.io/a?b=c#frag' },
      note: 'spring?x=1',
    }
    const events = [ev(0, 'page_view', { $url: A }), ev(2, 'form_submit', { $url: A }, custom)]
    expect(build(events, { identifying: false }).story[0].steps[0].properties).toEqual({
      action: 'https://shop.io/session',
      links: ['/r', 'plain?text'],
      meta: { back: 'https://shop.io/a' },
      note: 'spring?x=1',
    })
    expect(build(events).story[0].steps[0].properties).toEqual(custom)
  })
})

describe('passive events', () => {
  it('are told apart, and count in none of the numbers', () => {
    const out = build([
      passive(-5, 'app_update'),
      ev(0, 'page_view', { $url: A }),
      passive(10, 'payment_failed', { $passive: 'true' }, { amount: 9 }),
      ev(75, 'signup', { $url: A }),
      passive(600, 'invoice_paid', { $passive: 'true' }),
    ])
    expect(out.session).toMatchObject({
      start: '2026-12-03T10:00:00.000Z',
      end: '2026-12-03T10:01:15.000Z',
      duration: '1m 15s',
      events: 2,
      first_event: 'page_view',
      last_event: 'signup',
    })
    expect(out.story[0]).toEqual({ type: 'event', at: '-0:05', event: 'app_update', passive: true, properties: {} })
    expect(out.story[1].steps).toEqual([
      { step: 1, at: '0:10', event: 'payment_failed', passive: true, properties: { amount: 9 } },
      { step: 2, at: '1:15', event: 'signup', properties: {} },
      { step: 3, at: '10:00', event: 'invoice_paid', passive: true, properties: {} },
    ])
    expect(out.about).toContain('passive')
    expect(out.about).toContain('minus')
  })

  // One that a server sent has neither a browser nor an address, and every other event would have to say its own again.
  it('say all of their own, and leave what the others share where it is said once', () => {
    const there = { $url: A, $os: 'iOS' }
    const out = build([
      ev(0, 'page_view', { ...there, $title: 'Cart' }),
      passive(5, 'payment_failed', { $os: 'iOS', $sdk: 'node' }),
      ev(9, 'click', { ...there, $title: 'Cart' }),
      ev(12, 'page_view', { ...there, $url: B }),
      passive(20, 'invoice_paid'),
    ])
    expect(out.session.context).toEqual({ $os: 'iOS' })
    expect(out.story[0].context).toEqual({ $url: A, $title: 'Cart' })
    expect(out.story[0].steps).toEqual([
      { step: 1, at: '0:05', event: 'payment_failed', passive: true, properties: { $os: 'iOS', $sdk: 'node' } },
      { step: 2, at: '0:09', event: 'click', properties: {} },
    ])
  })

  it("aren't explained where there are none", () => {
    expect(build([ev(0, 'page_view', { $url: A })]).about).not.toContain('passive')
  })

  it('leave a session without numbers where there is nothing else', () => {
    const out = build([passive(0, 'notification_received'), passive(60, 'notification_received')])
    expect(out.session).toEqual({
      id: 's-1',
      profile: 'bo@acme.com',
      start: '2026-12-03T10:00:00.000Z',
      end: '2026-12-03T10:01:00.000Z',
      events: 0,
      truncated: false,
      context: {},
    })
  })
})
