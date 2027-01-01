import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GetBillingStatusResponseSchema } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { GetUsageResponseSchema } from '@/api/genproto/dashboard/usage/v1/usage_pb'
import { jwtFor } from '@/test/jwt'

// The RPC atoms are faked, not the transport: a hand-held call is the only way to decide when a
// response resolves.
const { getBillingStatus, getUsage, confirmCheckout } = vi.hoisted(() => ({
  getBillingStatus: vi.fn(),
  getUsage: vi.fn(),
  confirmCheckout: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return { billingRPCAtom: atom({ getBillingStatus, confirmCheckout }), usageRPCAtom: atom({ getUsage }) }
})

const { jwtAtom } = await import('@/auth/jwt.atoms')
const { activeOrgAtom } = await import('@/data/workspace.atoms')
const {
  billingAtom,
  confirmCheckoutAtom,
  dismissedUsageBannerAtom,
  expireBillingAtom,
  loadBillingAtom,
  pollBillingAfterCheckoutAtom,
  resetBillingAtom,
} = await import('./billing.atoms')

const orgA = create(OrgSchema, { id: 'org-a', displayName: 'A' })
const orgB = create(OrgSchema, { id: 'org-b', displayName: 'B' })

const status = (slug: string) =>
  create(GetBillingStatusResponseSchema, { billingEnabled: true, plan: { slug, displayName: slug } })

const usage = (usedEvents: number, counted: boolean) =>
  create(GetUsageResponseSchema, { usedEvents: BigInt(usedEvents), counted })

const newStore = (org = orgA) => {
  const store = createStore()
  store.set(activeOrgAtom, org)
  return store
}

beforeEach(() => {
  vi.clearAllMocks()
  getBillingStatus.mockResolvedValue(status('growth'))
  getUsage.mockResolvedValue(usage(1_000, true))
})

describe('loadBillingAtom', () => {
  it('reports the plan and the counted total together', async () => {
    const store = newStore()
    await store.set(loadBillingAtom)

    const result = store.get(billingAtom)
    expect(result.loaded).toBe(true)
    expect(result.status?.plan?.slug).toBe('growth')
    expect(result.usedEvents).toBe(1_000)
  })

  // Unread, a just-rolled-over period reads as a real zero and renders "0 of 500,000" for an org
  // nobody has summed yet.
  it('has no total when the meter has not counted this period', async () => {
    getUsage.mockResolvedValue(usage(0, false))
    const store = newStore()
    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).usedEvents).toBeNull()
  })

  // The meter is the optional half: a usage failure must leave the plan and quota on screen.
  it('keeps the plan when the meter call fails', async () => {
    getUsage.mockRejectedValue(new Error('boom'))
    const store = newStore()
    await store.set(loadBillingAtom)

    const result = store.get(billingAtom)
    expect(result.status?.plan?.slug).toBe('growth')
    expect(result.usedEvents).toBeNull()
    expect(result.error).toBeNull()
  })

  // Meter, banner and settings tab can all mount in one commit.
  it('dedupes concurrent callers into one request', async () => {
    const store = newStore()
    await Promise.all([store.set(loadBillingAtom), store.set(loadBillingAtom), store.set(loadBillingAtom)])

    expect(getBillingStatus).toHaveBeenCalledTimes(1)
  })

  it('serves a fresh answer from cache and refetches when forced', async () => {
    const store = newStore()
    await store.set(loadBillingAtom)
    await store.set(loadBillingAtom)
    expect(getBillingStatus).toHaveBeenCalledTimes(1)

    await store.set(loadBillingAtom, { force: true })
    expect(getBillingStatus).toHaveBeenCalledTimes(2)
  })

  // A cached failure is not an answer, so the next caller still retries.
  it('retries after a failure without being forced', async () => {
    getBillingStatus.mockRejectedValueOnce(new Error('boom'))
    const store = newStore()
    await store.set(loadBillingAtom)
    expect(store.get(billingAtom).error).toBe('Failed to load billing')

    getBillingStatus.mockResolvedValue(status('scale'))
    await store.set(loadBillingAtom)
    expect(store.get(billingAtom).status?.plan?.slug).toBe('scale')
  })

  // Not even for the render between the switch and the new answer.
  it('reports nothing for an org it has not answered for', async () => {
    const store = newStore()
    await store.set(loadBillingAtom)
    expect(store.get(billingAtom).status?.plan?.slug).toBe('growth')

    store.set(activeOrgAtom, orgB)
    const result = store.get(billingAtom)
    expect(result.loaded).toBe(false)
    expect(result.status).toBeNull()
  })

  // Switching away and BACK is what the org check alone cannot catch: A is active again when A's
  // first answer lands, so only the request id stops it painting over the newer one.
  it('does not let a superseded request paint over a newer one', async () => {
    const store = newStore()
    let settleA!: (v: unknown) => void
    getBillingStatus.mockImplementationOnce(() => new Promise(res => (settleA = res)))

    const first = store.set(loadBillingAtom)

    store.set(activeOrgAtom, orgB)
    getBillingStatus.mockResolvedValue(status('scale'))
    await store.set(loadBillingAtom)

    store.set(activeOrgAtom, orgA)
    getBillingStatus.mockResolvedValue(status('enterprise'))
    await store.set(loadBillingAtom)

    settleA(status('growth'))
    await first

    expect(store.get(billingAtom).status?.plan?.slug).toBe('enterprise')
  })

  // A forced reload waits out the request in the air, and the org can move while it waits. The
  // second request would then take over the new org's slot and have its answer discarded.
  it('follows the org that is current by the time a queued reload runs', async () => {
    const store = newStore()
    let settle!: (v: unknown) => void
    getBillingStatus.mockImplementationOnce(() => new Promise(res => (settle = res)))

    const first = store.set(loadBillingAtom)
    const forced = store.set(loadBillingAtom, { force: true })

    store.set(activeOrgAtom, orgB)
    getBillingStatus.mockResolvedValue(status('enterprise'))
    settle(status('growth'))
    await first
    await forced

    expect(store.get(billingAtom).status?.plan?.slug).toBe('enterprise')
  })

  it('sequences a forced reload behind the request already in the air', async () => {
    const store = newStore()
    let settle!: (v: unknown) => void
    getBillingStatus.mockImplementationOnce(() => new Promise(res => (settle = res)))

    const first = store.set(loadBillingAtom)
    const forced = store.set(loadBillingAtom, { force: true })
    settle(status('growth'))
    await first
    await forced

    expect(getBillingStatus).toHaveBeenCalledTimes(2)
  })

  // The checkout poll and Try again can both force a reload while a load is out, and share the one queued.
  it('shares one queued reload among forced callers', async () => {
    const store = newStore()
    let settle!: (v: unknown) => void
    getBillingStatus.mockImplementationOnce(() => new Promise(res => (settle = res)))

    const first = store.set(loadBillingAtom)
    const forced = [1, 2, 3].map(() => store.set(loadBillingAtom, { force: true }))
    settle(status('growth'))
    await Promise.all([first, ...forced])

    expect(getBillingStatus).toHaveBeenCalledTimes(2)
  })

  it('refuses a negative total', async () => {
    getUsage.mockResolvedValue(usage(-5_000, true))
    const store = newStore()
    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).usedEvents).toBeNull()
  })

  // A meter we never reached has made no claim, so saying "not measured yet" for it is a lie.
  it('separates a meter that failed from one that has not counted', async () => {
    getUsage.mockRejectedValue(new Error('boom'))
    const store = newStore()
    await store.set(loadBillingAtom)

    const result = store.get(billingAtom)
    expect(result.usedEvents).toBeNull()
    expect(result.meterError).toBe(true)
    // The other half of the call, which must survive the meter failing.
    expect(result.status?.plan?.slug).toBe('growth')
    expect(result.error).toBeNull()
  })

  // Folded into not-counted, a negative total reads as the benign "Not measured yet" and nobody finds out.
  it('calls a negative total a meter failure, not an uncounted period', async () => {
    const store = newStore()
    getBillingStatus.mockResolvedValue(status('growth'))
    getUsage.mockResolvedValue(usage(-1, true))

    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).usedEvents).toBeNull()
    expect(store.get(billingAtom).meterError).toBe(true)
  })

  it('does not call a not-yet-counted period a meter failure', async () => {
    getUsage.mockResolvedValue(usage(0, false))
    const store = newStore()
    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).meterError).toBe(false)
  })

  // The past-due banner is the only notice that a card was declined.
  it('keeps the last known plan when a refresh fails', async () => {
    const store = newStore()
    await store.set(loadBillingAtom)

    getBillingStatus.mockRejectedValue(new Error('boom'))
    await store.set(loadBillingAtom, { force: true })

    const result = store.get(billingAtom)
    expect(result.error).toBeTruthy()
    expect(result.status?.plan?.slug).toBe('growth')
  })

  // No billing service here, so a retry can only fail the same way.
  it('marks a deployment with no billing service unsupported, and stops asking', async () => {
    getBillingStatus.mockRejectedValue(new ConnectError('nope', Code.Unimplemented))
    const store = newStore()
    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).unsupported).toBe(true)
    expect(getBillingStatus).toHaveBeenCalledTimes(1)

    await store.set(loadBillingAtom)
    expect(getBillingStatus).toHaveBeenCalledTimes(1)
  })

  // The contrast: an ordinary failure is not an answer, so the next caller retries.
  it('retries after an ordinary failure', async () => {
    getBillingStatus.mockRejectedValue(new ConnectError('down', Code.Unavailable))
    const store = newStore()
    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).unsupported).toBe(false)
    await store.set(loadBillingAtom)
    expect(getBillingStatus).toHaveBeenCalledTimes(2)
  })

  it('asks for nothing without an org', async () => {
    const store = createStore()
    await store.set(loadBillingAtom)
    expect(getBillingStatus).not.toHaveBeenCalled()
  })
})

describe('confirmCheckoutAtom', () => {
  // The whole point of asking the provider: without a true here every paying customer is told their
  // payment is "still confirming".
  it('reports a settled session, and re-reads the plan it changed', async () => {
    const store = newStore()
    getBillingStatus.mockResolvedValue(status('scale'))
    confirmCheckout.mockResolvedValue({ confirmed: true })

    await expect(store.set(confirmCheckoutAtom, 'cs_1')).resolves.toBe(true)
    expect(store.get(billingAtom).status?.plan?.slug).toBe('scale')
  })

  it('reports a session the provider has not settled', async () => {
    const store = newStore()
    confirmCheckout.mockResolvedValue({ confirmed: false })

    await expect(store.set(confirmCheckoutAtom, 'cs_1')).resolves.toBe(false)
  })

  // Both are unplaceable however long anyone waits, so they are rethrown for the page to say
  // something true. Everything else falls through to the poll: the webhook is still coming.
  it.each([
    ['a session id for another org', Code.PermissionDenied],
    ['a payment that cannot be placed', Code.FailedPrecondition],
  ])('rethrows %s', async (_name, code) => {
    const store = newStore()
    confirmCheckout.mockRejectedValue(new ConnectError('nope', code))

    await expect(store.set(confirmCheckoutAtom, 'cs_1')).rejects.toThrow()
  })

  it('falls through to the poll on a failure that may still settle', async () => {
    const store = newStore()
    confirmCheckout.mockRejectedValue(new ConnectError('down', Code.Unavailable))

    await expect(store.set(confirmCheckoutAtom, 'cs_1')).resolves.toBe(false)
  })
})

describe('pollBillingAfterCheckoutAtom', () => {
  // The baseline is the paying org's plan; reading another org's as the purchase landing tells
  // someone their payment settled when nothing has.
  it('does not read another org as the checkout landing', async () => {
    vi.useFakeTimers()
    try {
      const store = newStore()
      store.set(activeOrgAtom, orgB)
      getBillingStatus.mockResolvedValue(status('enterprise'))

      const landed = store.set(pollBillingAfterCheckoutAtom, { orgId: 'org-a', before: 'growth' })
      await vi.runAllTimersAsync()

      await expect(landed).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  // The signature has to actually move, or the poll returns on its first re-read and every delay
  // below is dead code no test can reach.
  it('waits out the delays for a webhook that has not landed yet', async () => {
    vi.useFakeTimers()
    try {
      const store = newStore()
      getBillingStatus.mockResolvedValue(status('growth'))
      const before = `growth:0:0`

      const landed = store.set(pollBillingAfterCheckoutAtom, { orgId: 'org-a', before })
      await vi.runAllTimersAsync()

      await expect(landed).resolves.toBe(false)
      // One read up front, then one per delay.
      expect(getBillingStatus).toHaveBeenCalledTimes(5)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the plan the webhook moved', async () => {
    vi.useFakeTimers()
    try {
      const store = newStore()
      getBillingStatus.mockResolvedValueOnce(status('growth')).mockResolvedValue(status('scale'))

      const landed = store.set(pollBillingAfterCheckoutAtom, { orgId: 'org-a', before: 'growth:0:0' })
      await vi.runAllTimersAsync()

      await expect(landed).resolves.toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  // A failed load reads as no signature at all, which must never pass for a change.
  it('does not read a failed load as the checkout landing', async () => {
    vi.useFakeTimers()
    try {
      const store = newStore()
      getBillingStatus.mockRejectedValue(new ConnectError('down', Code.Unavailable))

      const landed = store.set(pollBillingAfterCheckoutAtom, { orgId: 'org-a', before: 'growth:0:0' })
      await vi.runAllTimersAsync()

      await expect(landed).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('resetBillingAtom', () => {
  // The next account landing on the same shared org is when stale numbers would be worst.
  it('drops the stored answer', async () => {
    const store = newStore()
    await store.set(loadBillingAtom)
    expect(store.get(billingAtom).loaded).toBe(true)

    store.set(resetBillingAtom)
    expect(store.get(billingAtom).loaded).toBe(false)
  })
})

// The portal expires the cache, and a request already out was asked before the plan could change there.
describe('expireBillingAtom', () => {
  const outWhenExpired = async () => {
    const store = newStore()
    await store.set(loadBillingAtom)
    let settle!: (v: unknown) => void
    getBillingStatus.mockImplementationOnce(() => new Promise(res => (settle = res)))
    const out = store.set(loadBillingAtom, { force: true })
    store.set(expireBillingAtom)
    getBillingStatus.mockResolvedValue(status('scale'))
    return { store, out, land: () => settle(status('growth')) }
  }

  it('does not let a request already out land as fresh', async () => {
    const { store, out, land } = await outWhenExpired()
    land()
    await out

    await store.set(loadBillingAtom)

    expect(store.get(billingAtom).status?.plan?.slug).toBe('scale')
  })

  it('does not let the next load join a request already out', async () => {
    const { store, out, land } = await outWhenExpired()

    const next = store.set(loadBillingAtom)
    land()
    await Promise.all([out, next])

    expect(store.get(billingAtom).status?.plan?.slug).toBe('scale')
  })
})

describe('dismissedUsageBannerAtom', () => {
  const STORED = 'pug:billingBannerDismissed'
  const signedIn = () => {
    const store = newStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    return store
  }

  it('keeps every mark of the period, for each org, and none of an earlier one', () => {
    const store = signedIn()
    store.set(dismissedUsageBannerAtom, { orgId: 'org-b', key: '100:over' })
    for (const key of ['100:over', '100:names', '200:names', '200:caution']) {
      store.set(dismissedUsageBannerAtom, { orgId: 'org-a', key })
    }
    expect(store.get(dismissedUsageBannerAtom)).toEqual({
      'org-a': ['200:names', '200:caution'],
      'org-b': ['100:over'],
    })
  })

  // Anything can be in storage, and the banner sits on every page.
  it.each([null, 'a string', { 'org-a': null }, { 'org-a': { caution: true } }, { 'org-a': [5, null] }])(
    'reads %j as nothing closed',
    byOrg => {
      localStorage.setItem(STORED, JSON.stringify({ customerId: 'cust-1', byOrg }))
      const store = signedIn()
      const unsubscribe = store.sub(dismissedUsageBannerAtom, () => {})
      expect(store.get(dismissedUsageBannerAtom)['org-a'] ?? []).toEqual([])
      store.set(dismissedUsageBannerAtom, { orgId: 'org-a', key: '100:over' })
      expect(store.get(dismissedUsageBannerAtom)['org-a']).toEqual(['100:over'])
      unsubscribe()
    },
  )
})
