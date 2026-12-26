import { create } from '@bufbuild/protobuf'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { Suspense } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import {
  ActivityEventSchema,
  GetActivityFeedResponseSchema,
  GetProfileStatsResponseSchema,
} from '@/api/genproto/shared/activity/v1/activity_pb'
import { GetResponseSchema } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { TooltipProvider } from '@/components/ui/tooltip'

const { getActivityFeed, getProfileStats, get, getByExternalId } = vi.hoisted(() => ({
  getActivityFeed: vi.fn(),
  getProfileStats: vi.fn(),
  get: vi.fn(),
  getByExternalId: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    activityRPCAtom: atom({ getActivityFeed, getProfileStats }),
    profilesRPCAtom: atom({ get, getByExternalId }),
    goalsRPCAtom: atom({ list: async () => ({ goals: [] }) }),
  }
})

vi.mock('@/data/workspace.atoms', async importOriginal => {
  const actual = await importOriginal<typeof import('@/data/workspace.atoms')>()
  const { atom } = await import('jotai')
  return {
    ...actual,
    activeProjectAtom: atom({ id: 'p1', displayName: 'Test' }),
    projectHeaderAtom: atom({ 'x-project-id': 'p1' }),
  }
})

const ProfileOverview = (await import('./index.page')).default

// A page view with what the web SDK sends about the page, so both of its cards have something to show.
const PAGE_VIEW = create(ActivityEventSchema, {
  eventId: 'e1',
  kind: 'page_view',
  distinctId: 'user_42',
  autoProperties: {
    $url: 'https://pug.sh/pricing',
    $pathname: '/pricing',
    $hostname: 'pug.sh',
    $pageTitle: 'Pricing',
    $locale: 'en-US',
  },
})

// More custom properties than a card lists, so its card ends in "+2 more".
const MANY = create(ActivityEventSchema, {
  eventId: 'e2',
  kind: 'checkout_custom',
  distinctId: 'user_42',
  customProperties: Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [`k${String(i).padStart(2, '0')}`, `v${i}`]),
  ),
})

beforeEach(() => {
  get.mockResolvedValue(create(GetResponseSchema, { profile: { id: 'prof_1' } }))
  getProfileStats.mockResolvedValue(create(GetProfileStatsResponseSchema, {}))
  getActivityFeed.mockResolvedValue(create(GetActivityFeedResponseSchema, { events: [PAGE_VIEW, MANY] }))
})

// A pointer arriving from outside the row enters the element and every ancestor, and a tooltip listens for that on
// its own trigger: mouseenter doesn't bubble, so firing it on the innermost element alone would reach no trigger.
// It then moves there, because Base UI's open delay is a rest delay, counted from the last move over the trigger.
const hover = (element: HTMLElement) => {
  for (let node: HTMLElement | null = element; node && node !== document.body; node = node.parentElement) {
    fireEvent.mouseEnter(node)
  }
  fireEvent.mouseMove(element)
}

// Awaited, or React never retries the page once the profile atom resolves.
const renderOverview = async () => {
  const { hook } = memoryLocation({ path: '/p/p1/profiles/user_42' })
  await act(async () => {
    render(
      <Provider store={createStore()}>
        <Router hook={hook}>
          <Route path="/p/:projectId/profiles/:profileId">
            <Suspense fallback={null}>
              <TooltipProvider>
                <ProfileOverview />
              </TooltipProvider>
            </Suspense>
          </Route>
        </Router>
      </Provider>,
    )
  })
}

describe("the profile overview's recent events", () => {
  it("opens a recent event's cards from the icon at the end of its row", async () => {
    await renderOverview()

    const [first] = await screen.findAllByRole('button', { name: 'Event details' })
    hover(first)

    expect(await screen.findByText('Pricing', undefined, { timeout: 2000 })).toBeTruthy()
  })

  it('opens a recent event on click, as the Events tab does', async () => {
    await renderOverview()

    fireEvent.click(await screen.findByText('page_view'))

    expect(screen.getByRole('button', { name: 'Copy raw JSON' })).toBeTruthy()
  })
})
