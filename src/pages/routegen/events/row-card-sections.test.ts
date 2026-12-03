import { describe, expect, it } from 'vitest'
import { originCard, propertiesCard } from './row-card-sections'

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

describe('propertiesCard', () => {
  it("lays a well-known event out by its schema: the cell's headline first, the other fields in schema order, then Custom", () => {
    const custom = { sku: 'AC-1', zeta: 'z', currency: 'USD', alpha: 'a', amount: 49, product_id: 'p1' }

    expect(propertiesCard('purchase', custom, {})).toEqual({
      sections: [
        {
          title: 'Properties',
          rows: [
            ['amount', '49'],
            ['currency', 'USD'],
            ['product_id', 'p1'],
            ['sku', 'AC-1'],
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

  it('lists an event Pug has no schema for alphabetically, under one heading', () => {
    expect(propertiesCard('report_exported', { format: 'csv', columns: 12, async: true }, {})).toEqual({
      sections: [
        {
          title: 'Properties',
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

  it('leads a page view with the full URL its cell shortens to a path', () => {
    expect(propertiesCard('page_view', { section: 'plans' }, WEB_PAGE_VIEW)).toEqual({
      sections: [
        {
          title: 'Properties',
          rows: [
            ['url', 'pug.sh/pricing?utm_source=newsletter'],
            ['section', 'plans'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('stops at ten rows, cutting Custom before any well-known field, and counts the rest', () => {
    const custom = {
      f: '6',
      e: '5',
      d: '4',
      c: '3',
      b: '2',
      a: '1',
      sku: 'AC-1',
      brand: 'Acme',
      category: 'shoes',
      quantity: 2,
      order_id: 'o1',
      currency: 'USD',
      amount: 49,
      product_id: 'p1',
    }

    expect(propertiesCard('purchase', custom, {})).toEqual({
      sections: [
        {
          title: 'Properties',
          rows: [
            ['amount', '49'],
            ['currency', 'USD'],
            ['product_id', 'p1'],
            ['order_id', 'o1'],
            ['quantity', '2'],
            ['category', 'shoes'],
            ['brand', 'Acme'],
            ['sku', 'AC-1'],
          ],
        },
        {
          title: 'Custom',
          rows: [
            ['a', '1'],
            ['b', '2'],
          ],
        },
      ],
      hidden: 4,
    })
  })

  it('has nothing to show for an event without properties of its own', () => {
    expect(propertiesCard('signup', {}, WEB_PAGE_VIEW)).toEqual({ sections: [], hidden: 0 })
  })
})

describe('originCard', () => {
  it('groups the System properties the row does not show into Page, Source and Other', () => {
    expect(originCard('page_view', WEB_PAGE_VIEW)).toEqual({
      sections: [
        {
          title: 'Page',
          rows: [
            ['url', 'pug.sh/pricing?utm_source=newsletter'],
            ['pageTitle', 'Pricing'],
          ],
        },
        {
          title: 'Source',
          rows: [
            ['referrer', 'www.google.com'],
            ['channel', 'Email'],
            ['utmSource', 'newsletter'],
          ],
        },
        {
          title: 'Other',
          rows: [
            ['locale', 'English (United States)'],
            ['timezone', 'Asia/Kolkata'],
            ['screenSize', '1512x982'],
            ['sdkVersion', '0.1.0'],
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
          title: 'Other',
          rows: [
            ['screenHeight', '844'],
            ['screenWidth', '390'],
          ],
        },
      ],
      hidden: 0,
    })
  })

  it('keeps why a visit was flagged as automated, after the context Pug knows', () => {
    const auto = {
      $url: 'https://pug.sh/',
      $bot: 'true',
      $bot_score: '90',
      $bot_reason: 'datacenter',
      $locale: 'en-US',
    }

    expect(originCard('page_view', auto)).toEqual({
      sections: [
        { title: 'Page', rows: [['url', 'pug.sh']] },
        {
          title: 'Other',
          rows: [
            ['locale', 'English (United States)'],
            ['bot_reason', 'datacenter'],
            ['bot_score', '90'],
          ],
        },
      ],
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
      sections: [
        { title: 'Page', rows: [['url', 'pug.sh']] },
        { title: 'Other', rows: [['status_code', '200']] },
      ],
      hidden: 0,
    })
  })

  it('stops at ten rows and counts the rest', () => {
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
    }

    expect(originCard('page_view', auto)).toEqual({
      sections: [
        {
          title: 'Page',
          rows: [
            ['url', 'pug.sh'],
            ['pageTitle', 'Pug'],
          ],
        },
        {
          title: 'Source',
          rows: [
            ['referrer', 'news.ycombinator.com'],
            ['channel', 'Social'],
            ['utmSource', 'hn'],
            ['utmMedium', 'social'],
            ['utmCampaign', 'launch'],
            ['utmTerm', 'analytics'],
            ['utmContent', 'top'],
          ],
        },
        { title: 'Other', rows: [['locale', 'English (United States)']] },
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
