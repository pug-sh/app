import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { act, render, waitFor } from '@testing-library/react'
import { createStore, Provider } from 'jotai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Router } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { OrgRole, OrgSchema } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectSchema } from '@/api/genproto/dashboard/projects/v1/projects_pb'
// Type-only, so it is erased and cannot run before the vi.mock factories below.
import type { Me } from '@/auth/auth.atoms'
import { jwtFor } from '@/test/jwt'
import { speakTestLanguage } from '@/test/test-language'

const {
  batchGet,
  orgsList,
  orgsGet,
  getMe,
  demoSignIn,
  completeMagicLink,
  identifyCustomer,
  resetIdentity,
  setAnalyticsOptOut,
} = vi.hoisted(() => ({
  batchGet: vi.fn(),
  orgsList: vi.fn(),
  orgsGet: vi.fn(),
  getMe: vi.fn(),
  demoSignIn: vi.fn(),
  completeMagicLink: vi.fn(),
  identifyCustomer: vi.fn(),
  resetIdentity: vi.fn(),
  setAnalyticsOptOut: vi.fn(),
}))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    projectsRPCAtom: atom({ batchGet }),
    orgsRPCAtom: atom({ list: orgsList, get: orgsGet }),
    customersRPCAtom: atom({ getMe }),
    authRPCAtom: atom({ demoSignIn, completeMagicLink }),
  }
})

// The ingest is stubbed; what these tests read is what identity decided to state, and when.
vi.mock('./pug', () => ({
  analyticsEnabled: true,
  identifyCustomer,
  resetIdentity,
  setAnalyticsOptOut,
  trackEvent: vi.fn(),
  trackFeature: vi.fn(),
  initAnalytics: vi.fn(),
}))

const AnalyticsIdentity = (await import('./identity')).default
const { WorkspaceBootstrap } = await import('@/App')
const { activeOrgAtom, activeProjectAtom, bootstrapStatusAtom } = await import('@/data/workspace.atoms')
const { jwtAtom, refreshTokenAtom } = await import('@/auth/jwt.atoms')
const { completeMagicLinkAtom, demoSignInAtom, fetchMeAtom } = await import('@/auth/auth.atoms')

const orgA = create(OrgSchema, { id: 'org-a', displayName: 'Org A' })
const orgB = create(OrgSchema, { id: 'org-b', displayName: 'Org B' })
const projects = [create(ProjectSchema, { id: 'p1', displayName: 'First' })]

const ada: Me = { customerId: 'cust-1', email: 'ada@pug.sh', emailVerified: true, analyticsOptedOut: false }
const bob: Me = { customerId: 'cust-2', email: 'bob@pug.sh', emailVerified: true, analyticsOptedOut: false }
const adaOptedOut: Me = { ...ada, analyticsOptedOut: true }
const offline = () => new ConnectError('offline', Code.Unavailable)

// A GetMe the test resolves by hand: the whole question here is what identity does in the window
// between the workspace settling and the email arriving, which a pre-resolved mock closes.
const deferredMe = () => {
  let settle!: (me: Me) => void
  let fail!: (err: Error) => void
  const promise = new Promise<Me>((resolve, reject) => {
    settle = resolve
    fail = reject
  })
  getMe.mockReturnValueOnce(promise)
  return { settle, fail }
}

// The real bootstrap, because "when is the workspace settled" is half of what is under test, in
// App.tsx's child order: identity's effects flush before the workspace resets.
// jwt null is the demo case, which signs itself in rather than booting with a session.
const mount = (jwt: string | null = jwtFor('cust-1')) => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  if (jwt) store.set(jwtAtom, jwt)
  store.set(bootstrapStatusAtom, 'ready')
  store.set(activeOrgAtom, orgA)

  render(
    <Provider store={store}>
      <Router hook={memoryLocation({ path: '/' }).hook}>
        <AnalyticsIdentity awaitWorkspace />
        <WorkspaceBootstrap />
      </Router>
    </Provider>,
  )
  return store
}

// A page with no workspace, such as a shared dashboard.
const mountShared = () => {
  const store = createStore()
  store.set(refreshTokenAtom, 'refresh-token')
  store.set(jwtAtom, jwtFor('cust-1'))
  render(
    <Provider store={store}>
      <AnalyticsIdentity awaitWorkspace={false} />
    </Provider>,
  )
  return store
}

const settledWorkspace = (store: ReturnType<typeof mount>) =>
  waitFor(() => expect(store.get(activeProjectAtom)?.id).toBe('p1'))

describe('analytics identity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // clearAllMocks leaves the mockReturnValueOnce queue, so a lookup a test expected but never got
    // would surface as the *next* test resolving someone else's GetMe.
    getMe.mockReset()
    batchGet.mockResolvedValue({ projects })
    orgsList.mockResolvedValue({ orgs: [orgA] })
    orgsGet.mockResolvedValue({ org: orgA })
  })

  it('holds the first identify until the email lands, then states it once', async () => {
    const me = deferredMe()
    const store = mount()

    await settledWorkspace(store)
    // The workspace is done and the email is not. Identifying here is what the gate exists to stop:
    // it files the session under an id with no address on it and spends a second call to correct it.
    expect(identifyCustomer).not.toHaveBeenCalled()

    await act(async () => {
      me.settle(ada)
    })

    await waitFor(() => expect(identifyCustomer).toHaveBeenCalledTimes(1))
    expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ email: 'ada@pug.sh' }))
  })

  it('identifies nobody when GetMe fails, and the next answer does', async () => {
    const me = deferredMe()
    const store = mount()

    await settledWorkspace(store)
    await act(async () => {
      me.fail(offline())
    })
    // Nobody knows yet whether this account opted out.
    expect(identifyCustomer).not.toHaveBeenCalled()
    expect(setAnalyticsOptOut).not.toHaveBeenCalled()

    // Such as from the account menu.
    getMe.mockResolvedValueOnce(ada)
    await act(async () => {
      await store.set(fetchMeAtom)
    })
    expect(identifyCustomer).toHaveBeenCalledTimes(1)
    expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ email: 'ada@pug.sh' }))
  })

  it('stops the tracking of an account that opted out before the workspace is there', async () => {
    batchGet.mockReturnValue(new Promise(() => {}))
    const me = deferredMe()
    const store = mount()
    await waitFor(() => expect(getMe).toHaveBeenCalled())
    expect(setAnalyticsOptOut).not.toHaveBeenCalled()

    await act(async () => {
      me.settle(adaOptedOut)
    })
    // The workspace is still on its way, and what is held back goes out in a few seconds.
    expect(store.get(activeProjectAtom)).toBeNull()
    expect(setAnalyticsOptOut).toHaveBeenCalledWith(true)
  })

  it('never identifies an account that opted out', async () => {
    getMe.mockResolvedValue(adaOptedOut)
    const store = mount()
    await settledWorkspace(store)
    await waitFor(() => expect(setAnalyticsOptOut).toHaveBeenCalledWith(true))
    act(() => {
      store.set(activeOrgAtom, orgB)
    })
    expect(identifyCustomer).not.toHaveBeenCalled()
  })

  it('tracks somebody else who signs in where an account had opted out', async () => {
    getMe.mockResolvedValueOnce(adaOptedOut).mockResolvedValueOnce(bob)
    const store = mount()
    await settledWorkspace(store)
    await waitFor(() => expect(setAnalyticsOptOut).toHaveBeenLastCalledWith(true))

    act(() => {
      store.set(jwtAtom, jwtFor('cust-2'))
    })
    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-2', expect.objectContaining({ email: 'bob@pug.sh' })),
    )
    expect(setAnalyticsOptOut).toHaveBeenLastCalledWith(false)
    // The SDK drops an identify() that comes while it is off.
    const [onAgain] = setAnalyticsOptOut.mock.invocationCallOrder.slice(-1)
    expect(onAgain).toBeLessThan(identifyCustomer.mock.invocationCallOrder[0])
  })

  it('identifies an account again that opted out and in again on one page', async () => {
    getMe.mockResolvedValueOnce(ada).mockResolvedValueOnce(adaOptedOut).mockResolvedValueOnce(ada)
    const store = mount()
    await settledWorkspace(store)
    await waitFor(() => expect(identifyCustomer).toHaveBeenCalledTimes(1))

    // The Account tab asks on every visit.
    await act(async () => {
      await store.set(fetchMeAtom)
    })
    expect(setAnalyticsOptOut).toHaveBeenLastCalledWith(true)
    await act(async () => {
      await store.set(fetchMeAtom)
    })
    expect(setAnalyticsOptOut).toHaveBeenLastCalledWith(false)

    // The same traits, but the opt-out has deleted who they belong to.
    expect(identifyCustomer).toHaveBeenCalledTimes(2)
    expect(identifyCustomer.mock.calls[1]).toEqual(identifyCustomer.mock.calls[0])
  })

  it('leaves the tracking off when an account that opted out signs out', async () => {
    getMe.mockResolvedValue(adaOptedOut)
    const store = mount()
    await waitFor(() => expect(setAnalyticsOptOut).toHaveBeenCalledWith(true))
    act(() => {
      store.set(jwtAtom, '')
      store.set(refreshTokenAtom, '')
    })
    await waitFor(() => expect(resetIdentity).toHaveBeenCalled())
    expect(setAnalyticsOptOut).not.toHaveBeenCalledWith(false)
  })

  it('asks on a shared dashboard too before it identifies anybody', async () => {
    const me = deferredMe()
    mountShared()
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(1))
    expect(identifyCustomer).not.toHaveBeenCalled()

    await act(async () => {
      me.settle(ada)
    })
    expect(identifyCustomer).toHaveBeenCalledWith('cust-1', { email: 'ada@pug.sh' })
  })

  it('never identifies an account that opted out on a shared dashboard', async () => {
    getMe.mockResolvedValue(adaOptedOut)
    mountShared()
    await waitFor(() => expect(setAnalyticsOptOut).toHaveBeenCalledWith(true))
    expect(identifyCustomer).not.toHaveBeenCalled()
  })

  it('states the role in English whatever language the app is in', async () => {
    speakTestLanguage()
    getMe.mockResolvedValue(ada)
    const store = mount()
    await settledWorkspace(store)
    act(() => {
      store.set(activeOrgAtom, create(OrgSchema, { id: 'org-a', displayName: 'Org A', role: OrgRole.ADMIN }))
    })

    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ role: 'Admin' })),
    )
  })

  it('never carries one account’s email onto the next', async () => {
    const first = deferredMe()
    const store = mount()

    await settledWorkspace(store)
    await act(async () => {
      first.settle(ada)
    })
    await waitFor(() => expect(identifyCustomer).toHaveBeenCalledTimes(1))

    // Signing in as someone else in another tab: the JWT syncs here through storage, and nothing in
    // this tab clears the email that came with the last one.
    const second = deferredMe()
    act(() => {
      store.set(jwtAtom, jwtFor('cust-2'))
    })
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2))
    // The SDK holds identity until told otherwise; without the reset the new account's first events
    // are billed to the one just left.
    expect(resetIdentity).toHaveBeenCalled()

    await act(async () => {
      second.settle(bob)
    })

    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-2', expect.objectContaining({ email: 'bob@pug.sh' })),
    )
    expect(identifyCustomer).not.toHaveBeenCalledWith('cust-2', expect.objectContaining({ email: 'ada@pug.sh' }))
  })

  it('never carries an email onto the next account on the shared-dashboard route', async () => {
    getMe.mockResolvedValueOnce(ada)
    const store = mountShared()
    // Asserted in both directions: against a meAtom that just always returned null, the switch
    // below would look correct for the wrong reason and this test would pass without the mask.
    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ email: 'ada@pug.sh' })),
    )

    // A cross-tab sign-in. Until GetMe answers for cust-2, the keyed read on meAtom is the only thing
    // between cust-1's address and cust-2's profile.
    const second = deferredMe()
    act(() => {
      store.set(jwtAtom, jwtFor('cust-2'))
    })
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2))
    expect(identifyCustomer).not.toHaveBeenCalledWith('cust-2', expect.anything())

    await act(async () => {
      second.settle(bob)
    })
    expect(identifyCustomer).toHaveBeenCalledWith('cust-2', { email: 'bob@pug.sh' })
  })

  it('does not let a failed lookup for one account state the next', async () => {
    const first = deferredMe()
    const store = mount()

    await settledWorkspace(store)
    await act(async () => {
      first.fail(offline())
    })

    const second = deferredMe()
    act(() => {
      store.set(jwtAtom, jwtFor('cust-2'))
    })
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2))

    // An unkeyed status let cust-1's failure stand for cust-2, who was then never asked about.
    expect(identifyCustomer).not.toHaveBeenCalled()

    await act(async () => {
      second.settle(bob)
    })
    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-2', expect.objectContaining({ email: 'bob@pug.sh' })),
    )
  })

  it('recovers when the session drops mid-lookup and returns to the same account', async () => {
    const first = deferredMe()
    const store = mount()
    await settledWorkspace(store)

    // A cross-tab sign-out, or a refresh the server rejects (transport's clearSession). Either way
    // the JWT is emptied by a path that never runs clearMe, and the in-flight GetMe is abandoned.
    act(() => {
      store.set(jwtAtom, '')
    })
    await act(async () => {
      first.fail(new ConnectError('unauthenticated', Code.Unauthenticated))
    })

    // Back in as the same customer, so the key matches whatever the abandoned call left behind.
    // Left claimed, that debris reads as 'loading' (past the refetch trigger, short of the gate),
    // and this tab reports every later event as an anonymous stranger for the rest of its life.
    const second = deferredMe()
    act(() => {
      store.set(jwtAtom, jwtFor('cust-1'))
    })

    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2))
    await act(async () => {
      second.settle(ada)
    })
    await settledWorkspace(store)

    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ email: 'ada@pug.sh' })),
    )
  })

  it('refetches the email after a round-trip through another account', async () => {
    const first = deferredMe()
    const store = mount()

    await settledWorkspace(store)
    await act(async () => {
      first.settle(ada)
    })
    await waitFor(() => expect(identifyCustomer).toHaveBeenCalledTimes(1))

    // Out to another account (the demo, which fetches no email) and back on a magic link, with no
    // sign-out between: it lands back on a customer this component has already fetched for.
    demoSignIn.mockResolvedValue({ token: jwtFor('snoop'), refreshToken: 'refresh-token' })
    completeMagicLink.mockResolvedValue({ token: jwtFor('cust-1'), refreshToken: 'refresh-token', joinedOrgIds: [] })
    await act(async () => {
      await store.set(demoSignInAtom)
    })
    const second = deferredMe()
    await act(async () => {
      await store.set(completeMagicLinkAtom, { token: 'magic' })
    })

    // A ref would still read 'cust-1' and skip this, leaving the gate shut on 'idle': no email,
    // and no later trait change either.
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2))
    await act(async () => {
      second.settle(ada)
    })
    await settledWorkspace(store)

    act(() => {
      store.set(activeOrgAtom, orgB)
    })
    await waitFor(() =>
      expect(identifyCustomer).toHaveBeenCalledWith('cust-1', expect.objectContaining({ orgName: 'Org B' })),
    )
  })

  it('resets when the session dies before it was ever identified', async () => {
    deferredMe()
    const store = mount()
    await settledWorkspace(store)
    expect(identifyCustomer).not.toHaveBeenCalled()

    // A stale token whose refresh the server rejects: clearSession empties the JWT while the
    // email is still pending. The SDK holds the externalId an earlier page stored, so skipping the
    // reset files every signed-out visit on this browser under the customer who just left.
    act(() => {
      store.set(jwtAtom, '')
      store.set(refreshTokenAtom, '')
    })

    await waitFor(() => expect(resetIdentity).toHaveBeenCalledTimes(1))
    expect(identifyCustomer).not.toHaveBeenCalled()
  })

  it('keeps the anonymous ID on a signed-out boot', async () => {
    getMe.mockResolvedValue(ada)
    const store = createStore()
    render(
      <Provider store={store}>
        <AnalyticsIdentity awaitWorkspace={false} />
      </Provider>,
    )

    act(() => {
      store.set(jwtAtom, jwtFor('cust-1'))
    })
    await waitFor(() => expect(identifyCustomer).toHaveBeenCalledWith('cust-1', { email: 'ada@pug.sh' }))
    expect(resetIdentity).not.toHaveBeenCalled()
  })

  it('spends no lookup on a demo session', async () => {
    demoSignIn.mockResolvedValue({ token: jwtFor('snoop'), refreshToken: 'refresh-token' })
    const store = mount(null)

    await act(async () => {
      await store.set(demoSignInAtom)
    })
    await settledWorkspace(store)

    // One shared viewer account: never identified, and not worth a request to read its address.
    expect(getMe).not.toHaveBeenCalled()
    expect(identifyCustomer).not.toHaveBeenCalled()
  })
})
