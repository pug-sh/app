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

// A click is drawn where it landed, so one sent without its coordinates draws nothing: its fields stay rows. The
// layout tests below lean on that, as nearly every other well-known kind now draws its headline.
describe('propertiesCard', () => {
  it("lays a well-known event out by its schema: the cell's headline first, the other fields in schema order, then Custom", () => {
    const custom = { zeta: 'z', tag: 'BUTTON', alpha: 'a', id: 'buy', text: 'Buy now', class: 'btn primary' }

    expect(propertiesCard('click', custom, {})).toEqual({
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
      hero: { type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing?utm_source=newsletter' },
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
    expect(propertiesCard('signup', {}, WEB_PAGE_VIEW)).toEqual({ sections: [], hidden: 0 })
  })
})

describe('originCard', () => {
  it('leads with the page, then lists the source and the rest of the context the row does not show', () => {
    expect(originCard('page_view', WEB_PAGE_VIEW)).toEqual({
      hero: { type: 'page', title: 'Pricing', host: 'pug.sh', path: '/pricing?utm_source=newsletter' },
      sections: [
        {
          rows: [
            ['Referrer', 'www.google.com'],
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

  it('has no lead for an event from an app, which has no page', () => {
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
      hero: { type: 'page', host: 'pug.sh' },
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
      hero: { type: 'page', host: 'pug.sh' },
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
      hero: { type: 'page', host: 'pug.sh' },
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
      hero: { type: 'page', title: 'Pug', host: 'pug.sh' },
      sections: [
        {
          rows: [
            ['Referrer', 'news.ycombinator.com'],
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
})
