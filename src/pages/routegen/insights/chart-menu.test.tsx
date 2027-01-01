import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type EventFilterSchema, FilterOperator } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { InsightQuerySpecSchema, InsightType } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ListResponseSchema } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'
import { readGivenEvent } from '@/lib/goal-link'
import { QUERY_LIMITS } from '@/lib/query-limits'
import { eventsAsked, manyFilters } from '@/test/events-asked'
import { buttonEvent, pageEvent, plainEvent } from '@/test/goal-events'
import { answer, CALL, have, held, inAcme, PRICING } from '@/test/goals'
import { goalsRPC, trackFeature } from '@/test/goals-rpc'
import { SIGNED_UP, SIGNED_UP_KIND } from '@/test/saved-events'
import { savedEventsRPC } from '@/test/saved-events-rpc'
import { ChartMenu } from './chart-menu'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  const { savedEventsRPC } = await import('@/test/saved-events-rpc')
  return {
    goalsRPCAtom: atom(goalsRPC),
    insightsRPCAtom: atom(insightsRPC),
    annotationsRPCAtom: atom(rpc),
    savedEventsRPCAtom: atom(savedEventsRPC),
  }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

type Event = MessageInitShape<typeof EventFilterSchema>
const CONTACT = pageEvent('/contact', '/contact/')
const BOOKED = buttonEvent('Book a call')
const where = (kind: string, property: string, value: string, operator = FilterOperator.EQUALS): Event => ({
  kind,
  filters: [{ property, operator, value }],
})
const MOST = QUERY_LIMITS.explorerFilters ?? 0
const WEEK = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-05-07T23:59:59.999Z') }

const show = (events: Event[], store = inAcme(), filters = 0) => {
  const spec = create(InsightQuerySpecSchema, {
    insightType: InsightType.TRENDS,
    events: events.map(event => ({ event })),
    ...manyFilters(filters),
  })
  render(
    <Provider store={store}>
      <ChartMenu spec={spec} range={WEEK} />
    </Provider>,
  )
}
const open = () => act(async () => fireEvent.click(screen.getByRole('button', { name: 'More actions' })))
const items = () => screen.getAllByRole('menuitem').map(({ textContent }) => textContent)
const item = (name: string) => screen.getByRole<HTMLAnchorElement>('menuitem', { name })

beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState(null, '', '/p/p1/insights')
  have(PRICING, CALL)
})

it.each([
  ['the events and the people', MOST, ['See events', 'See people', 'Set as goal', 'Test this']],
  ['the people alone for a filter too many for Events', MOST + 1, ['See people', 'Set as goal', 'Test this']],
])('leads to %s', async (_, filters, shown) => {
  show([{ kind: 'signup' }], inAcme(), filters)
  await open()
  expect(items()).toEqual(shown)
})

it.each([
  ['See events', 'chart.see_events'],
  ['See people', 'chart.see_people'],
])('counts a use of %s, and tells nothing of the chart', async (featureName, featureId) => {
  show([CONTACT])
  await open()
  fireEvent.click(item(featureName))
  expect(trackFeature.mock.calls).toEqual([[{ featureId, featureName }, { openedFrom: 'chart' }]])
})

it('leads to the events that a saved one counts, which can be no goal and no idea yet', async () => {
  savedEventsRPC.list.mockResolvedValue(create(ListResponseSchema, { savedEvents: [SIGNED_UP] }))
  show([{ kind: SIGNED_UP_KIND }])
  await act(async () => {})
  await open()
  expect(items()).toEqual(['See events'])
  expect(eventsAsked(item('See events')).events).toEqual(['page_view', 'account_created'])
})

describe('Set as goal', () => {
  it("opens the form of a new goal with the chart's event in it", async () => {
    show([CONTACT])
    await open()

    expect(items()).toEqual(['See events', 'See people', 'Set as goal', 'Test this'])
    const { pathname, search, hash } = new URL(item('Set as goal').href)
    expect(pathname + search).toBe('/p/p1/goals')
    const given = readGivenEvent(hash)
    expect(given && plainEvent(given)).toEqual(plainEvent(CONTACT))
  })

  // The names of the goals are one more request, which most visits to a chart have no use for.
  it('asks for the goals as the menu opens, and is out of reach until they are known', async () => {
    const { call, land } = held()
    goalsRPC.list.mockReturnValue(call)
    show([CONTACT])
    await act(async () => {})
    expect(goalsRPC.list).not.toHaveBeenCalled()

    await open()
    const waiting = item('Set as goal')
    expect(waiting.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(waiting)
    expect(window.location.pathname).toBe('/p/p1/insights')
    expect(trackFeature).not.toHaveBeenCalled()

    await land(answer([]))
    // The same element, or the keyboard would lose its place.
    expect(item('Set as goal')).toBe(waiting)
    expect(waiting.getAttribute('aria-disabled')).not.toBe('true')
  })

  it.each<[string, Event[], OrgRole, string[]]>([
    ['for a chart of several events', [CONTACT, BOOKED], OrgRole.MEMBER, ['See events']],
    ['for a viewer, who can set none', [CONTACT], OrgRole.VIEWER, ['See events', 'See people']],
    [
      'for a filter that would get lost on the way',
      [where('signup', 'plan', 'pro', 99 as FilterOperator)],
      OrgRole.MEMBER,
      ['See events', 'See people'],
    ],
  ])('is not there %s', async (_, events, role, others) => {
    show(events, inAcme(role))
    await open()
    expect(items()).toEqual(others)
  })

  it('counts its use, and says nothing of the event', async () => {
    show([CONTACT])
    await open()
    fireEvent.click(item('Set as goal'))
    expect(trackFeature.mock.calls).toEqual([
      [{ featureId: 'insights.set_goal', featureName: 'Set an event as a goal' }],
    ])
  })
})

describe('See goal', () => {
  it('is there instead for what is a goal already', async () => {
    show([BOOKED])
    await open()

    expect(items()).toEqual(['See events', 'See people', 'See goal', 'Test this'])
    const { pathname, search } = new URL(item('See goal').href)
    expect(pathname + search).toBe('/p/p1/goals?open=g2')
  })

  it('counts its use, and says nothing of the goal', async () => {
    show([BOOKED])
    await open()
    fireEvent.click(item('See goal'))
    expect(trackFeature.mock.calls).toEqual([[{ featureId: 'insights.see_goal', featureName: "See an event's goal" }]])
  })
})

describe('Test this', () => {
  it("opens the sentence of a new idea with the chart's event in it, without waiting for the goals", async () => {
    goalsRPC.list.mockReturnValue(held().call)
    show([CONTACT])
    await open()

    const { pathname, search, hash } = new URL(item('Test this').href)

    expect(pathname + search).toBe('/p/p1/ideas')
    const given = readGivenEvent(hash)
    expect(given && plainEvent(given)).toEqual(plainEvent(CONTACT))
  })

  it('counts its use, and says nothing of the event', async () => {
    show([CONTACT])
    await open()
    fireEvent.click(item('Test this'))
    expect(trackFeature.mock.calls).toEqual([[{ featureId: 'insights.test_event', featureName: 'Test an event' }]])
  })

  // Nearly everybody does one of them, so there would be nobody to compare with. A goal can count them all the same.
  it.each(['page_view', 'pageview', 'click', 'screen_view'])('is not there for every %s there is', async kind => {
    show([{ kind }])
    await open()
    expect(items()).toEqual(['See events', 'See people', 'Set as goal'])
  })

  it('is there for some of them, whichever page they were on', async () => {
    show([where('page_view', '$country', 'IN')])
    await open()
    expect(items()).toContain('Test this')
  })
})
