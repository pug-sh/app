import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { create, type DescFile, type DescMessage, getOption } from '@bufbuild/protobuf'
import { nestedTypes } from '@bufbuild/protobuf/reflect'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { getDefaultStore } from 'jotai'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type FieldRules, field as fieldRules, message as messageRules } from '@/api/genproto/buf/validate/validate_pb'
import { PropertySource } from '@/api/genproto/common/v1/filter_schema_pb'
import { AnnotationsService } from '@/api/genproto/dashboard/annotations/v1/annotations_pb'
import { BillingService } from '@/api/genproto/dashboard/billing/v1/billing_pb'
import { DashboardsService } from '@/api/genproto/dashboard/dashboards/v1/dashboards_pb'
import { IdeasService } from '@/api/genproto/dashboard/ideas/v1/ideas_pb'
import { MCPGrantsService } from '@/api/genproto/dashboard/mcpgrants/v1/mcpgrants_pb'
import { OrgsService } from '@/api/genproto/dashboard/orgs/v1/orgs_pb'
import { ProjectsService } from '@/api/genproto/dashboard/projects/v1/projects_pb'
import { AuthService, SSORequiredSchema } from '@/api/genproto/public/auth/v1/auth_pb'
import { SharedDashboardsService } from '@/api/genproto/public/dashboards/v1/dashboards_pb'
import { ProtocolService } from '@/api/genproto/public/protocol/v1/protocol_pb'
import { FindingsService } from '@/api/genproto/shared/findings/v1/findings_pb'
import { GoalsService } from '@/api/genproto/shared/goals/v1/goals_pb'
import { AggregationType, InsightsService } from '@/api/genproto/shared/insights/v1/insights_pb'
import { ProfilesService } from '@/api/genproto/shared/profiles/v1/profiles_pb'
import { SavedEventsService } from '@/api/genproto/shared/savedevents/v1/savedevents_pb'

const refreshSession = vi.hoisted(() => vi.fn())
const captureException = vi.hoisted(() => vi.fn())

vi.mock('@sentry/react', async importOriginal => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  captureException,
}))

// Only the refresh client: the transport under test is real and never reaches the network,
// because a missing access token sends every request through a refresh first.
vi.mock('@connectrpc/connect', async importOriginal => ({
  ...(await importOriginal<typeof import('@connectrpc/connect')>()),
  createClient: () => ({ refreshSession }),
}))

const { transportAtom, UNCHECKED } = await import('./transport')
const { validationRegistry } = await import('./validator')
const { JWT_KEY, jwtAtom, readStored, REFRESH_KEY, refreshTokenAtom } = await import('@/auth/jwt.atoms')
const { ssoBlockAtom } = await import('@/auth/sso-required')
const { toastRPCError } = await import('@/lib/rpc-error')

const store = getDefaultStore()

const request = () =>
  store.get(transportAtom).unary(AuthService.method.getAuthConfig, undefined, undefined, undefined, {})

const lookup = (propertyKey = 'plan', { signal, timeoutMs }: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  store.get(transportAtom).unary(InsightsService.method.getPropertyValues, signal, timeoutMs, undefined, {
    propertyKey,
    source: PropertySource.CUSTOM,
  })

// The payload is all the transport reads.
const jwtExpiringIn = (seconds: number, sub = 'customer') =>
  `e30.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds, sub }))}.signature`

const answered = () => new Response('{}', { headers: { 'content-type': 'application/json' } })

const lapsed = jwtExpiringIn(-60)
const fresh = jwtExpiringIn(3600)
const someoneElses = jwtExpiringIn(3600, 'someone-else')

// A server that answers every token but this one.
const refusing = (token: string) =>
  vi.fn(async (_: string, init: RequestInit) => {
    if (new Headers(init.headers).get('authorization') !== `Bearer ${token}`) return answered()
    return new Response(JSON.stringify({ code: 'unauthenticated', message: 'token expired' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
  })

// The other tab's refresh lands in storage while this one waits for the lock.
const waitBehind = (otherTab: { access: string; refresh: string }) => {
  const lock = { releasedWith: '' }
  const requestLock = async (_: string, granted: () => Promise<unknown>) => {
    localStorage.setItem(JWT_KEY, JSON.stringify(otherTab.access))
    localStorage.setItem(REFRESH_KEY, JSON.stringify(otherTab.refresh))
    try {
      return await granted()
    } finally {
      lock.releasedWith = readStored(REFRESH_KEY)
    }
  }
  vi.spyOn(navigator, 'locks', 'get').mockReturnValue({ request: requestLock } as unknown as LockManager)
  return lock
}

// A body that stalls until the call is aborted, then fails as Chromium's does: a bare AbortError, not the reason.
const stalledBody = async (_: string, { signal }: RequestInit) => {
  const abortError = new DOMException('The user aborted a request.', 'AbortError')
  const body = new ReadableStream({ start: c => signal?.addEventListener('abort', () => c.error(abortError)) })
  return new Response(body, { headers: { 'content-type': 'application/json' } })
}

describe('a refused session refresh', () => {
  beforeEach(() => {
    store.set(jwtAtom, '')
    store.set(refreshTokenAtom, 'refresh-token')
    store.set(ssoBlockAtom, null)
    refreshSession.mockReset()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('shows the providers when the domain now requires SSO', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    refreshSession.mockRejectedValue(
      new ConnectError('acme.com accounts sign in through SSO', Code.Unauthenticated, undefined, [
        { desc: SSORequiredSchema, value: create(SSORequiredSchema, { domain: 'acme.com' }) },
      ]),
    )

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(store.get(refreshTokenAtom)).toBe('')
    expect(store.get(ssoBlockAtom)).toMatchObject({ detail: { domain: 'acme.com' }, sessionEnded: true })
    expect(error).not.toHaveBeenCalled()
  })

  it('still reports a plain expiry as one', async () => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    refreshSession.mockRejectedValue(new ConnectError('session expired', Code.Unauthenticated))

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(store.get(ssoBlockAtom)).toBeNull()
    expect(error).toHaveBeenCalledWith('Session expired. Please sign in again.')
  })

  it("isn't reported again by the call that ran into it", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    refreshSession.mockRejectedValue(new ConnectError('session expired', Code.Unauthenticated))

    toastRPCError(await request().catch(err => err), 'Failed to load profiles')

    expect(error).toHaveBeenCalledExactlyOnceWith('Session expired. Please sign in again.')
  })

  it("says nothing on the demo's own origin, which signs straight back in", async () => {
    vi.stubEnv('VITE_DEMO_ORIGIN', window.location.origin)
    vi.stubEnv('VITE_APP_ORIGIN', 'https://app.example')
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    refreshSession.mockRejectedValue(new ConnectError('session expired', Code.Unauthenticated))

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(store.get(refreshTokenAtom)).toBe('')
    expect(error).not.toHaveBeenCalled()
  })
})

describe('a refresh another tab got to first', () => {
  beforeEach(() => {
    store.set(jwtAtom, lapsed)
    store.set(refreshTokenAtom, 'spent')
    refreshSession.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('takes the pair it left instead of spending the token again', async () => {
    waitBehind({ access: fresh, refresh: 'rotated' })
    const fetch = vi.fn(async (_: string, _init: RequestInit) => answered())
    vi.stubGlobal('fetch', fetch)

    await request()

    expect(refreshSession).not.toHaveBeenCalled()
    expect(new Headers(fetch.mock.calls[0][1].headers).get('authorization')).toBe(`Bearer ${fresh}`)
    expect(store.get(refreshTokenAtom)).toBe('rotated')
  })

  it('refreshes with the token in storage, holding the lock, once the access token there has lapsed too', async () => {
    const lock = waitBehind({ access: lapsed, refresh: 'rotated' })
    refreshSession.mockResolvedValue({ token: fresh, refreshToken: 'next' })
    vi.stubGlobal('fetch', vi.fn(answered))

    await request()

    expect(refreshSession).toHaveBeenCalledExactlyOnceWith({ refreshToken: 'rotated' })
    expect(lock.releasedWith).toBe('next')
  })

  it('sends nothing once another tab has signed in as someone else', async () => {
    waitBehind({ access: someoneElses, refresh: 'theirs' })
    const fetch = vi.fn(answered)
    vi.stubGlobal('fetch', fetch)

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(fetch).not.toHaveBeenCalled()
    expect(store.get(jwtAtom)).toBe(someoneElses)
  })

  it('sends nothing once another tab has ended the session', async () => {
    waitBehind({ access: '', refresh: '' })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(refreshSession).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })
})

// Sign-in and sign-out don't wait for a refresh, so either can land before its answer does.
describe('a refresh answered after the stored session has changed', () => {
  const meanwhile = (access: string, refresh: string, answer: () => Promise<unknown>) =>
    refreshSession.mockImplementation(() => {
      localStorage.setItem(JWT_KEY, JSON.stringify(access))
      localStorage.setItem(REFRESH_KEY, JSON.stringify(refresh))
      return answer()
    })
  const renewed = async () => ({ token: fresh, refreshToken: 'next' })
  const refused = async () => {
    throw new ConnectError('session expired', Code.Unauthenticated)
  }
  const stored = () => ({ access: readStored(JWT_KEY), refresh: readStored(REFRESH_KEY) })

  beforeEach(() => {
    store.set(jwtAtom, lapsed)
    store.set(refreshTokenAtom, 'current')
    refreshSession.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['someone else has signed in', someoneElses, 'theirs'],
    ['they have signed out', '', ''],
  ])('leaves it as it is and sends nothing once %s', async (_, access, refresh) => {
    meanwhile(access, refresh, renewed)
    const fetch = vi.fn(answered)
    vi.stubGlobal('fetch', fetch)

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(stored()).toEqual({ access, refresh })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['someone else has signed in', someoneElses, 'theirs'],
    ['they have signed in again', fresh, 'newer'],
    ['they have signed out', '', ''],
  ])('leaves it as it is and says nothing when refused, once %s', async (_, access, refresh) => {
    const error = vi.spyOn(toast, 'error').mockImplementation(() => '')
    meanwhile(access, refresh, refused)

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(stored()).toEqual({ access, refresh })
    expect(error).not.toHaveBeenCalled()
  })

  // Tabs without Web Locks can refresh at the same time. The server then replaces the token it gave the first, so this
  // answer has the one that works.
  it('is stored when another tab has only renewed the same session', async () => {
    meanwhile(jwtExpiringIn(3000), 'replaced', renewed)
    vi.stubGlobal('fetch', vi.fn(answered))

    await request()

    expect(stored()).toEqual({ access: fresh, refresh: 'next' })
  })
})

describe('an access token', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['missing', ''],
    ['unreadable', 'not a token'],
    ['about to lapse', jwtExpiringIn(10)],
  ])('is renewed before the request goes out when it is %s', async (_, token) => {
    store.set(jwtAtom, token)
    store.set(refreshTokenAtom, 'current')
    refreshSession.mockReset()
    refreshSession.mockResolvedValue({ token: fresh, refreshToken: 'next' })
    const fetch = vi.fn(async (_: string, _init: RequestInit) => answered())
    vi.stubGlobal('fetch', fetch)

    await request()

    expect(new Headers(fetch.mock.calls[0][1].headers).get('authorization')).toBe(`Bearer ${fresh}`)
  })
})

describe('a refresh whose answer is lost', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('asks once more before letting the next tab in, while the server still forgives the token', async () => {
    store.set(jwtAtom, lapsed)
    store.set(refreshTokenAtom, 'current')
    refreshSession.mockReset()
    refreshSession
      .mockRejectedValueOnce(new ConnectError('upstream connect error', Code.Unavailable))
      .mockResolvedValueOnce({ token: fresh, refreshToken: 'next' })
    const lock = waitBehind({ access: lapsed, refresh: 'current' })
    vi.stubGlobal('fetch', vi.fn(answered))

    await request()

    expect(refreshSession.mock.calls).toEqual([[{ refreshToken: 'current' }], [{ refreshToken: 'current' }]])
    expect(lock.releasedWith).toBe('next')
  })
})

describe('a token the server refuses before it lapses here', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // A clock behind the server's, or a new signing key.
  it('refreshes rather than sending the refused token again', async () => {
    const renewed = jwtExpiringIn(7200)
    store.set(jwtAtom, fresh)
    store.set(refreshTokenAtom, 'current')
    refreshSession.mockReset()
    refreshSession.mockResolvedValue({ token: renewed, refreshToken: 'next' })
    vi.stubGlobal('fetch', refusing(fresh))

    await request()

    expect(refreshSession).toHaveBeenCalledExactlyOnceWith({ refreshToken: 'current' })
  })

  it('is not sent again as someone else who has signed in from another tab since', async () => {
    store.set(jwtAtom, fresh)
    store.set(refreshTokenAtom, 'current')
    waitBehind({ access: someoneElses, refresh: 'theirs' })
    const fetch = refusing(fresh)
    vi.stubGlobal('fetch', fetch)

    await expect(request()).rejects.toMatchObject({ code: Code.Unauthenticated })

    expect(fetch).toHaveBeenCalledOnce()
    expect(store.get(jwtAtom)).toBe(someoneElses)
  })
})

// The People list takes a stream's first page and leaves. A server that streams every page goes on reading them unless
// that cancels the request, as Connect does since 2.3.0.
describe('a stream whose reader leaves early', () => {
  beforeEach(() => {
    store.set(jwtAtom, fresh)
  })

  afterEach(() => {
    store.set(jwtAtom, '')
    vi.unstubAllGlobals()
  })

  it('cancels its request', async () => {
    const { createClient } = await vi.importActual<typeof import('@connectrpc/connect')>('@connectrpc/connect')
    const page = new TextEncoder().encode('{"nextPageToken":"T1"}')
    // One message in its envelope, a flag byte and a four-byte length, in a body that stays open.
    const body = new ReadableStream({
      start: stream => stream.enqueue(new Uint8Array([0, 0, 0, 0, page.length, ...page])),
    })
    const headers = { 'content-type': 'application/connect+json' }
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { headers }))
    vi.stubGlobal('fetch', fetch)
    const cancelled = () => fetch.mock.calls[0][1].signal?.aborted

    for await (const { nextPageToken } of createClient(ProfilesService, store.get(transportAtom)).list({})) {
      expect(nextPageToken).toBe('T1')
      expect(cancelled()).toBe(false)
      break
    }

    expect(cancelled()).toBe(true)
  })
})

describe('the request check', () => {
  beforeEach(() => {
    store.set(jwtAtom, '')
    store.set(refreshTokenAtom, '')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // A save it misses goes out unchecked, and a read or a sign-out it takes waits for the rules engine.
  it('covers every kind of save, and no read or session call', () => {
    const auth = AuthService.method
    const saves = [
      auth.signInWithEmail,
      auth.requestMagicLink,
      auth.completeMagicLink,
      BillingService.method.confirmCheckout,
      MCPGrantsService.method.approveAuthorization,
      OrgsService.method.setDomainSettings,
      OrgsService.method.addDomain,
      OrgsService.method.verifyDomain,
      OrgsService.method.inviteMember,
      OrgsService.method.resendInvite,
      IdeasService.method.create,
      SavedEventsService.method.create,
    ]
    const others = [
      auth.refreshSession,
      auth.signOut,
      auth.demoSignIn,
      auth.discoverSignIn,
      FindingsService.method.explain,
      MCPGrantsService.method.describeAuthorization,
      AnnotationsService.method.compare,
      ProjectsService.method.batchGet,
      GoalsService.method.preview,
      GoalsService.method.suggest,
      SavedEventsService.method.list,
      SavedEventsService.method.preview,
      IdeasService.method.test,
      SharedDashboardsService.method.unlock,
      ProtocolService.method.checkCompatibility,
    ]
    const names = (methods: { name: string }[]) => methods.map(({ name }) => name)

    expect(names([...saves, ...others]).filter(name => UNCHECKED.test(name))).toEqual(names(others))
  })

  // An empty key breaks a rule. The refusal is an answer like any other, so it goes to the caller and not to Sentry.
  it('leaves a read to the server, which runs the same rules', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ code: 'invalid_argument', message: 'property_key: value is required' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    )
    vi.stubGlobal('fetch', fetch)

    await expect(lookup('')).rejects.toMatchObject({ code: Code.InvalidArgument })

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(captureException).not.toHaveBeenCalled()
  })

  // The same object, because that is what Sentry marks: a screen reporting it again sends nothing.
  it('reports a request that broke, as the error its caller gets', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    const error = await lookup().catch((e: unknown) => e)

    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][0]).toBe(error)
    expect(captureException.mock.calls[0][1]).toEqual({
      tags: { rpc: 'shared.insights.v1.InsightsService/GetPropertyValues' },
      fingerprint: ['rpc-no-answer'],
    })
  })

  // Sentry groups on the stack, which runs out to the caller: without a fingerprint each call site opens an issue.
  it('files every request that got no answer under one issue, whichever method it called', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    const schema = () =>
      store.get(transportAtom).unary(InsightsService.method.getFilterSchema, undefined, undefined, undefined, {})

    await lookup().catch(() => {})
    await schema().catch(() => {})

    expect(captureException.mock.calls.map(([, context]) => context)).toEqual([
      { tags: { rpc: 'shared.insights.v1.InsightsService/GetPropertyValues' }, fingerprint: ['rpc-no-answer'] },
      { tags: { rpc: 'shared.insights.v1.InsightsService/GetFilterSchema' }, fingerprint: ['rpc-no-answer'] },
    ])
  })

  // connect-go answers a plain Go error as unknown: a server bug, which Sentry's grouping keeps apart from the rest.
  it("leaves an answer the page could read to Sentry's grouping, unknown included", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 'unknown', message: 'boom' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    )

    const error = await lookup().catch((e: unknown) => e)

    expect(error).toMatchObject({ code: Code.Unknown })
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][1].fingerprint).toBeUndefined()
  })

  it.each([
    [
      'a server fault',
      () =>
        new Response(JSON.stringify({ code: 'internal', message: 'boom' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        }),
    ],
    ['a proxy outage', () => new Response('Service Unavailable', { status: 503 })],
  ])('reports %s, as the error its caller gets', async (_, respond) => {
    vi.stubGlobal('fetch', vi.fn(respond))

    const error = await lookup().catch((e: unknown) => e)

    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][0]).toBe(error)
  })

  it('reports a deadline that fires while the body is read, as the error its caller gets', async () => {
    vi.stubGlobal('fetch', vi.fn(stalledBody))

    const error = await lookup('plan', { timeoutMs: 1 }).catch((e: unknown) => e)

    expect(error).toMatchObject({ code: Code.DeadlineExceeded })
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][0]).toBe(error)
  })

  it('leaves out a call its caller cancelled while the body is read', async () => {
    const fetch = vi.fn(stalledBody)
    vi.stubGlobal('fetch', fetch)
    const controller = new AbortController()

    const pending = lookup('plan', { signal: controller.signal }).catch((e: unknown) => e)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    controller.abort()

    expect(await pending).toMatchObject({ code: Code.Canceled })
    expect(captureException).not.toHaveBeenCalled()
  })

  it('leaves out a refusal from the server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 'not_found', message: 'no such property' }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          }),
      ),
    )

    await expect(lookup()).rejects.toMatchObject({ code: Code.NotFound })

    expect(captureException).not.toHaveBeenCalled()
  })

  it('reports a request the check refused, without sending it', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    const error = await store
      .get(transportAtom)
      .unary(AnnotationsService.method.create, undefined, undefined, undefined, { text: '' })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ConnectError)
    expect(fetch).not.toHaveBeenCalled()
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][0]).toBe(error)
    expect(captureException.mock.calls[0][1]).toEqual({
      tags: { rpc: 'dashboard.annotations.v1.AnnotationsService/Create' },
    })
  })

  // Each request is encoded once before, to look for a filter by visits.
  it("reports a request that can't be encoded, as the error its caller gets", async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const year10000 = { seconds: 253402300800n }

    const error = await store
      .get(transportAtom)
      .unary(InsightsService.method.query, undefined, undefined, undefined, { timeRange: { to: year10000 } })
      .catch((e: unknown) => e)

    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0][0]).toBe(error)
    expect(error).toMatchObject({ code: Code.Internal })
    expect(fetch).not.toHaveBeenCalled()
  })

  // Only the stored note says whether a range past 400 days ends an ongoing note, so an update's check keeps the
  // minute and the server judges the rest. A new note has no stored one, and its check keeps both.
  describe('a range past 400 days', () => {
    const end = new Date('2026-12-18T12:00:00Z')
    const start = new Date(end.getTime() - 401 * 24 * 60 * 60 * 1000)
    const sent = () =>
      vi.fn(async () => new Response(JSON.stringify({}), { headers: { 'content-type': 'application/json' } }))

    it('is sent when an update ends a note that was ongoing', async () => {
      const fetch = sent()
      vi.stubGlobal('fetch', fetch)

      await store.get(transportAtom).unary(AnnotationsService.method.update, undefined, undefined, undefined, {
        id: '0123456789abcdefghij',
        text: 'Launch',
        startTime: timestampFromDate(start),
        endTime: timestampFromDate(end),
        ongoing: false,
        updateMask: { paths: ['text', 'start_time', 'end_time', 'ongoing'] },
      })

      expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('is refused for a new note', async () => {
      const fetch = sent()
      vi.stubGlobal('fetch', fetch)

      const error = await store
        .get(transportAtom)
        .unary(AnnotationsService.method.create, undefined, undefined, undefined, {
          text: 'Launch',
          startTime: timestampFromDate(start),
          endTime: timestampFromDate(end),
        })
        .catch((e: unknown) => e)

      expect((error as ConnectError).rawMessage).toMatch(/400 days/)
      expect(fetch).not.toHaveBeenCalled()
    })
  })

  // The message is the Sentry issue's title, so it has to say which field, list entries included.
  it('names a refused field by its path', async () => {
    vi.stubGlobal('fetch', vi.fn())

    const error = await store
      .get(transportAtom)
      .unary(DashboardsService.method.upsert, undefined, undefined, undefined, {
        tiles: [
          {
            content: {
              case: 'insight',
              value: { spec: { events: [{ event: { kind: 'purchase' }, aggregation: AggregationType.SUM }] } },
            },
          },
        ],
      })
      .catch((e: unknown) => e)

    expect((error as ConnectError).rawMessage.split('; ')).toContainEqual(
      expect.stringMatching(/^tiles\[0\]\.insight\.spec\.events\[0\]: /),
    )
  })

  it('can resolve every enum a rule names', async () => {
    // Not import.meta.glob: knip would read every generated file as used, and flag its ignore of them.
    const dir = join(process.cwd(), 'src/api/genproto')
    const modules = await Promise.all(
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        // What is in workers/ only the server's own processes send each other.
        .filter(path => path.endsWith('_pb.ts') && !path.startsWith('workers/'))
        .map(path => import(/* @vite-ignore */ join(dir, path))),
    )
    const unresolved = modules
      .flatMap(exports => Object.values(exports))
      .filter((value): value is DescFile => (value as DescFile | undefined)?.kind === 'file')
      .flatMap(file => [...nestedTypes(file)])
      .filter((desc): desc is DescMessage => desc.kind === 'message')
      .flatMap(desc =>
        ruleExpressions(desc)
          .flatMap(namedTypes)
          .filter(name => !resolves(name))
          .map(name => `${name} in ${desc.typeName}`),
      )

    expect(unresolved).toEqual([])
  })
})

const fieldExpressions = (rules: FieldRules | undefined): string[] => {
  if (!rules) return []
  const own = [...rules.cel.map(rule => rule.expression), ...rules.celExpression]
  if (rules.type.case === 'repeated') return [...own, ...fieldExpressions(rules.type.value.items)]
  if (rules.type.case === 'map') {
    return [...own, ...fieldExpressions(rules.type.value.keys), ...fieldExpressions(rules.type.value.values)]
  }
  return own
}

const ruleExpressions = (desc: DescMessage) => {
  const own = getOption(desc, messageRules)
  return [
    ...own.cel.map(rule => rule.expression),
    ...own.celExpression,
    ...desc.fields.flatMap(f => fieldExpressions(getOption(f, fieldRules))),
  ]
}

// A dotted name with a capitalised segment, outside quotes: common.v1.PropertySource.PROPERTY_SOURCE_AUTO.
const namedTypes = (expression: string) =>
  (expression.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''").match(/\b[a-z_]\w*(?:\.\w+)+/g) ?? []).filter(
    name => /\.[A-Z]/.test(name) && !name.startsWith('this.'),
  )

// CEL adds the well-known types itself.
const resolves = (name: string) => {
  const segments = name.split('.')
  return (
    name.startsWith('google.protobuf.') ||
    segments.some((_, i) => i > 0 && validationRegistry.get(segments.slice(0, i + 1).join('.')) !== undefined)
  )
}
