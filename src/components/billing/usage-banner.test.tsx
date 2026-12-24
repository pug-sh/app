import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { fireEvent, render, screen } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BillingStatus,
  GetBillingStatusResponseSchema,
  SubscriptionStatus,
} from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { formatDateTime } from '@/lib/timestamp'

const { getBillingStatus, getUsage } = vi.hoisted(() => ({ getBillingStatus: vi.fn(), getUsage: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { billingRPCAtom: atom({ getBillingStatus }), usageRPCAtom: atom({ getUsage }) }
})

vi.mock('@/analytics/pug', () => ({
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  initAnalytics: vi.fn(),
  analyticsEnabled: false,
}))

const { billingAtom } = await import('@/data/billing.atoms')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const { jwtFor } = await import('@/test/jwt')
const { isDemoSessionAtom } = await import('@/auth/demo')
const UsageBanner = (await import('./usage-banner')).default

type StatusFields = NonNullable<Parameters<typeof create<typeof GetBillingStatusResponseSchema>>[1]>

const status = (extra: StatusFields = {}) =>
  create(GetBillingStatusResponseSchema, {
    billingEnabled: true,
    status: BillingStatus.FREE,
    includedEvents: 500_000n,
    periodEnd: timestampFromDate(new Date('2026-07-10T00:00:00Z')),
    ...extra,
  } as StatusFields)

const renderBanner = (role = OrgRole.ADMIN, customerId = 'cust-1') => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A', role }))
  // Dismissals are stamped with the customer, so they never carry across sign-ins.
  store.set(jwtAtom, jwtFor(customerId))
  const view = render(
    <Provider store={store}>
      <UsageBanner />
    </Provider>,
  )
  return { ...view, store }
}

// Every "stays quiet" assertion needs the answer to have LANDED. Waiting on the call alone passes
// while the response is in flight, which cannot tell a working guard from a missing one.
const settled = async (store: ReturnType<typeof createStore>) => {
  await vi.waitFor(() => expect(store.get(billingAtom).loaded).toBe(true))
}

const used = (n: number) => create(GetUsageResponseSchema, { usedEvents: BigInt(n), counted: true })

beforeEach(() => {
  vi.clearAllMocks()
  getBillingStatus.mockResolvedValue(status())
  getUsage.mockResolvedValue(used(10_000))
})

// A live subscription: the card can fail, and usage past the allowance is billed rather than warned.
const subscribed = (extra: StatusFields = {}) =>
  status({ status: BillingStatus.ACTIVE, subscriptionStatus: SubscriptionStatus.ACTIVE, ...extra })

describe('the free allowance banner', () => {
  it('says nothing well under the allowance', async () => {
    const { store } = renderBanner()
    await settled(store)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // It shows above every project's pages, so the count has to say it is the whole org's.
  it('warns near the allowance', async () => {
    getUsage.mockResolvedValue(used(460_000))
    renderBanner()
    expect((await screen.findByText(/^You've used/)).textContent).toBe(
      "You've used 92% of your 500,000 free events this period, across every project in Org A.",
    )
  })

  // Nothing is enforced, so "past your free events" alone reads as an outage they are already having.
  it('says nothing is being dropped when over', async () => {
    getUsage.mockResolvedValue(used(600_000))
    renderBanner()
    expect((await screen.findByText(/^You're past/)).textContent).toBe(
      "You're past your 500,000 free events (600,000 so far this period, across every project in Org A). Nothing is being dropped.",
    )
  })

  // Proto enums are open: a status this build cannot place warns nobody rather than everybody.
  it.each([BillingStatus.UNSPECIFIED, 99 as BillingStatus])('stays quiet on a status it cannot place (%s)', async s => {
    getBillingStatus.mockResolvedValue(status({ status: s }))
    getUsage.mockResolvedValue(used(600_000))
    const { store } = renderBanner()
    await settled(store)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // A subscriber's usage past the allowance is billing working as sold, so the warning is for free orgs
  // only.
  it('says nothing to a subscriber past the allowance', async () => {
    getBillingStatus.mockResolvedValue(subscribed())
    getUsage.mockResolvedValue(used(600_000))
    const { store } = renderBanner()
    await settled(store)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // "Your payment failed" in a soft amber understates the only thing needing action.
  it('reports a failed payment in its own tone', async () => {
    getBillingStatus.mockResolvedValue(subscribed({ subscriptionStatus: SubscriptionStatus.PAST_DUE }))
    renderBanner()

    const message = await screen.findByText(/Your last payment failed/)
    expect(message.className).toContain('negative')
    expect(message.className).not.toContain('caution')
  })

  // The provider's own deadline, so whoever can fix the card knows how long they have.
  it('asks for the card by the end of the grace window', async () => {
    getBillingStatus.mockResolvedValue(
      subscribed({
        subscriptionStatus: SubscriptionStatus.PAST_DUE,
        gracePeriodEndsAt: timestampFromDate(new Date('2099-01-15T12:00:00Z')),
      }),
    )
    renderBanner()
    // Built, not written out: a local time, which east of UTC+11 is already the 16th.
    const by = formatDateTime(new Date('2099-01-15T12:00:00Z'))
    expect(
      await screen.findByText(`Your last payment failed. Update your payment method by ${by} to keep your plan.`),
    ).toBeTruthy()
  })

  // Served until the server sees whether the provider held or cancelled, and "by" a date already
  // gone asks for the impossible.
  it('drops a grace deadline that has passed', async () => {
    getBillingStatus.mockResolvedValue(
      subscribed({
        subscriptionStatus: SubscriptionStatus.PAST_DUE,
        gracePeriodEndsAt: timestampFromDate(new Date('2020-01-15T12:00:00Z')),
      }),
    )
    renderBanner()
    const message = await screen.findByText(/Your last payment failed/)
    expect(message.textContent).not.toContain(' by ')
  })

  // Billing off resolves FREE on the server. The allowance is added anyway, which the server never sends
  // with billing off, so the flag is the only thing left that can keep this quiet.
  it('stays quiet on a deployment with billing off', async () => {
    getBillingStatus.mockResolvedValue(
      create(GetBillingStatusResponseSchema, {
        billingEnabled: false,
        status: BillingStatus.FREE,
        includedEvents: 500_000n,
      }),
    )
    getUsage.mockResolvedValue(used(600_000))
    const { store } = renderBanner()
    await settled(store)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // The demo is a shared viewer of someone else's org, whose allowance is not the visitor's business.
  it('stays quiet in the demo', async () => {
    getUsage.mockResolvedValue(used(600_000))
    const store = createStore()
    store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A', role: OrgRole.VIEWER }))
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(isDemoSessionAtom, true)
    render(
      <Provider store={store}>
        <UsageBanner />
      </Provider>,
    )
    await vi.waitFor(() => expect(getBillingStatus).not.toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  it('stays dismissed for the rest of the period', async () => {
    getUsage.mockResolvedValue(used(460_000))
    const { unmount } = renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()

    unmount()
    const { store } = renderBanner()
    await settled(store)
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  })

  // One browser outlives one account: under an org key alone the second person to sign in inherits
  // the first's dismissal and never learns their card was declined.
  it('does not carry a dismissal across sign-ins', async () => {
    getUsage.mockResolvedValue(used(460_000))
    const { unmount } = renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    unmount()

    const { store } = renderBanner(OrgRole.ADMIN, 'cust-2')
    await settled(store)
    expect(await screen.findByRole('button', { name: 'Dismiss' })).toBeTruthy()
  })

  // Crossing to "over" is new information, so it earns a banner past the dismissed caution.
  it('comes back when the tone worsens', async () => {
    getUsage.mockResolvedValue(used(460_000))
    const { unmount } = renderBanner()
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    unmount()

    getUsage.mockResolvedValue(used(600_000))
    renderBanner()
    expect(await screen.findByText(/Nothing is being dropped/)).toBeTruthy()
  })
})
