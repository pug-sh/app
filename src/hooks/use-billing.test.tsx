import { create } from '@bufbuild/protobuf'
import { act, render } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetBillingStatusResponseSchema } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'

const { getBillingStatus, getUsage } = vi.hoisted(() => ({ getBillingStatus: vi.fn(), getUsage: vi.fn() }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { billingRPCAtom: atom({ getBillingStatus }), usageRPCAtom: atom({ getUsage }) }
})

const { billingAtom } = await import('@/data/billing.atoms')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const { useBilling } = await import('./use-billing')

const Surface = () => {
  useBilling()
  return null
}

// Two, as every page has: the sidebar meter and the usage banner.
const mountSurfaces = async () => {
  const store = createStore()
  store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'A' }))
  render(
    <Provider store={store}>
      <Surface />
      <Surface />
    </Provider>,
  )
  await vi.waitFor(() => expect(store.get(billingAtom).loaded).toBe(true))
}

const setVisibility = async (state: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  getBillingStatus.mockResolvedValue(create(GetBillingStatusResponseSchema, { billingEnabled: true }))
  getUsage.mockResolvedValue(create(GetUsageResponseSchema, { usedEvents: 1n, counted: true }))
})

afterEach(() => {
  vi.useRealTimers()
})

it('leaves a return to the tab within two minutes to the cache', async () => {
  await mountSurfaces()
  await setVisibility('hidden')
  vi.setSystemTime(Date.now() + 119_000)
  await setVisibility('visible')

  expect(getBillingStatus).toHaveBeenCalledTimes(1)
  expect(getUsage).toHaveBeenCalledTimes(1)
})

it('asks once, not once per surface, on a return to the tab after two minutes', async () => {
  await mountSurfaces()
  await setVisibility('hidden')
  vi.setSystemTime(Date.now() + 121_000)
  await setVisibility('visible')

  expect(getBillingStatus).toHaveBeenCalledTimes(2)
  expect(getUsage).toHaveBeenCalledTimes(2)
})

it('asks nothing on a window focus or on leaving the tab, however old the cache', async () => {
  await mountSurfaces()
  vi.setSystemTime(Date.now() + 121_000)
  await act(async () => {
    window.dispatchEvent(new Event('focus'))
  })
  await setVisibility('hidden')

  expect(getBillingStatus).toHaveBeenCalledTimes(1)
})
