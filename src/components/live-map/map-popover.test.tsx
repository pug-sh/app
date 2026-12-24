import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { MapUnavailable } from '@/components/map-unavailable'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'
import { ClusterPopover, VisitorPopover } from './map-popover'
import { ClusterView, MarkerView } from './marker-views'
import { buildGroups, type ClusterMapMarker, groupsToEntries, type VisitorMapMarker } from './markers'

const marker = (distinctId: string): VisitorMapMarker => ({
  distinctId,
  identity: { label: distinctId, isFallback: true },
  iso: 'IN',
  page: '/pricing',
  kind: 'page_view',
  detail: '/pricing',
  device: '',
  lat: 0,
  lng: 0,
  offsetLat: 0,
  offsetLng: 0,
})

const profileHref = (distinctId: string) => `/p/p1/profiles/${distinctId}`
const sessionHref = (distinctId: string, sessionId: string) => `/p/p1/profiles/${distinctId}/sessions/${sessionId}`

// Through the real marker builder, so the link targets are the ones the map would hand the popover.
const live = ({
  kind = 'click',
  url,
  sessionId = '',
  custom,
}: {
  kind?: string
  url?: string
  sessionId?: string
  custom?: Record<string, string>
}) => {
  const event = create(ActivityEventSchema, {
    distinctId: 'user_42',
    kind,
    sessionId,
    autoProperties: { $country: 'IN', ...(url && { $url: url }) },
    customProperties: custom,
  })
  const [entry] = groupsToEntries(buildGroups([event]))
  if (entry?.type !== 'visitor') throw new Error('expected a visitor marker')
  return entry
}

const journey = (count: number) =>
  Array.from({ length: count }, () => create(ActivityEventSchema, { distinctId: 'user_42', kind: 'page_view' }))

describe('visitor popover footer', () => {
  it('links a cookieless visitor to its visitor page', () => {
    render(<VisitorPopover marker={marker('cookieless-9f21c0de')} journey={[]} profileHref={profileHref} />)
    const link = screen.getByText('View visitor →').closest('a')
    expect(link?.getAttribute('href')).toBe('/p/p1/profiles/cookieless-9f21c0de')
  })

  it('links anyone else to their profile', () => {
    render(<VisitorPopover marker={marker('user_42')} journey={[]} profileHref={profileHref} />)
    expect(screen.getByText('View profile →').closest('a')?.getAttribute('href')).toBe('/p/p1/profiles/user_42')
  })
})

describe('visitor popover links', () => {
  it('links who the visitor is to their profile', () => {
    render(<VisitorPopover marker={marker('user_42')} journey={[]} profileHref={profileHref} />)
    expect(screen.getByText('user_42').closest('a')?.getAttribute('href')).toBe('/p/p1/profiles/user_42')
  })

  // A query string can carry a one-time token (a magic link, a password reset): following it from the
  // dashboard would spend the visitor's. The link goes where the line says, and no further.
  it('opens the page in a new tab, without its query string or fragment', () => {
    render(
      <VisitorPopover marker={live({ url: 'https://shop.example/checkout/pay?token=s3cret#card' })} journey={[]} />,
    )
    const link = screen.getByText('/checkout/pay').closest('a')
    expect(link?.getAttribute('href')).toBe('https://shop.example/checkout/pay')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noreferrer')
  })

  it('links the page line when the headline names something else', () => {
    render(
      <VisitorPopover
        marker={live({ kind: 'search', url: 'https://shop.example/search', custom: { query: 'socks' } })}
        journey={[]}
      />,
    )
    expect(screen.getByText('“socks”').closest('a')).toBeNull()
    expect(screen.getByText('/search').closest('a')?.getAttribute('href')).toBe('https://shop.example/search')
  })

  // The value is the visitor's to set, and an href is executable: only a web page gets one.
  it.each(['javascript:alert(1)', 'MainActivity'])('leaves %s unlinked', url => {
    render(<VisitorPopover marker={live({ url })} journey={[]} />)
    expect(screen.getByText(url).closest('a')).toBeNull()
  })

  it('links the event count to the session they are in', () => {
    render(<VisitorPopover marker={live({ sessionId: 's_1' })} journey={journey(3)} sessionHref={sessionHref} />)
    expect(screen.getByText('3 events').closest('a')?.getAttribute('href')).toBe('/p/p1/profiles/user_42/sessions/s_1')
  })

  it('leaves the event count unlinked for an event with no session', () => {
    render(<VisitorPopover marker={live({})} journey={journey(3)} sessionHref={sessionHref} />)
    expect(screen.getByText('3 events').closest('a')).toBeNull()
  })
})

// Live's own test draws no map, so the texts of its markers and popovers are checked here.
it('marks the map’s own text', () => {
  speakTestLanguage()
  const visit = (kind: string, minutesAgo: number) =>
    create(ActivityEventSchema, {
      distinctId: 'user_42',
      kind,
      occurTime: timestampFromDate(new Date(Date.now() - minutesAgo * 60_000)),
      autoProperties: {
        $country: 'IN',
        $region: 'Maharashtra',
        $city: 'Pune',
        $timezone: 'Asia/Kolkata',
        $url: 'https://shop.example/search',
        $referrerDomain: 'example.org',
        $browser: 'Firefox',
        $bot: 'true',
      },
      customProperties: { query: 'socks' },
    })
  const journey = [visit('search', 0), visit('page_view', 3)]
  const [visitor] = groupsToEntries(buildGroups(journey.slice(0, 1)))
  if (visitor?.type !== 'visitor') throw new Error('expected a visitor marker')
  const kinds = ['a', 'b', 'c', 'd', 'e'].map(name => ({ name: `kind_${name}`, count: 1 }))
  const cluster: ClusterMapMarker = {
    groupKey: 'IN',
    iso: 'IN',
    count: 5,
    topKind: 'kind_a',
    kinds,
    lat: 0,
    lng: 0,
  }

  render(
    <>
      <VisitorPopover marker={visitor} journey={journey} profileHref={profileHref} left />
      <VisitorPopover marker={{ ...visitor, browser: 'Nimbus' }} journey={[]} />
      <ClusterPopover cluster={{ ...cluster, region: 'Maharashtra' }} />
      <MarkerView marker={{ ...visitor, region: undefined }} selected={false} highlighted={false} />
      <ClusterView cluster={cluster} />
      <MapUnavailable />
    </>,
  )
  expect(unmarkedTexts()).toEqual([])
})
