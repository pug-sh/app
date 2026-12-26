import { create } from '@bufbuild/protobuf'
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { trackFeature } from '@/analytics/pug'
import { AggregationType, InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { eventsAsked } from '@/test/events-asked'
import { PartLinksProvider } from './charts/part-links'
import { CountryMap } from './country-map'
import { MapKey } from './map-key'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { orgsRPCAtom: atom({}), projectsRPCAtom: atom({}) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: vi.fn(),
}))
vi.mock('@/components/activity-heatmap-map', async () => ({ default: (await import('@/test/heatmap')).Heatmap }))

const MAY = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-31T23:59:59.999Z') }
const SPEC = create(InsightQuerySpecSchema, {
  insightType: InsightType.MAP,
  map: { scope: { kind: 'signup' }, metric: AggregationType.TOTAL },
})
const COUNTRIES = [
  { iso: 'IN', count: 5 },
  { iso: 'US', count: 3 },
]
const INDIA = { events: ['signup'], filters: [['$country', 'IN']], range: MAY }

const renderLinked = (drawn: ReactNode, spec: typeof SPEC | undefined = SPEC) =>
  render(
    <PartLinksProvider spec={spec} range={MAY}>
      {drawn}
    </PartLinksProvider>,
  )
const map = <CountryMap countries={COUNTRIES} loading={false} error={null} retry={() => {}} />
const key = <MapKey countries={COUNTRIES} />
const link = () => screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'See events' })

beforeEach(() => vi.mocked(trackFeature).mockClear())

describe("a country's events", () => {
  it('open from the map, under the name of the country, which keeps its outline until the menu closes', async () => {
    renderLinked(map)
    const india = await screen.findByRole('button', { name: 'IN' })
    const outlined = () =>
      screen.getAllByRole('button', { hidden: true }).map(each => each.getAttribute('aria-pressed'))
    expect(outlined()).toEqual(['false', 'false'])
    fireEvent.click(india)
    expect(screen.getByRole('menu', { name: 'India' }).textContent).toBe('IndiaSee events')
    expect(eventsAsked(link())).toEqual(INDIA)
    expect(outlined()).toEqual(['true', 'false'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(outlined()).toEqual(['false', 'false'])
  })

  // The one way to them without a pointer.
  it('open from the key beside it', () => {
    renderLinked(key)
    fireEvent.keyDown(screen.getByRole('button', { name: /India/ }), { key: 'Enter' })
    expect(screen.getByRole('menu', { name: 'India' })).toBeTruthy()
    expect(eventsAsked(link())).toEqual(INDIA)
  })

  it('count their use, and tell nothing of the country', async () => {
    renderLinked(map)
    fireEvent.click(await screen.findByRole('button', { name: 'US' }))
    fireEvent.click(link())
    expect(vi.mocked(trackFeature).mock.calls).toEqual([
      [{ featureId: 'chart.see_events', featureName: 'See events' }, { openedFrom: 'country' }],
    ])
    window.history.replaceState(null, '', '/')
  })

  it.each([
    ['the map', map, 'IN'],
    ['the key', key, 'India'],
  ])('are missing from %s where there is no page to open, as on a shared dashboard', async (_name, drawn, india) => {
    renderLinked(drawn, create(InsightQuerySpecSchema, {}))
    expect(await screen.findByText(india)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
