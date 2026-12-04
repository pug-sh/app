import { describe, expect, it } from 'vitest'
import { originCard, propertiesCard } from './sections'

// What the web SDK sends on a page view, plus what ingest derives from it (geo, user agent, attribution).
const WEB_PAGE_VIEW = {
  $projectId: 'd9c2rbcknvts73c7o2o0',
  $platform: 'web',
  $url: 'https://pug.sh/pricing?utm_source=newsletter',
  $pathname: '/pricing',
  $hostname: 'pug.sh',
  $pageTitle: 'Pricing',
  $referrer: 'https://www.google.com/',
  $referrerDomain: 'google.com',
  $channel: 'Email',
  $utmSource: 'newsletter',
  $locale: 'en-US',
  $screenWidth: '1512',
  $screenHeight: '982',
  $screenSize: '1512x982',
  $timezone: 'Asia/Kolkata',
  $sdkVersion: '0.1.0',
  $browser: 'Google Chrome',
  $browserVersion: '131',
  $os: 'macOS',
  $osVersion: '15.1',
  $device: 'Mac',
  $mobile: 'false',
  $country: 'IN',
  $region: 'Karnataka',
  $city: 'Bengaluru',
  $continent: 'AS',
  $latitude: '12.97',
  $longitude: '77.59',
  $postalCode: '560001',
}

// A click is drawn where it landed, so one sent without its coordinates draws only its family's icon: its fields stay
// rows. The layout tests below lean on that, as nearly every other well-known kind now draws its headline.
describe('propertiesCard', () => {
  const CLICK = { type: 'family', family: 'navigation', name: 'Click' } as const

  it("lays a well-known event out by its schema: the cell's headline first, the other fields in schema order, then Custom", () => {
    const custom = { zeta: 'z', tag: 'BUTTON', alpha: 'a', id: 'buy', text: 'Buy now', class: 'btn primary' }

    expect(propertiesCard('click', custom, {})).toEqual({
      hero: CLICK,
      sections: [
        {
          rows: [
            ['text', 'Buy now'],
            ['class', 'btn primary'],
            ['id', 'buy'],
            ['tag', 'BUTTON'],
          ],
        },
        {
          title: 'Custom',
          rows: [
            ['alpha', 'a'],
            ['zeta', 'z'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('leads with the hero a well-known event earns, and leaves its fields out of the rows', () => {
    const custom = {
      product_id: 'prod-0013',
      product_name: 'Calming Soft Chews',
      category: 'treats',
      brand: 'The Barkery',
      sku: 'PUG-TRE-013',
      price: 22,
      currency: 'USD',
      page_type: 'Product',
    }

    expect(propertiesCard('product_viewed', custom, {})).toEqual({
      hero: { type: 'product', name: 'Calming Soft Chews', price: '$22.00', detail: 'The Barkery · treats' },
      sections: [
        {
          rows: [
            ['product_id', 'prod-0013'],
            ['sku', 'PUG-TRE-013'],
          ],
        },
        { title: 'Custom', rows: [['page_type', 'Product']] },
      ],
      hidden: 0,
    })
  })

  it('draws a screen sent in camelCase, and keeps the rest as Custom', () => {
    expect(propertiesCard('screen_view', { screenName: 'Home', screenClass: 'HomeScreen', tab: 'tv' }, {})).toEqual({
      hero: { type: 'screen', name: 'Home', detail: 'HomeScreen', device: 'screen' },
      sections: [{ title: 'Custom', rows: [['tab', 'tv']] }],
      hidden: 0,
    })
  })

  it('leaves no row for the other spelling of a field its drawing shows', () => {
    const custom = { product_name: 'Leash', productName: 'No-Pull Harness', amount: 69, currency: 'USD' }
    const card = propertiesCard('purchase', custom, undefined)

    expect(card.hero).toMatchObject({ type: 'receipt', item: 'No-Pull Harness' })
    expect(card.sections).toEqual([])
  })

  it('lists an event Pug has no schema for alphabetically, as one list', () => {
    expect(propertiesCard('report_exported', { format: 'csv', columns: 12, async: true }, {})).toEqual({
      sections: [
        {
          rows: [
            ['async', 'true'],
            ['columns', '12'],
            ['format', 'csv'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('leads a page view with its page, in full where its cell shortens it to a path', () => {
    expect(propertiesCard('page_view', { section: 'plans' }, WEB_PAGE_VIEW)).toEqual({
      hero: {
        type: 'page',
        title: 'Pricing',
        scheme: 'https://',
        host: 'pug.sh',
        path: '/pricing?utm_source=newsletter',
        device: 'desktop',
      },
      sections: [{ rows: [['section', 'plans']] }],
      hidden: 0,
    })
  })

  it('stops at ten rows, cutting Custom before any well-known field, and counts the rest', () => {
    const custom = {
      g: '7',
      f: '6',
      e: '5',
      d: '4',
      c: '3',
      b: '2',
      a: '1',
      tag: 'BUTTON',
      id: 'buy',
      class: 'btn primary',
      text: 'Buy now',
    }

    expect(propertiesCard('click', custom, {})).toEqual({
      hero: CLICK,
      sections: [
        {
          rows: [
            ['text', 'Buy now'],
            ['class', 'btn primary'],
            ['id', 'buy'],
            ['tag', 'BUTTON'],
          ],
        },
        {
          title: 'Custom',
          rows: [
            ['a', '1'],
            ['b', '2'],
            ['c', '3'],
            ['d', '4'],
            ['e', '5'],
            ['f', '6'],
          ],
        },
      ],
      hidden: 1,
    })
  })

  it('has nothing to show for an event without properties of its own', () => {
    expect(propertiesCard('tab_selected', {}, WEB_PAGE_VIEW)).toEqual({ sections: [], hidden: 0 })
  })

  it("leads a well-known event that sends nothing its drawing reads with its family's icon", () => {
    expect(propertiesCard('add_to_cart', {}, {})).toEqual({
      hero: { type: 'family', family: 'commerce', name: 'Add to cart' },
      sections: [],
      hidden: 0,
    })
  })

  it('names a page view sent without its address by its family', () => {
    expect(propertiesCard('page_view', {}, { $locale: 'en-US' })).toEqual({
      hero: { type: 'family', family: 'navigation', name: 'Page view' },
      sections: [],
      hidden: 0,
    })
  })

  it("sets a call event's ids apart from what the customer added", () => {
    const custom = { mood: 'calm', call_id: 'call-1', conversation_id: 'conv-1' }
    expect(propertiesCard('chat_call_recording_started', custom, {})).toEqual({
      hero: { type: 'recording' },
      sections: [
        {
          rows: [
            ['conversation_id', 'conv-1'],
            ['call_id', 'call-1'],
          ],
        },
        { title: 'Custom', rows: [['mood', 'calm']] },
      ],
      hidden: 0,
    })
  })

  it('leads an account event that sends nothing with its drawing', () => {
    expect(propertiesCard('signin', {}, WEB_PAGE_VIEW)).toEqual({
      hero: { type: 'account', action: 'signin' },
      sections: [],
      hidden: 0,
    })
  })
})

describe('originCard', () => {
  it('leads with the page, then lists the source and the rest of the context the row does not show', () => {
    expect(originCard('page_view', WEB_PAGE_VIEW)).toEqual({
      hero: {
        type: 'page',
        title: 'Pricing',
        scheme: 'https://',
        host: 'pug.sh',
        path: '/pricing?utm_source=newsletter',
      },
      sections: [
        {
          rows: [
            ['Referrer', 'https://www.google.com'],
            ['Channel', 'Email'],
            ['UTM source', 'newsletter'],
          ],
        },
        {
          rows: [
            ['Language', 'English (United States)'],
            ['Time zone', 'Asia/Kolkata'],
            ['Screen', '1512x982'],
            ['SDK version', '0.1.0'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('has no lead for an app known only by its version', () => {
    expect(originCard('screen_view', { $platform: 'android', $appVersion: '2.4.0', $locale: 'en-US' })).toEqual({
      sections: [
        {
          rows: [
            ['Language', 'English (United States)'],
            ['App version', '2.4.0'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('keeps the screen dimensions when ingest derived no size from them', () => {
    expect(originCard('signup', { $screenWidth: '390', $screenHeight: '844' })).toEqual({
      sections: [
        {
          rows: [
            ['Screen height', '844'],
            ['Screen width', '390'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('says why a visit was flagged as automated', () => {
    const auto = { $url: 'https://pug.sh/', $bot: 'true', $bot_score: '3', $bot_reason: 'datacenter', $locale: 'en-US' }

    expect(originCard('page_view', auto)).toEqual({
      hero: { type: 'page', scheme: 'https://', host: 'pug.sh' },
      sections: [
        {
          rows: [
            ['Language', 'English (United States)'],
            ['Bot reason', 'datacenter'],
            ['Bot score', '3'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('leaves the bot score off a visit that was not flagged', () => {
    expect(originCard('page_view', { $url: 'https://pug.sh/', $bot_score: '82', $locale: 'en-US' })).toEqual({
      hero: { type: 'page', scheme: 'https://', host: 'pug.sh' },
      sections: [{ rows: [['Language', 'English (United States)']] }],
      hidden: 0,
    })
  })

  it("leaves out what a crawler request's own label already shows", () => {
    const auto = {
      $url: 'https://pug.sh/',
      $bot: 'true',
      $bot_reason: 'GPTBot',
      $crawler_company: 'OpenAI',
      $crawler_category: 'ai_training',
      $crawler_verified: 'verified',
      $status_code: '200',
    }

    expect(originCard('crawler_request', auto)).toEqual({
      hero: { type: 'page', scheme: 'https://', host: 'pug.sh' },
      sections: [{ rows: [['Status code', '200']] }],
      hidden: 0,
    })
  })

  it('stops at ten rows below the page and counts the rest', () => {
    const auto = {
      $url: 'https://pug.sh/',
      $pageTitle: 'Pug',
      $referrer: 'https://news.ycombinator.com/',
      $channel: 'Social',
      $utmSource: 'hn',
      $utmMedium: 'social',
      $utmCampaign: 'launch',
      $utmTerm: 'analytics',
      $utmContent: 'top',
      $locale: 'en-US',
      $timezone: 'UTC',
      $screenSize: '1512x982',
      $appVersion: '2.4.0',
      $sdkVersion: '0.1.0',
    }

    expect(originCard('page_view', auto)).toEqual({
      hero: { type: 'page', title: 'Pug', scheme: 'https://', host: 'pug.sh' },
      sections: [
        {
          rows: [
            ['Referrer', 'https://news.ycombinator.com'],
            ['Channel', 'Social'],
            ['UTM source', 'hn'],
            ['UTM medium', 'social'],
            ['UTM campaign', 'launch'],
            ['UTM term', 'analytics'],
            ['UTM content', 'top'],
          ],
        },
        {
          rows: [
            ['Language', 'English (United States)'],
            ['Time zone', 'UTC'],
            ['Screen', '1512x982'],
          ],
        },
      ],
      hidden: 2,
    })
  })

  it('has nothing to show when the row already shows every System property', () => {
    expect(originCard('signup', { $projectId: 'p', $platform: 'web', $country: 'IN', $browser: 'Firefox' })).toEqual({
      sections: [],
      hidden: 0,
    })
  })

  // What the Android SDK sends from a TV app.
  // The seed's mobile sessions spell the version the old way. Where both spellings arrive, the camelCase one is it.
  it('shows the app version by its camelCase spelling when both arrive', () => {
    const auto = { $platform: 'android', $appVersion: '2.4.0', $app_version: '2.3.0', $locale: 'en-US' }

    expect(originCard('screen_view', auto)).toEqual({
      sections: [
        {
          rows: [
            ['Language', 'English (United States)'],
            ['App version', '2.4.0'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  const ANDROID_TV = {
    $platform: 'android',
    $appName: 'Pug TV',
    $appPackage: 'sh.pug.tv',
    $appVersion: '2.4.0',
    $appBuild: '112',
    $deviceType: 'tv',
    $deviceManufacturer: 'NVIDIA',
    $deviceModel: 'SHIELD Android TV',
    $locale: 'en-GB',
    $timezone: 'Europe/London',
    $sdkVersion: '0.1.1',
    $networkType: 'ethernet',
  }

  it("leads an app's event with its app, and leaves what the lead shows out of the rows", () => {
    expect(originCard('playback_started', ANDROID_TV)).toEqual({
      hero: {
        type: 'app',
        name: 'Pug TV',
        id: 'sh.pug.tv',
        version: '2.4.0',
        build: '112',
        maker: 'NVIDIA',
        device: 'tv',
      },
      sections: [
        {
          rows: [
            ['Language', 'English (United Kingdom)'],
            ['Time zone', 'Europe/London'],
            ['SDK version', '0.1.1'],
            ['Network type', 'ethernet'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it.each(['playback_started', 'app_open'])("leaves the version's old spelling off the %s card", kind => {
    expect(originCard(kind, { ...ANDROID_TV, $app_version: '2.3.0' })).toEqual(originCard(kind, ANDROID_TV))
  })

  it('has no lead on a lifecycle event, and leaves out only what its drawing shows', () => {
    expect(originCard('app_open', ANDROID_TV)).toEqual({
      sections: [
        {
          rows: [
            ['Language', 'English (United Kingdom)'],
            ['Time zone', 'Europe/London'],
            ['SDK version', '0.1.1'],
            ['App package', 'sh.pug.tv'],
            ['Device manufacturer', 'NVIDIA'],
            ['Network type', 'ethernet'],
          ],
        },
      ],
      hidden: 0,
    })
    expect(originCard('appOpen', ANDROID_TV)).toEqual(originCard('app_open', ANDROID_TV))
  })

  it('keeps the page when an app event has one, and the app as rows', () => {
    const card = originCard('click', {
      $url: 'https://pug.sh/',
      $pageTitle: 'Pug',
      $appName: 'Pug',
      $appVersion: '1.0.0',
    })
    expect(card.hero).toMatchObject({ type: 'page', title: 'Pug' })
    expect(card.sections.flatMap(section => section.rows)).toEqual([
      ['App version', '1.0.0'],
      ['App name', 'Pug'],
    ])
  })

  it('keeps a device type the lead cannot draw as a row', () => {
    const card = originCard('playback_started', { ...ANDROID_TV, $deviceType: 'tablet' })
    expect(card.hero).toMatchObject({ type: 'app', device: 'screen' })
    expect(card.sections.flatMap(section => section.rows)).toContainEqual(['Device type', 'tablet'])
  })

  // The app SDKs send the screen an app is on as $url (Android its name, Flutter its route), and the one before as
  // $referrer.
  it('leads with the app over the screen it was on, which heads the rows', () => {
    const card = originCard('playback_started', { ...ANDROID_TV, $url: 'Player', $referrer: 'Spotlight' })
    expect(card.hero).toMatchObject({ type: 'app', name: 'Pug TV' })
    expect(card.sections[0].rows).toEqual([
      ['Current screen', 'Player'],
      ['Referrer', 'Spotlight'],
    ])
  })

  // Flutter names the first screen `/`, its root route.
  it("shows an app's root route as sent", () => {
    const card = originCard('playback_started', { ...ANDROID_TV, $url: '/', $referrer: '/' })
    expect(card.sections[0].rows).toEqual([
      ['Current screen', '/'],
      ['Referrer', '/'],
    ])
  })

  // The browser SDK sends `window.location.href`, so a web app in a shell sends the shell's own scheme.
  it.each([
    ['capacitor://localhost/inbox', { type: 'page', scheme: 'capacitor://', host: 'localhost', path: '/inbox' }],
    ['file:///Users/me/app/index.html', { type: 'page', scheme: 'file://', path: '/Users/me/app/index.html' }],
    ['tauri://localhost/inbox', { type: 'page', scheme: 'tauri://', host: 'localhost', path: '/inbox' }],
  ])('keeps the page of a web app in a shell, on %s', (url, hero) => {
    expect(originCard('click', { $platform: 'web', $url: url })).toEqual({ hero, sections: [], hidden: 0 })
  })

  // Its scheme is what tells a deep link from a web page, so it stays.
  it('shows a deep link whole', () => {
    expect(originCard('playback_started', { ...ANDROID_TV, $url: 'pugtv://player/42' }).hero).toEqual({
      type: 'page',
      scheme: 'pugtv://',
      host: 'player',
      path: '/42',
    })
  })

  // A guard: it passes before the shells' fix too, and fails if an address is told apart by parsing it as a URL,
  // which reads any word before a colon as a scheme.
  it('keeps a screen named with a colon a screen', () => {
    const card = originCard('playback_started', { ...ANDROID_TV, $url: 'Settings: Privacy' })
    expect(card.hero).toMatchObject({ type: 'app' })
    expect(card.sections[0].rows[0]).toEqual(['Current screen', 'Settings: Privacy'])
  })

  it('keeps the screen a lifecycle event happened on as a row, with no lead', () => {
    const card = originCard('app_backgrounded', { ...ANDROID_TV, $url: '/player' })
    expect(card.hero).toBeUndefined()
    expect(card.sections[0].rows).toEqual([['Current screen', '/player']])
  })

  it("leaves the screen out of a screen view's card, whose drawing names it", () => {
    const card = originCard('screen_view', { ...ANDROID_TV, $url: 'Player' })
    expect(card.hero).toMatchObject({ type: 'app' })
    expect(card.sections.flatMap(section => section.rows).map(([label]) => label)).not.toContain('Current screen')
  })

  // A guard: it passes before this task too, and fails if the page view's exception is left out. A Flutter web
  // build's page view names a bare route, and its own card leads with it, so this card keeps the page for the peek
  // to drop, and the app as rows.
  it("keeps a page view's lead, whatever its address", () => {
    const card = originCard('page_view', { $platform: 'web', $appName: 'Pug', $url: '/home' })
    expect(card.hero).toEqual({ type: 'page', path: '/home' })
    expect(card.sections.flatMap(section => section.rows)).toEqual([['App name', 'Pug']])
  })
})
