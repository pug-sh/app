import type { JsonObject } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'
import { type Chapter, type Row, storyOf } from './story'
import { ev, feed, passive } from './test-events'

const view = (s: number, url: string, more: JsonObject = {}) => ev(s, 'page_view', { $url: url, ...more })
const on = (s: number, kind: string, url: string, custom: JsonObject = {}) => ev(s, kind, { $url: url }, custom)
const chaptersOf = (rows: Row[]) => rows.flatMap(row => (row.type === 'chapter' ? [row.chapter] : []))
const kindsOf = (chapter: Chapter) => chapter.steps.map(step => step.event.kind)

describe('chapters', () => {
  it('reads the feed oldest first, a chapter for each page view', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/'),
        on(4, 'scroll', 'https://pug.sh/', { percent: 40 }),
        view(16, 'https://pug.sh/pricing'),
        on(20, 'click', 'https://pug.sh/pricing', { x: 5, y: 5, text: 'Start' }),
      ),
    )
    const [home, pricing] = chaptersOf(rows)
    expect(rows.map(row => row.type === 'chapter' && row.number)).toEqual([1, 2])
    expect(home).toMatchObject({ kind: 'page_view', start: 0, duration: 16_000, views: 1, back: false, firstStep: 1 })
    expect(home.hero).toMatchObject({ type: 'page', host: 'pug.sh', device: 'desktop' })
    expect(kindsOf(home)).toEqual(['scroll'])
    expect(pricing).toMatchObject({ start: 16_000, firstStep: 2 })
    expect(pricing.duration).toBeUndefined()
    expect(kindsOf(pricing)).toEqual(['click'])
  })

  it('counts a repeat view of the open page, its query and plain fragment aside', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://app.pug.sh/insights'),
        view(3, 'https://app.pug.sh/insights?range=7d'),
        view(5, 'https://app.pug.sh/insights#chart'),
      ),
    )
    expect(chaptersOf(rows).map(chapter => chapter.views)).toEqual([3])
  })

  it('tells routes in the fragment apart', () => {
    expect(chaptersOf(storyOf(feed(view(0, 'https://x.io/app#/a'), view(3, 'https://x.io/app#/b'))))).toHaveLength(2)
  })

  it('opens a chapter where an event lands on another page with no view, headed by the page in words', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/a'),
        on(2, 'click', 'https://pug.sh/a', { x: 1, y: 1, text: 'Go' }),
        on(5, 'click', 'https://pug.sh/b', { x: 1, y: 1, text: 'Buy' }),
      ),
    )
    const [, b] = chaptersOf(rows)
    expect(b).toMatchObject({ kind: 'click', views: 0, back: false })
    expect(b.hero).toMatchObject({ type: 'page', path: '/b' })
    expect(b.hero).not.toHaveProperty('device')
    expect(kindsOf(b)).toEqual(['click'])
  })

  it('reads a session without page views by its addresses, calling nothing a new tab', () => {
    const rows = storyOf(
      feed(
        on(0, 'click', 'https://pug.sh/a', { x: 1, y: 1, text: 'Go' }),
        on(3, 'click', 'https://pug.sh/b', { x: 1, y: 1, text: 'Buy' }),
        on(6, 'scroll', 'https://pug.sh/a', { percent: 30 }),
      ),
    )
    expect(chaptersOf(rows).map(chapter => [chapter.hero?.type === 'page' && chapter.hero.path, chapter.back])).toEqual(
      [
        ['/a', false],
        ['/b', false],
        ['/a', true],
      ],
    )
    expect(chaptersOf(rows).some(chapter => chapter.steps.some(step => step.newTab))).toBe(false)
  })

  it('heads an app screen with no screen view by the screen', () => {
    const [screen] = chaptersOf(storyOf(feed(ev(0, 'product_viewed', { $url: 'Product', $platform: 'ios' }))))
    expect(screen.hero).toEqual({ type: 'screen', name: 'Product', device: 'phone' })
  })

  it('puts an event with no $url in the open chapter, and with none open the app heads it', () => {
    expect(
      kindsOf(chaptersOf(storyOf(feed(view(0, 'https://pug.sh/'), ev(2, 'signup', {}, { method: 'email' }))))[0]),
    ).toEqual(['signup'])
    expect(chaptersOf(storyOf(feed(ev(0, 'purchase', { $appName: 'Pug Market' }))))[0].hero).toMatchObject({
      type: 'app',
      name: 'Pug Market',
    })
    expect(chaptersOf(storyOf(feed(ev(0, 'purchase'))))[0].hero).toBeUndefined()
  })

  it('marks a page come back to without a view, under its first header', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/a'),
        view(5, 'https://pug.sh/b'),
        on(7, 'scroll', 'https://pug.sh/b', { percent: 50 }),
        on(9, 'click', 'https://pug.sh/a', { x: 1, y: 1, text: 'Go' }),
      ),
    )
    const [a, , back] = chaptersOf(rows)
    expect(back.back).toBe(true)
    expect(back.hero).toEqual(a.hero)
  })

  it('takes a view followed by activity on another page as a background tab', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://shop.io/results'),
        on(2, 'click', 'https://shop.io/results', { x: 10, y: 10, text: 'A' }),
        view(3, 'https://shop.io/a'),
        on(4, 'click', 'https://shop.io/results', { x: 10, y: 90, text: 'B' }),
        view(5, 'https://shop.io/b'),
        on(20, 'scroll', 'https://shop.io/a', { percent: 60 }),
        on(40, 'scroll', 'https://shop.io/b', { percent: 30 }),
      ),
    )
    const [results, a, b] = chaptersOf(rows)
    expect(chaptersOf(rows)).toHaveLength(3)
    expect(results.steps.map(step => [step.event.kind, step.newTab ?? false])).toEqual([
      ['click', false],
      ['page_view', true],
      ['click', false],
      ['page_view', true],
    ])
    expect(a).toMatchObject({ openedAt: 3000, start: 20_000, back: false, views: 1 })
    expect(a.hero).toMatchObject({ type: 'page', path: '/a', device: 'desktop' })
    expect(b).toMatchObject({ openedAt: 5000, back: false })
  })

  it('keeps a view with nothing after it, or a view next, a plain chapter', () => {
    const lastView = storyOf(
      feed(
        view(0, 'https://pug.sh/a'),
        on(1, 'click', 'https://pug.sh/a', { x: 1, y: 1 }),
        view(2, 'https://pug.sh/b'),
      ),
    )
    expect(chaptersOf(lastView)).toHaveLength(2)
    const views = storyOf(feed(view(0, 'https://pug.sh/a'), view(1, 'https://pug.sh/b'), view(2, 'https://pug.sh/c')))
    expect(chaptersOf(views)).toHaveLength(3)
  })

  it('returns to a tab after a new view has already opened its chapter', () => {
    const home = 'https://shop.io/'
    const checkout = 'https://shop.io/checkout'
    const rows = storyOf(
      feed(
        view(0, home),
        view(1, checkout),
        on(2, 'search', home),
        view(3, checkout),
        on(4, 'checkout_started', checkout),
        view(5, home),
        on(6, 'search', home),
        on(7, 'checkout_started', checkout),
      ),
    )
    const lastChapter = chaptersOf(rows).at(-1)
    expect(lastChapter).toMatchObject({ start: 7000, back: true, views: 0 })
    expect(lastChapter?.openedAt).toBeUndefined()
  })

  it('gives a view with no $url a chapter of its own', () => {
    expect(chaptersOf(storyOf(feed(ev(0, 'page_view'), ev(5, 'page_view')))).map(chapter => chapter.views)).toEqual([
      1, 1,
    ])
  })

  it('treats an address the URL parser rejects as one page', () => {
    const url = 'https://exa mple.com/a'
    const [chapter, ...rest] = chaptersOf(storyOf(feed(view(0, url), on(2, 'click', url, { x: 1, y: 1, text: 'Go' }))))
    expect(rest).toEqual([])
    expect(kindsOf(chapter)).toEqual(['click'])
  })

  it('keeps a click with its page when the view it caused shares its millisecond', () => {
    const a = view(0, 'https://pug.sh/a')
    const click = on(10, 'click', 'https://pug.sh/a', { x: 1, y: 1, text: 'Next' })
    const b = view(10, 'https://pug.sh/b')
    for (const newestFirst of [
      [b, click, a],
      [click, b, a],
    ]) {
      const [first, second] = chaptersOf(storyOf(newestFirst))
      expect(kindsOf(first)).toEqual(['click'])
      expect(second.kind).toBe('page_view')
    }
  })

  it('heads a chapter with its view when something on the page shares its millisecond', () => {
    const a = view(0, 'https://pug.sh/a')
    const google = { $referrer: 'https://www.google.com/' }
    const seen = ev(10, 'pricing_seen', { $url: 'https://pug.sh/pricing', ...google })
    const pricing = view(10, 'https://pug.sh/pricing', { $pageTitle: 'Pricing', ...google })
    for (const newestFirst of [
      [pricing, seen, a],
      [seen, pricing, a],
    ]) {
      const chapter = chaptersOf(storyOf(newestFirst))[1]
      expect(chapter).toMatchObject({ kind: 'page_view', hero: { title: 'Pricing' }, views: 1, from: 'google.com' })
      expect(kindsOf(chapter)).toEqual(['pricing_seen'])
    }
  })

  it('heads a chapter with the view that comes after what its page sent first', () => {
    const rows = storyOf(
      feed(
        ev(0, 'signup_started', { $url: 'https://pug.sh/pricing' }),
        view(1, 'https://pug.sh/pricing', { $pageTitle: 'Pricing' }),
      ),
    )
    expect(chaptersOf(rows)[0]).toMatchObject({ kind: 'page_view', hero: { title: 'Pricing' }, start: 0, views: 1 })
  })

  it('puts what a page sends in the millisecond of its view after the view, the page before keeping its chapter', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/a'),
        view(5, 'https://pug.sh/b'),
        on(9, 'a_seen', 'https://pug.sh/a'),
        view(9, 'https://pug.sh/a'),
      ),
    )
    expect(chaptersOf(rows).map(chapter => [chapter.kind, chapter.back, kindsOf(chapter)])).toEqual([
      ['page_view', false, []],
      ['page_view', false, []],
      ['page_view', false, ['a_seen']],
    ])
  })

  it('gives a return the header its page took from its view', () => {
    const rows = storyOf(
      feed(
        ev(0, 'signup_started', { $url: 'https://pug.sh/pricing' }),
        view(1, 'https://pug.sh/pricing', { $pageTitle: 'Pricing' }),
        view(5, 'https://pug.sh/b'),
        on(7, 'scroll', 'https://pug.sh/b', { percent: 50 }),
        on(9, 'click', 'https://pug.sh/pricing', { x: 1, y: 1, text: 'Go' }),
      ),
    )
    expect(chaptersOf(rows)[2]).toMatchObject({ kind: 'page_view', back: true, hero: { title: 'Pricing' } })
  })
})

const sitesOf = (rows: Row[]) => rows.flatMap(row => (row.type === 'site' ? [row.host] : []))
const addressOf = (chapter: Chapter) => chapter.hero?.type === 'page' && [chapter.hero.host, chapter.hero.path]

describe('sites and sources', () => {
  it('heads each run of chapters on one site with its host, and shows paths alone', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/'),
        view(10, 'https://app.pug.sh/sign-in', { $referrer: 'https://pug.sh/pricing' }),
        view(20, 'https://docs.pug.sh/sdks', { $referrer: 'https://app.pug.sh/sign-in' }),
        view(30, 'https://app.pug.sh/p/1/overview', { $referrer: 'https://docs.pug.sh/sdks' }),
      ),
    )
    expect(rows.map(row => row.type)).toEqual([
      'site',
      'chapter',
      'site',
      'chapter',
      'site',
      'chapter',
      'site',
      'chapter',
    ])
    expect(sitesOf(rows)).toEqual(['pug.sh', 'app.pug.sh', 'docs.pug.sh', 'app.pug.sh'])
    expect(chaptersOf(rows).map(addressOf)).toEqual([
      [undefined, '/'],
      [undefined, '/sign-in'],
      [undefined, '/sdks'],
      [undefined, '/p/1/overview'],
    ])
  })

  it('leaves a session on one site undivided, with full addresses', () => {
    const rows = storyOf(feed(view(0, 'https://pug.sh/'), view(5, 'https://www.pug.sh/pricing')))
    expect(sitesOf(rows)).toEqual([])
    expect(addressOf(chaptersOf(rows)[1])).toEqual(['www.pug.sh', '/pricing'])
  })

  it("reads the way in from the first event's channel, with its referrer domain or campaign", () => {
    const wayIn = (auto: JsonObject) => chaptersOf(storyOf(feed(view(0, 'https://pug.sh/', auto))))[0].wayIn
    expect(wayIn({ $channel: 'Organic Search', $referrerDomain: 'google.com', $utmCampaign: 'x' })).toEqual({
      channel: 'Organic Search',
      source: 'google.com',
    })
    expect(wayIn({ $channel: 'Email', $utmSource: 'newsletter', $utmCampaign: 'winter-sale' })).toEqual({
      channel: 'Email',
      source: 'newsletter',
      campaign: 'winter-sale',
    })
    expect(wayIn({ $channel: 'Direct' })).toEqual({ channel: 'Direct' })
    expect(wayIn({})).toBeUndefined()
  })

  it('says where a new page load came from outside, once for each host and referrer', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/', { $referrer: 'https://www.google.com/' }),
        view(10, 'https://app.pug.sh/sign-in', { $referrer: 'https://pug.sh/' }),
        view(30, 'https://app.pug.sh/oauth/callback', { $referrer: 'https://accounts.google.com/' }),
        view(31, 'https://app.pug.sh/p/1/overview', { $referrer: 'https://accounts.google.com/' }),
        view(50, 'https://docs.pug.sh/sdks', { $referrer: 'https://app.pug.sh/p/1/overview' }),
        view(70, 'https://app.pug.sh/p/1/settings', { $referrer: 'https://accounts.google.com/' }),
        view(80, 'https://pug.sh/blog', { $referrer: 'https://www.google.com/' }),
      ),
    )
    expect(chaptersOf(rows).map(chapter => chapter.from)).toEqual([
      undefined,
      undefined,
      'accounts.google.com',
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('never says from on a chapter opened without a view', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://pug.sh/a', { $referrer: 'https://www.google.com/' }),
        view(5, 'https://pug.sh/b', { $referrer: 'https://pug.sh/a' }),
        on(6, 'scroll', 'https://pug.sh/b', { percent: 10 }),
        ev(9, 'click', { $url: 'https://pug.sh/a', $referrer: 'https://news.ycombinator.com/' }, { x: 1, y: 1 }),
      ),
    )
    const back = chaptersOf(rows)[2]
    expect(back.back).toBe(true)
    expect(back.from).toBeUndefined()
  })

  it('leaves out a title that covers several paths on one host', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://app.pug.sh/p/1/overview', { $pageTitle: 'Pug' }),
        view(5, 'https://app.pug.sh/p/1/insights', { $pageTitle: 'Pug' }),
        view(9, 'https://app.pug.sh/p/1/insights?x=1', { $pageTitle: 'Pug' }),
        view(12, 'https://pug.sh/pricing', { $pageTitle: 'Pricing' }),
      ),
    )
    expect(chaptersOf(rows).map(chapter => chapter.hero?.type === 'page' && chapter.hero.title)).toEqual([
      undefined,
      undefined,
      'Pricing',
    ])
  })
})

const app = { $appName: 'Pug Market', $platform: 'android' }
const at = (s: number, kind: string, screen?: string, custom: JsonObject = {}) =>
  ev(s, kind, { ...app, ...(screen ? { $url: screen } : {}) }, custom)
const screenView = (s: number, name: string) => at(s, 'screen_view', name, { screen_name: name })
const typesOf = (rows: Row[]) => rows.map(row => row.type)

describe('apps', () => {
  it('marks the first open, and gives each screen a chapter', () => {
    const rows = storyOf(feed(at(0, 'app_open'), screenView(1, 'Home'), at(4, 'product_list_viewed', 'Home')))
    expect(typesOf(rows)).toEqual(['marker', 'chapter'])
    expect(chaptersOf(rows)[0].hero).toMatchObject({ type: 'screen', name: 'Home' })
  })

  it('shows a foreground event when it is the only event in the session', () => {
    const rows = storyOf(feed(at(0, 'app_foregrounded')))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ type: 'marker', kind: 'app_foregrounded', at: 0 })
  })

  it('heads a screen with its view when the screen sends something in the same millisecond', () => {
    const checkout = { screen_name: 'Checkout', screen_class: 'CheckoutActivity' }
    const rows = storyOf(
      feed(screenView(0, 'Home'), at(5, 'checkout_started', 'Checkout'), at(5, 'screen_view', 'Checkout', checkout)),
    )
    expect(chaptersOf(rows)[1]).toMatchObject({
      kind: 'screen_view',
      hero: { type: 'screen', name: 'Checkout', detail: 'CheckoutActivity' },
    })
  })

  it('draws a close then an open as one break, charged to no screen', () => {
    const rows = storyOf(
      feed(
        screenView(10, 'Product'),
        at(20, 'add_to_cart', 'Product'),
        at(30, 'app_close', 'Product'),
        at(282, 'app_open', 'Product'),
        at(290, 'cart_viewed', 'Product'),
      ),
    )
    expect(typesOf(rows)).toEqual(['chapter', 'away', 'chapter'])
    expect(chaptersOf(rows)[0].duration).toBe(20_000)
    expect(rows[1]).toMatchObject({ type: 'away', at: 20_000, duration: 252_000 })
    expect(chaptersOf(rows)[1].back).toBe(true)
  })

  it('makes one break of a close and a background, and of an open and a foreground', () => {
    const rows = storyOf(
      feed(
        screenView(0, 'Home'),
        at(30, 'app_backgrounded'),
        at(30.1, 'app_close'),
        at(100, 'app_open'),
        at(100.1, 'app_foregrounded'),
        at(101, 'search', 'Home'),
      ),
    )
    expect(typesOf(rows)).toEqual(['chapter', 'away', 'chapter'])
    expect(rows[1]).toMatchObject({ duration: 70_000 })
  })

  it('lists what came while away inside the break', () => {
    const rows = storyOf(
      feed(screenView(0, 'Home'), at(30, 'app_close'), at(60, 'notification_received'), at(90, 'app_open')),
    )
    const away = rows.find(row => row.type === 'away')
    expect(away?.type === 'away' && away.steps.map(step => step.event.kind)).toEqual(['notification_received'])
  })

  it('ends a break at a view when its return never came', () => {
    const rows = storyOf(
      feed(
        screenView(0, 'Home'),
        at(30, 'app_backgrounded', 'Home'),
        at(60, 'notification_received', 'Home'),
        screenView(90, 'Cart'),
        at(95, 'checkout_started', 'Cart'),
      ),
    )
    expect(typesOf(rows)).toEqual(['chapter', 'away', 'chapter'])
    expect(rows[1]).toMatchObject({ duration: 60_000 })
    expect(kindsOf(chaptersOf(rows)[1])).toEqual(['checkout_started'])
  })

  it('ends a session left in the background with a closing row', () => {
    const last = storyOf(feed(screenView(0, 'Home'), at(40, 'app_close'))).at(-1)
    expect(last?.type === 'away' && last.duration).toBeUndefined()
    expect(last).toMatchObject({ type: 'away', kind: 'app_close', hero: { type: 'app-state', state: 'close' } })
  })

  it('marks an install', () => {
    expect(typesOf(storyOf(feed(at(0, 'app_install'), at(1, 'app_open'), screenView(2, 'Home'))))).toEqual([
      'marker',
      'marker',
      'chapter',
    ])
  })

  it('takes a tapped notification as the way in, at the start or to end a break', () => {
    const first = storyOf(
      feed(
        at(0, 'notification_clicked', undefined, { campaign_id: 'winter-sale' }),
        at(1, 'app_open'),
        screenView(2, 'Home'),
      ),
    )
    expect(typesOf(first)).toEqual(['marker', 'marker', 'chapter'])
    const back = storyOf(
      feed(
        screenView(0, 'Home'),
        at(10, 'app_close'),
        at(70, 'notification_clicked'),
        at(71, 'app_open'),
        at(72, 'search', 'Home'),
      ),
    )
    expect(typesOf(back)).toEqual(['chapter', 'away', 'marker', 'chapter'])
    expect(back[1]).toMatchObject({ duration: 60_000 })
  })

  it('keeps a notification tapped on a screen, and a crash, as steps', () => {
    const rows = storyOf(
      feed(screenView(0, 'Home'), at(5, 'notification_clicked', 'Home'), at(9, 'app_crashed', 'Home')),
    )
    expect(kindsOf(chaptersOf(rows)[0])).toEqual(['notification_clicked', 'app_crashed'])
  })

  it('numbers the steps of a break with the rest', () => {
    const rows = storyOf(
      feed(
        screenView(0, 'Home'),
        at(2, 'search', 'Home'),
        at(30, 'app_close'),
        at(60, 'notification_received'),
        at(90, 'app_open'),
        at(95, 'search', 'Home'),
      ),
    )
    expect(
      rows.map(row => (row.type === 'chapter' ? row.chapter.firstStep : row.type === 'away' && row.firstStep)),
    ).toEqual([1, 2, 3])
  })
})

describe('the events behind headers', () => {
  it('keeps the view that opened a chapter, the first through repeat views', () => {
    const first = view(0, 'https://pug.sh/a')
    const later = view(9, 'https://pug.sh/b')
    const [a, b] = chaptersOf(storyOf(feed(first, view(4, 'https://pug.sh/a?x=1'), later)))
    expect(a.views).toBe(2)
    expect(a.view).toBe(first)
    expect(b.view).toBe(later)
  })

  it('keeps the view that took over a chapter its page opened first', () => {
    const pricing = view(1, 'https://pug.sh/pricing', { $pageTitle: 'Pricing' })
    const rows = storyOf(feed(ev(0, 'signup_started', { $url: 'https://pug.sh/pricing' }), pricing))
    expect(chaptersOf(rows)[0].view).toBe(pricing)
  })

  it('keeps none for a background tab, a return, a screen with no view, or a chapter nothing named', () => {
    const rows = storyOf(
      feed(
        view(0, 'https://shop.io/results'),
        on(2, 'click', 'https://shop.io/results', { x: 1, y: 1, text: 'A' }),
        view(3, 'https://shop.io/a'),
        on(4, 'click', 'https://shop.io/results', { x: 1, y: 90, text: 'B' }),
        on(20, 'scroll', 'https://shop.io/a', { percent: 60 }),
        on(30, 'click', 'https://shop.io/results', { x: 1, y: 1, text: 'A' }),
      ),
    )
    const [, tab, back] = chaptersOf(rows)
    expect(tab.openedAt).toBe(3000)
    expect(tab.view).toBeUndefined()
    expect(back.back).toBe(true)
    expect(back.view).toBeUndefined()
    expect(chaptersOf(storyOf(feed(ev(0, 'search', { $url: 'Home' }))))[0].view).toBeUndefined()
    expect(chaptersOf(storyOf(feed(ev(0, 'purchase'))))[0].view).toBeUndefined()
  })

  it('keeps the event a marker stands for', () => {
    const open = ev(0, 'app_open', { $platform: 'android' })
    const rows = storyOf(feed(open, ev(1, 'screen_view', { $platform: 'android', $url: 'Home' })))
    expect(rows[0]).toMatchObject({ type: 'marker', event: open })
  })
})

// Such an event says nothing of where they are, so it is shown where it came in and moves nothing.
describe('a passive event', () => {
  const HOME = 'https://pug.sh/'
  const PRICING = 'https://pug.sh/pricing'
  const steps = (row: Row) => (row.type === 'chapter' ? row.chapter : row.type === 'away' ? row : { steps: [] }).steps
  const kinds = (row: Row) => steps(row).map(({ event }) => event.kind)

  it('is a step of the page they were on, whatever page it names', () => {
    const rows = storyOf(
      feed(
        view(0, HOME),
        passive(4, 'payment_failed', { $url: PRICING }),
        on(9, 'click', HOME, { x: 1, y: 1, text: 'Go' }),
        view(20, PRICING),
      ),
    )
    const [home, pricing] = chaptersOf(rows)
    expect(rows).toHaveLength(2)
    expect(kindsOf(home)).toEqual(['payment_failed', 'click'])
    expect(home).toMatchObject({ duration: 20_000, views: 1 })
    expect(home.steps[0].at).toBe(4000)
    expect(pricing).toMatchObject({ back: false, start: 20_000 })
  })

  it('opens no page by itself, and adds no view to one', () => {
    const rows = storyOf(
      feed(view(0, HOME), passive(5, 'page_view', { $url: PRICING }), passive(8, 'page_view', { $url: HOME })),
    )
    expect(chaptersOf(rows).map(({ views, duration }) => [views, duration])).toEqual([[1, undefined]])
  })

  // Its page isn't the next one they were on, or the view before it would be taken for a tab in the background.
  it('makes no view before it a background tab', () => {
    const rows = storyOf(
      feed(
        view(0, HOME),
        view(3, PRICING),
        passive(5, 'invoice_paid', { $url: HOME }),
        on(8, 'click', PRICING, { x: 1, y: 1, text: 'Go' }),
      ),
    )
    expect(chaptersOf(rows).map(chapter => [chapter.start, kindsOf(chapter)])).toEqual([
      [0, []],
      [3000, ['invoice_paid', 'click']],
    ])
  })

  it('leaves the app away', () => {
    const rows = storyOf(
      feed(
        ev(0, 'screen_view', { $url: 'Home' }),
        ev(10, 'app_close'),
        passive(40, 'app_open'),
        passive(50, 'screen_view', { $url: 'Offers' }),
        ev(70, 'app_open'),
      ),
    )
    expect(rows.map(row => row.type)).toEqual(['chapter', 'away'])
    expect(rows[1]).toMatchObject({ at: 10_000, duration: 60_000 })
    expect(kinds(rows[1])).toEqual(['app_open', 'screen_view'])
  })

  it('ends no page, even one that says the app was left', () => {
    const rows = storyOf(
      feed(
        ev(0, 'screen_view', { $url: 'Home' }),
        passive(10, 'app_close'),
        passive(12, 'app_background'),
        ev(20, 'purchase'),
      ),
    )
    expect(rows.map(row => [row.type, kinds(row)])).toEqual([['chapter', ['app_close', 'app_background', 'purchase']]])
  })

  it('stands on its own where no page is open, also before the first thing they did', () => {
    const rows = storyOf(
      feed(
        passive(-2, 'app_update', { $appName: 'Pug Market' }),
        ev(0, 'app_open', { $appName: 'Pug Market' }),
        ev(1, 'screen_view', { $url: 'Home' }),
      ),
    )
    expect(rows.map(row => [row.type, row.type === 'marker' && [row.kind, row.at, row.event.passive]])).toEqual([
      ['marker', ['app_update', -2000, true]],
      ['marker', ['app_open', 0, false]],
      ['chapter', false],
    ])
    expect(chaptersOf(rows)[0].start).toBe(1000)
  })

  it('says nothing of how the visit arrived', () => {
    const rows = storyOf(
      feed(passive(-1, 'invoice_paid', { $channel: 'Email' }), view(0, HOME, { $channel: 'Organic Search' })),
    )
    expect(chaptersOf(rows)[0].wayIn).toEqual({ channel: 'Organic Search', source: undefined, campaign: undefined })
  })

  it('is never folded into what they did themselves', () => {
    const click = { x: 5, y: 5, text: 'Go' }
    const rows = storyOf(feed(view(0, HOME), ev(1, 'click', {}, click), passive(2, 'click', {}, click)))
    expect(chaptersOf(rows)[0].steps.map(({ event, count }) => [event.passive, count])).toEqual([
      [false, 1],
      [true, 1],
    ])
  })

  it('is all there is where nothing else came in', () => {
    const rows = storyOf(feed(passive(0, 'notification_received'), passive(60, 'notification_received')))
    expect(rows.map(row => row.type === 'marker' && row.at)).toEqual([0, 60_000])
  })
})
