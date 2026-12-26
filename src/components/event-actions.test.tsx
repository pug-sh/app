import { create, type MessageInitShape } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'jotai'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type EventFilter, EventFilterSchema } from '@/api/genproto/common/v1/filters_pb'
import { OrgRole } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ActivityEventSchema } from '@/api/genproto/shared/activity/v1/activity_pb'
import { readGivenEvent } from '@/lib/goal-link'
import { buttonEvent, pageEvent, plainEvent, screenEvent } from '@/test/goal-events'
import { answer, CALL, goal, have, held, inAcme, PRICING } from '@/test/goals'
import { goalsRPC, trackFeature } from '@/test/goals-rpc'
import { EventActions } from './event-actions'

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  const { goalsRPC, insightsRPC } = await import('@/test/goals-rpc')
  const { rpc } = await import('@/test/annotations-rpc')
  return { goalsRPCAtom: atom(goalsRPC), insightsRPCAtom: atom(insightsRPC), annotationsRPCAtom: atom(rpc) }
})
vi.mock('@/analytics/pug', async importOriginal => ({
  ...(await importOriginal<typeof import('@/analytics/pug')>()),
  trackFeature: (await import('@/test/goals-rpc')).trackFeature,
}))

type Listed = MessageInitShape<typeof ActivityEventSchema>
const BOOKED: Listed = { eventId: 'e1', kind: 'click', distinctId: 'ada', customProperties: { text: 'Book a call' } }

type Place = ComponentProps<typeof EventActions>['place']
const show = (event: Listed, place: Place = 'events', role?: OrgRole) =>
  act(async () =>
    render(
      <Provider store={inAcme(role)}>
        <EventActions event={create(ActivityEventSchema, event)} range={undefined} includeBots={false} place={place} />
      </Provider>,
    ),
  )
const link = (name: string) => screen.getByRole<HTMLAnchorElement>('link', { name })

beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState(null, '', '/p/p1/events')
  have(PRICING)
})

describe('Set as goal', () => {
  it.each<[string, Listed, EventFilter]>([
    ['a page', { kind: 'page_view', autoProperties: { $pathname: '/docs/' } }, pageEvent('/docs', '/docs/')],
    ['a button', BOOKED, buttonEvent('Book a call')],
    ['a screen', { kind: 'screen_view', customProperties: { screenName: 'Checkout' } }, screenEvent('Checkout')],
    ['anything else', { kind: 'tour_booked' }, create(EventFilterSchema, { kind: 'tour_booked' })],
  ])('opens the form of a new goal with %s in it', async (_, event, set) => {
    await show(event)

    const { pathname, search, hash } = new URL(link('Set as goal').href)

    expect(pathname + search).toBe('/p/p1/goals')
    const given = readGivenEvent(hash)
    expect(given && plainEvent(given)).toEqual(plainEvent(set))
  })

  it("keeps its room until the project's goals are known", async () => {
    const { call, land } = held()
    goalsRPC.list.mockReturnValue(call)
    await show(BOOKED)
    expect(screen.getByText('Set as goal').closest('.invisible')).toBeTruthy()

    await land(answer([]))

    expect(link('Set as goal')).toBeTruthy()
  })

  it.each<Place>(['events', 'profile', 'session'])('counts its use, and says nothing of the event: %s', async place => {
    await show(BOOKED, place)
    fireEvent.click(link('Set as goal'))
    expect(trackFeature.mock.calls).toEqual([
      [{ featureId: `${place}.set_goal`, featureName: 'Set an event as a goal' }],
    ])
  })
})

// Neither a goal nor an idea counts bots, and one on any page is about something other than the one that is open.
it.each<[string, Listed]>([
  ["a bot's event", { ...BOOKED, autoProperties: { $bot: 'true' } }],
  ['a page with an email address in it', { kind: 'page_view', autoProperties: { $pathname: '/ana@example.com' } }],
  ['a button without a text', { kind: 'click' }],
  ['a screen without a name', { kind: 'screen_view' }],
])('none of them is there for %s', async (_, event) => {
  for (const goals of [[], [CALL, goal({ id: 'g5', event: { kind: event.kind } })]]) {
    have(...goals)
    const { unmount } = await show(event)
    expect(link('Chart it')).toBeTruthy()
    expect(screen.queryByText(/^(Set as goal|See goal|Test this)$/)).toBeNull()
    unmount()
  }
  expect(goalsRPC.list).not.toHaveBeenCalled()
})

describe('See goal', () => {
  beforeEach(() => {
    have(PRICING, CALL)
  })

  it('is there instead for what is a goal already', async () => {
    await show(BOOKED)
    const { pathname, search } = new URL(link('See goal').href)
    expect(pathname + search).toBe('/p/p1/goals?open=g2')
    expect(screen.queryByText('Set as goal')).toBeNull()
  })

  it('counts its use, and says nothing of the goal', async () => {
    await show(BOOKED)
    fireEvent.click(link('See goal'))
    expect(trackFeature.mock.calls).toEqual([[{ featureId: 'events.see_goal', featureName: "See an event's goal" }]])
  })
})

describe('Test this', () => {
  it.each<[string, Listed, EventFilter]>([
    ['a page', { kind: 'page_view', autoProperties: { $pathname: '/docs/' } }, pageEvent('/docs', '/docs/')],
    ['a button', BOOKED, buttonEvent('Book a call')],
    ['anything else', { kind: 'tour_booked' }, create(EventFilterSchema, { kind: 'tour_booked' })],
  ])('opens the sentence of a new idea with %s in it', async (_, event, idea) => {
    await show(event)

    const { pathname, search, hash } = new URL(link('Test this').href)

    expect(pathname + search).toBe('/p/p1/ideas')
    const given = readGivenEvent(hash)
    expect(given && plainEvent(given)).toEqual(plainEvent(idea))
  })

  // A goal can be tested too, say on whether those who reach it come back.
  it('stands beside the goal that the event is already', async () => {
    have(PRICING, CALL)
    await show(BOOKED)
    expect(screen.getAllByRole('link').map(({ textContent }) => textContent)).toEqual([
      'Chart it',
      'Who did this',
      'See goal',
      'Test this',
    ])
  })

  it.each<[string, Listed, OrgRole | undefined]>([
    ['for a viewer, who can write none', BOOKED, OrgRole.VIEWER],
    ['for what only bots do', { kind: 'crawler_request' }, undefined],
  ])('is not there %s', async (_, event, role) => {
    await show(event, 'events', role)
    expect(screen.queryByText('Test this')).toBeNull()
  })

  it.each<Place>(['events', 'profile', 'session'])('counts its use, and says nothing of the event: %s', async place => {
    await show(BOOKED, place)
    fireEvent.click(link('Test this'))
    expect(trackFeature.mock.calls).toEqual([[{ featureId: `${place}.test_event`, featureName: 'Test an event' }]])
  })
})
