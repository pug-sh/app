import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { render, screen, waitFor, within } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { GetBillingStatusResponseSchema } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { jwtFor } from '@/test/jwt'

const { getBillingStatus, getUsage } = vi.hoisted(() => ({ getBillingStatus: vi.fn(), getUsage: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { billingRPCAtom: atom({ getBillingStatus }), usageRPCAtom: atom({ getUsage }) }
})

const { billingAtom } = await import('@/data/billing.atoms')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const { jwtAtom } = await import('@/auth/jwt.atoms')
const SettingsLayout = (await import('./settings-layout')).default

const mount = (tab: string, role = OrgRole.ADMIN) => {
  const store = createStore()
  store.set(jwtAtom, jwtFor('cust-1'))
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'A', role }))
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
