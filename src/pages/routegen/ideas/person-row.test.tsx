import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { cleanup, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { describe, expect, it } from 'vitest'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { type EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import type { ArrivalSchema, JourneySchema } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { ProfileSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { pageEvent } from '@/test/goal-events'
import { CALL, inAcme, PRICING } from '@/test/goals'
import { idea, journey, person } from '@/test/ideas'
import { PersonRow } from './person-row'

type Init = MessageInitShape<typeof JourneySchema>

// What a row says: who it is, what stands beside that, and the things they did.
const read = (init: Init, named: Parameters<typeof PersonRow>[0]['named'] = []) => {
  cleanup()
  render(
    <Provider store={inAcme()}>
      <ul>
        <PersonRow journey={journey({ profile: person('p7'), ...init })} named={named} />
      </ul>
    </Provider>,
  )
  const who = screen.getByRole('link')
  const [row, ...things] = screen.getAllByRole('listitem')
  return { who, row, beside: who.nextElementSibling?.textContent, things: things.map(each => each.textContent) }
}
const own = (element: Element) =>
  [element, ...element.querySelectorAll('*')].filter(each => each.getAttribute('translate') === 'no')

describe('who somebody is', () => {
  const whoIs = (profile: Init['profile']) => {
    const { who } = read({ profile })
    return [who.textContent, own(who).map(({ textContent }) => textContent)]
  }

  it('says what they are called', () => {
    const [name, email] = ['Mira Lund', 'mira@example.com']
    expect(whoIs(person('p7', { name, email }, { city: 'Pune' }))).toEqual([name, [name]])
    expect(whoIs(person('p7', { email }, { city: 'Pune' }))).toEqual([email, [email]])
  })

  it('says where they are from where nobody knows their name', () => {
    expect(whoIs(person('p7', {}, { city: 'Pune', country: 'IN' }))).toEqual(['A visitor from Pune', ['Pune']])
    expect(whoIs(person('p7', {}, { country: 'IN' }))[0]).toBe('A visitor from India')
  })

  it('has their id where there is nothing else', () => {
    expect(whoIs(person('p7'))).toEqual(['p7', ['p7']])
    expect(whoIs(create(ProfileSchema, { id: 'p7', externalId: 'user-7' }))[0]).toBe('user-7')
  })
})

describe('beside the name', () => {
  it('says on how many days they came back', () => {
    expect(read({ returnDayCount: 4 }).beside).toBe('came back on 4 days')
    expect(read({ returnDayCount: 1 }).beside).toBe('came back on 1 day')
  })

  it.each([
    [20, 'got there within a minute'],
    [60, 'got there after 1 minute'],
    [22 * 60 + 50, 'got there after 22 minutes'],
    [65 * 60, 'got there after 1 hour'],
    [3 * 60 * 60, 'got there after 3 hours'],
  ])('says how soon they did an event, here after %s seconds', (seconds, says) => {
    const start = new Date('2026-09-10T09:00:00Z')
    const startTime = timestampFromDate(start)
    const outcomeTime = timestampFromDate(new Date(start.getTime() + seconds * 1000))
    expect(read({ startTime, outcomeTime }).beside).toBe(says)
  })

  it('says nothing that it does not know', () => {
    expect(read({}).beside).toBeUndefined()
    expect(read({ outcomeTime: timestampFromDate(new Date('2026-09-10T09:00:00Z')) }).beside).toBeUndefined()
  })
})

describe('how they came', () => {
  it.each<[string, MessageInitShape<typeof ArrivalSchema>, string[]]>([
    [
      'a campaign',
      { channel: 'Email', utmSource: 'newsletter', utmCampaign: 'spring_sale' },
      ['Came through the campaign “spring_sale”'],
    ],
    ['a campaign of no channel', { channel: 'Unassigned', utmCampaign: 'qr' }, ['Came through the campaign “qr”']],
    [
      'a source',
      { channel: 'Email', utmSource: 'newsletter', referrerDomain: 'mail.example.com' },
      ['Came from newsletter'],
    ],
    ['a site', { channel: 'Organic Search', referrerDomain: 'google.com' }, ['Came from google.com']],
    ['a channel', { channel: 'Paid Search' }, ['Came through Paid Search']],
    // Typed in, or nobody knows. Neither says anything.
    ['no site at all', { channel: 'Direct' }, []],
    ['a channel without a name', { channel: 'Unassigned' }, []],
    ['nothing', {}, []],
  ])('has words for %s', (_, arrival, says) => {
    const { row, things } = read({ arrival })
    expect(things).toEqual(says)
    const [name] = own(row).slice(-1)
    if (says.length > 0) expect(says[0]).toContain(name.textContent)
  })
})

describe('what they did', () => {
  type Event = MessageInitShape<typeof EventFilterSchema>
  const searched = (value: string): Event => ({
    kind: 'search',
    filters: [{ property: 'query', source: PropertySource.CUSTOM, operator: FilterOperator.EQUALS, value }],
  })

  it('has each thing by its name, and how many times where that was more than once', () => {
    const steps = [
      { event: searched('harness'), count: 2 },
      { event: { kind: 'product_viewed' }, count: 6 },
      { event: { kind: 'theme_changed' }, count: 1 },
      { event: pageEvent('/sizes', '/sizes/'), count: 1 },
    ]
    const { row, things } = read({ arrival: { referrerDomain: 'google.com' }, steps })
    expect(things).toEqual([
      'Came from google.com',
      'Search for “harness”, 2 times',
      'Look at a product, 6 times',
      'Theme changed',
      'Open /sizes',
    ])
    expect(own(row).map(({ textContent }) => textContent)).toEqual([
      'p7',
      'google.com',
      'harness',
      'Theme changed',
      '/sizes',
    ])
  })

  it('has the name that somebody gave it', () => {
    const named = [idea({ displayName: 'Read the prices', event: PRICING.event }), PRICING, CALL]
    const steps = [
      { event: PRICING.event, count: 3 },
      { event: CALL.event, count: 1 },
    ]
    expect(read({ steps }, named).things).toEqual(['Read the prices, 3 times', 'Call us'])
    // An idea nobody has named yet leaves it to the goal.
    const unnamed = [idea({ event: PRICING.event }), PRICING]
    expect(read({ steps }, unnamed).things[0]).toBe('Pricing, 3 times')
  })
})

describe('where it leads', () => {
  const leadsTo = (init: Init) => read(init).who.getAttribute('href')

  it('is that first visit, step by step', () => {
    expect(leadsTo({ profile: person('p/7'), sessionId: 's 1' })).toBe('/p/p1/profiles/p%2F7/sessions/s%201/journey')
  })

  it('is the person where nobody knows which visit it was', () => {
    expect(leadsTo({ profile: person('p/7') })).toBe('/p/p1/profiles/p%2F7')
  })
})
