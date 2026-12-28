import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { AlertKind, GetSubscriptionResponseSchema } from '@/api/genproto/dashboard/alerts/v1/alerts_pb'
import { GetBillingStatusResponseSchema } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage, unmarkedTexts } from '@/test/test-language'

const { getBillingStatus, getSubscription, getUsage } = vi.hoisted(() => ({
  getBillingStatus: vi.fn(),
  getSubscription: vi.fn(),
  getUsage: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    alertsRPCAtom: atom({ getSubscription }),
    billingRPCAtom: atom({ getBillingStatus }),
    usageRPCAtom: atom({ getUsage }),
  }
})

const { alertSubscriptionAtom } = await import('@/data/alerts.atoms')
const { billingAtom } = await import('@/data/billing.atoms')
const { activeOrgAtom, activeProjectAtom } = await import('@/data/workspace.atoms')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const SettingsLayout = (await import('./settings-layout')).default

const mount = (tab: string, role = OrgRole.ADMIN, store = createStore()) => {
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'A', role }))
  store.set(activeProjectAtom, create(ProjectSchema, { id: 'p1', displayName: 'P' }))
  const { hook } = memoryLocation({ path: `/p/p1/settings/${tab}` })
  render(
    <Provider store={store}>
      <Router hook={hook}>
        <Route path="/p/:projectId/settings/*?">
          <SettingsLayout>body</SettingsLayout>
        </Route>
      </Router>
    </Provider>,
  )
  return store
}

// The label is the same while the answer is still coming, so a test of what the answer did waits for it.
const settled = (store: ReturnType<typeof mount>) => waitFor(() => expect(store.get(billingAtom).loaded).toBe(true))

const tabs = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .map(tab => tab.textContent)

beforeEach(() => {
  vi.clearAllMocks()
  getBillingStatus.mockResolvedValue(create(GetBillingStatusResponseSchema, { billingEnabled: true }))
  getUsage.mockResolvedValue(create(GetUsageResponseSchema, { usedEvents: 1n, counted: true }))
  getSubscription.mockResolvedValue(create(GetSubscriptionResponseSchema, { subscribed: true }))
})

// A chart in it is printed by the column's width (lib/print-width.ts). By the page's, it would shrink for nothing.
it('marks its column as what fits the paper', async () => {
  await settled(mount('billing'))
  expect(screen.getByText('body').closest('[data-fits-paper]')).not.toBeNull()
})

describe('the tabs', () => {
  it.each([
    ['an admin', OrgRole.ADMIN],
    ['a member', OrgRole.MEMBER],
    ['a viewer', OrgRole.VIEWER],
  ])('go from the project outward, the same for %s', async (_, role) => {
    await settled(mount('project', role))
    expect(tabs()).toEqual(['Project', 'Tracking health', 'Organization', 'Usage & billing', 'Account', 'Appearance'])
  })

  it('mark the one being viewed', async () => {
    await settled(mount('organization'))
    expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Organization')
  })

  it('say what the one being viewed is for', async () => {
    await settled(mount('tracking-health'))
    expect(screen.getByText('Problems in the events this project sends')).toBeTruthy()
  })

  it('mark their own text', async () => {
    speakTestLanguage()
    await settled(mount('notifications'))
    expect(tabs()).toHaveLength(7)
    // The page inside them.
    expect(unmarkedTexts()).toEqual(['body'])
  })

  // They run past a phone's edge, and a tab opened from a link can be the one that does.
  it('scroll the one being viewed into sight, once', async () => {
    const shown: (string | null)[] = []
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      shown.push(this.textContent)
    })
    await settled(mount('appearance'))
    expect(shown).toEqual(['Appearance'])
  })
})

describe('the usage tab', () => {
  it('names billing only where the deployment bills', async () => {
    getBillingStatus.mockResolvedValue(create(GetBillingStatusResponseSchema, { billingEnabled: false }))
    await settled(mount('project'))
    expect(tabs()[3]).toBe('Usage')
  })

  it('names no billing where there is no billing service', async () => {
    getBillingStatus.mockRejectedValue(new ConnectError('nope', Code.Unimplemented))
    await settled(mount('project'))
    expect(tabs()[3]).toBe('Usage')
  })

  // The plan is still behind it, with the error and a retry.
  it('keeps the name when the status could not be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getBillingStatus.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await settled(mount('project'))
    expect(tabs()[3]).toBe('Usage & billing')
  })
})

describe('the notifications tab', () => {
  const sent = create(GetSubscriptionResponseSchema, { subscribed: true, deliveryEnabled: true })
  const answered = (store: ReturnType<typeof mount>) =>
    waitFor(() => expect(store.get(alertSubscriptionAtom)).not.toBeNull())

  it.each([
    ['an admin', OrgRole.ADMIN],
    ['a member', OrgRole.MEMBER],
    ['a viewer', OrgRole.VIEWER],
  ])('comes last, for %s too, where the server sends alert emails', async (_, role) => {
    getSubscription.mockResolvedValue(sent)
    const store = mount('project', role)
    await settled(store)
    await answered(store)
    expect(tabs().slice(-2)).toEqual(['Appearance', 'Notifications'])
  })

  it('comes last where the server sends only the surge email', async () => {
    getSubscription.mockResolvedValue(
      create(GetSubscriptionResponseSchema, {
        subscriptions: [
          { kind: AlertKind.TRAFFIC_GAP, subscribed: true, deliveryEnabled: false },
          { kind: AlertKind.TRAFFIC_SOURCE, subscribed: true, deliveryEnabled: true },
        ],
      }),
    )
    await answered(mount('project'))
    expect(tabs().at(-1)).toBe('Notifications')
  })

  it("isn't there where the server sends none", async () => {
    await answered(mount('project'))
    expect(tabs()).not.toContain('Notifications')
  })

  it("isn't there when the server couldn't say", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getSubscription.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    await answered(mount('project'))
    expect(tabs()).not.toContain('Notifications')
  })

  // The unsubscribe page links to it, and without its tab the layout would mark Project as the open one.
  it('is there while it is the open one, whatever the answer', async () => {
    const store = mount('notifications')
    const open = () => screen.getByRole('link', { current: 'page' }).textContent
    expect(open()).toBe('Notifications')
    await answered(store)
    expect(open()).toBe('Notifications')
  })

  it('is there from the first moment of a later visit', async () => {
    getSubscription.mockResolvedValueOnce(sent).mockReturnValue(new Promise(() => {}))
    const store = mount('project')
    await answered(store)
    cleanup()

    mount('project', OrgRole.ADMIN, store)
    expect(tabs()).toContain('Notifications')
  })
})
