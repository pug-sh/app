import { create } from '@bufbuild/protobuf'
import { BinaryWriter, WireType } from '@bufbuild/protobuf/wire'
import { createValidator } from '@bufbuild/protovalidate'
import { Code, ConnectError } from '@connectrpc/connect'
import { createStore, getDefaultStore } from 'jotai'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  AuthProviderConfigSchema,
  AuthProviderType,
  CompleteOIDCSignInRequestSchema,
  type SSORequired,
  SSORequiredSchema,
} from '@/api/genproto/public/auth/v1/auth_pb'
import { jwtFor } from '@/test/jwt'

const { completeOIDCSignIn, completeMagicLink, signInWithEmail, requestMagicLink, discoverSignIn, demoSignIn, getMe } =
  vi.hoisted(() => ({
    completeOIDCSignIn: vi.fn(),
    completeMagicLink: vi.fn(),
    signInWithEmail: vi.fn(),
    requestMagicLink: vi.fn(),
    discoverSignIn: vi.fn(),
    demoSignIn: vi.fn(),
    // Every sign-in with a customer now asks for the account, so the older tests get an answer too.
    getMe: vi.fn(async () => ({ customerId: 'cust-1', email: 'ana@acme.com', emailVerified: true })),
  }))

vi.mock('@/api/rpc', async () => {
  const { atom } = await import('jotai')
  return {
    authRPCAtom: atom({
      completeOIDCSignIn,
      completeMagicLink,
      signInWithEmail,
      requestMagicLink,
      discoverSignIn,
      demoSignIn,
    }),
    customersRPCAtom: atom({ getMe }),
  }
})

vi.mock('@/analytics/pug', () => ({ trackEvent: vi.fn(), trackFeature: vi.fn() }))

const {
  completeMagicLinkAtom,
  completeOIDCAtom,
  demoSignInAtom,
  discoverSignInAtom,
  fetchMeAtom,
  meStatusAtom,
  requestMagicLinkAtom,
  signInAtom,
  signOutAtom,
} = await import('./auth.atoms')
const { ssoBlockAtom } = await import('./sso-required')
const { clearSession, jwtAtom, refreshTokenAtom } = await import('./jwt.atoms')
const { sessionSignInAtom } = await import('./saved-accounts')
const { bootstrapStatusAtom, joinedOrgIdsAtom } = await import('@/data/workspace.atoms')
const { isDemoSessionAtom } = await import('./demo')

const provider = create(AuthProviderConfigSchema, {
  id: 'company_sso',
  type: AuthProviderType.OIDC,
  displayName: 'Company SSO',
  clientId: 'pug',
  issuerUrl: 'https://login.example.com',
  scopes: ['openid'],
})

const authorization = {
  code: 'authorization-code',
  codeVerifier: 'a'.repeat(43),
  redirectURI: 'http://localhost/oauth/callback',
  nonce: '2ec3f0a1-6b1e-4f0e-9d0a-6a1c3b5d7e9f',
}

const connection = create(AuthProviderConfigSchema, {
  connectionId: 'd3uqa6s1m7j9b2c4e5f0',
  type: AuthProviderType.OIDC,
  displayName: 'Acme SSO',
  clientId: 'acme-client',
  issuerUrl: 'https://acme.okta.com',
  scopes: ['openid', 'profile', 'email'],
})

const withReferralCookie = (referral: string) => {
  document.cookie = `endorsely_referral=${referral}`
  onTestFinished(() => {
    document.cookie = 'endorsely_referral=; max-age=0'
  })
}

const ssoRefused = (detail: SSORequired) =>
  new ConnectError('acme.com accounts sign in through SSO', Code.FailedPrecondition, undefined, [
    { desc: SSORequiredSchema, value: detail },
  ])

describe('completeOIDCAtom', () => {
  beforeEach(() => {
    localStorage.clear()
    completeOIDCSignIn.mockReset()
  })

  it('stores the issued session', async () => {
    completeOIDCSignIn.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', joinedOrgIds: [] })
    const store = createStore()

    await expect(store.set(completeOIDCAtom, { provider, ...authorization })).resolves.toEqual({ ok: true })

    expect(store.get(jwtAtom)).toBe('access-token')
    expect(store.get(refreshTokenAtom)).toBe('refresh-token')
    // Derived from the sign-in method: a real login must not raise the demo banner.
    expect(store.get(isDemoSessionAtom)).toBe(false)
  })

  it('records the orgs the sign-in joined', async () => {
    completeOIDCSignIn.mockResolvedValue({
      token: 'access-token',
      refreshToken: 'refresh-token',
      joinedOrgIds: ['org-acme', 'org-acme-eu'],
    })
    const store = createStore()

    await store.set(completeOIDCAtom, { provider, ...authorization })

    expect(store.get(joinedOrgIdsAtom)).toEqual(['org-acme', 'org-acme-eu'])
  })

  it('sends the provider id under its proto field name', async () => {
    completeOIDCSignIn.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', joinedOrgIds: [] })

    await createStore().set(completeOIDCAtom, { provider, ...authorization })

    expect(completeOIDCSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'company_sso',
        code: authorization.code,
        codeVerifier: authorization.codeVerifier,
        redirectUri: authorization.redirectURI,
        nonce: authorization.nonce,
      }),
    )
  })

  it('sends the affiliate referral this browser arrived with', async () => {
    completeOIDCSignIn.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', joinedOrgIds: [] })
    withReferralCookie('ref-1')

    await createStore().set(completeOIDCAtom, { provider, ...authorization })

    expect(completeOIDCSignIn).toHaveBeenCalledWith(expect.objectContaining({ affiliateReferral: 'ref-1' }))
  })

  // The mocked RPC skips the transport's protovalidate check, so run it here; '' counts as set.
  it.each([
    ['a provider', provider, { providerId: 'company_sso' }],
    ['a connection', connection, { connectionId: 'd3uqa6s1m7j9b2c4e5f0' }],
  ])('names %s and nothing else', async (_kind, signedInWith, named) => {
    completeOIDCSignIn.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', joinedOrgIds: [] })

    await createStore().set(completeOIDCAtom, { provider: signedInWith, ...authorization })

    const sent = create(CompleteOIDCSignInRequestSchema, completeOIDCSignIn.mock.calls[0][0])
    expect(createValidator().validate(CompleteOIDCSignInRequestSchema, sent).kind).toBe('valid')
    expect(sent).toMatchObject(named)
  })

  it("says when a connection can't sign in the account", async () => {
    completeOIDCSignIn.mockRejectedValue(new ConnectError('refused', Code.PermissionDenied))

    await expect(createStore().set(completeOIDCAtom, { provider: connection, ...authorization })).resolves.toEqual({
      ok: false,
      error: "Acme SSO can't sign in that account to Pug. Use an account on your organization's domain.",
    })
  })

  it.each([
    ['unavailable', Code.Unavailable],
    ['an invalid request', Code.InvalidArgument],
  ])('points at the admin when a connection answers %s, and logs why', async (_kind, code) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    completeOIDCSignIn.mockRejectedValue(new ConnectError('email not verified by identity provider', code))

    await expect(createStore().set(completeOIDCAtom, { provider: connection, ...authorization })).resolves.toEqual({
      ok: false,
      error: "Acme SSO couldn't sign you in. If it keeps happening, ask your administrator to check the connection.",
    })
    expect(logged).toHaveBeenCalledWith('SSO connection sign-in failed', expect.objectContaining({ code }))
  })

  it('sends the invite and hands back an SSO refusal', async () => {
    const detail = create(SSORequiredSchema, { domain: 'acme.com' })
    completeOIDCSignIn.mockRejectedValue(ssoRefused(detail))
    const store = createStore()

    const result = await store.set(completeOIDCAtom, { provider, ...authorization, inviteToken: 'invite-token' })

    expect(completeOIDCSignIn).toHaveBeenCalledWith(expect.objectContaining({ inviteToken: 'invite-token' }))
    expect(result).toMatchObject({ ok: false, ssoRequired: { domain: 'acme.com' } })
    expect(store.get(refreshTokenAtom)).toBe('')
  })

  it('says the invite was sent to another address', async () => {
    completeOIDCSignIn.mockRejectedValue(new ConnectError('refused', Code.PermissionDenied))

    await expect(
      createStore().set(completeOIDCAtom, { provider, ...authorization, inviteToken: 'invite-token' }),
    ).resolves.toEqual({
      ok: false,
      error: 'This invite was sent to another email address. Open it again and sign in with that account.',
    })
  })

  // InvalidArgument is also an unverified email or a disabled provider, not only a dead invite.
  it("doesn't blame the invite for an invalid request", async () => {
    completeOIDCSignIn.mockRejectedValue(
      new ConnectError('email not verified by identity provider', Code.InvalidArgument),
    )

    await expect(
      createStore().set(completeOIDCAtom, { provider, ...authorization, inviteToken: 'invite-token' }),
    ).resolves.toEqual({ ok: false, error: 'Sign-in failed. Try again.' })
  })

  it('leaves no session behind when the exchange fails', async () => {
    completeOIDCSignIn.mockRejectedValue(new ConnectError('oauth sign-in failed', Code.Unauthenticated))
    const store = createStore()

    await expect(store.set(completeOIDCAtom, { provider, ...authorization })).resolves.toEqual({
      ok: false,
      error: 'Invalid or expired Company SSO sign-in. Try again.',
    })
    expect(store.get(refreshTokenAtom)).toBe('')
  })
})

describe('completeMagicLinkAtom', () => {
  it('sends the affiliate referral this browser arrived with', async () => {
    completeMagicLink.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token', joinedOrgIds: [] })
    withReferralCookie('ref-1')

    await createStore().set(completeMagicLinkAtom, { token: 'magic' })

    expect(completeMagicLink).toHaveBeenCalledWith(expect.objectContaining({ affiliateReferral: 'ref-1' }))
  })

  // An invite link joins an org; bootstrap has to reopen on it even over a loaded workspace.
  it('records the org the invite joined and reopens the workspace on it', async () => {
    completeMagicLink.mockResolvedValue({
      token: 'access-token',
      refreshToken: 'refresh-token',
      joinedOrgIds: ['org-acme'],
    })
    const store = createStore()
    store.set(bootstrapStatusAtom, 'ready')

    await expect(store.set(completeMagicLinkAtom, { token: 'magic' })).resolves.toEqual({ ok: true })

    expect(store.get(joinedOrgIdsAtom)).toEqual(['org-acme'])
    expect(store.get(bootstrapStatusAtom)).toBe('loading-org')
  })

  it("leaves the workspace alone when the same account's link joined nothing", async () => {
    completeMagicLink.mockResolvedValue({
      token: jwtFor('cust-1', 9e9 + 1),
      refreshToken: 'refresh-token',
      joinedOrgIds: [],
    })
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(bootstrapStatusAtom, 'ready')

    await store.set(completeMagicLinkAtom, { token: 'magic' })

    expect(store.get(bootstrapStatusAtom)).toBe('ready')
  })

  it('restarts the workspace when the link signs in another account', async () => {
    completeMagicLink.mockResolvedValue({ token: jwtFor('cust-2'), refreshToken: 'refresh-token', joinedOrgIds: [] })
    const store = createStore()
    store.set(jwtAtom, jwtFor('cust-1'))
    store.set(bootstrapStatusAtom, 'ready')

    await store.set(completeMagicLinkAtom, { token: 'magic' })

    expect(store.get(bootstrapStatusAtom)).toBe('idle')
  })

  // The server leaves the link unused, so the page can pass an invite's token on to SSO.
  it('hands back an SSO refusal', async () => {
    completeMagicLink.mockRejectedValue(ssoRefused(create(SSORequiredSchema, { domain: 'acme.com', invite: true })))

    await expect(createStore().set(completeMagicLinkAtom, { token: 'magic' })).resolves.toMatchObject({
      ok: false,
      ssoRequired: { domain: 'acme.com', invite: true },
    })
  })
})

describe('the sign-in form atoms', () => {
  const DOWN = "The server isn't available right now. Try again in a few minutes."
  const detail = create(SSORequiredSchema, { domain: 'acme.com' })

  const password = { email: 'bob@acme.com', password: 'correct-horse', turnstileToken: 'turnstile-token' }
  const link = { email: 'bob@acme.com', turnstileToken: 'turnstile-token' }

  it('hands back an SSO refusal for a password', async () => {
    signInWithEmail.mockRejectedValue(ssoRefused(detail))

    await expect(createStore().set(signInAtom, password)).resolves.toMatchObject({
      ok: false,
      ssoRequired: { domain: 'acme.com' },
    })
  })

  it('hands back an SSO refusal for an email link', async () => {
    requestMagicLink.mockRejectedValue(ssoRefused(detail))

    await expect(createStore().set(requestMagicLinkAtom, link)).resolves.toMatchObject({
      ok: false,
      ssoRequired: { domain: 'acme.com' },
    })
  })

  it('sends the Turnstile token with both', async () => {
    signInWithEmail.mockResolvedValue({ token: 'access-token', refreshToken: 'refresh-token' })
    requestMagicLink.mockResolvedValue({})
    const store = createStore()

    await store.set(signInAtom, password)
    await store.set(requestMagicLinkAtom, link)

    expect(signInWithEmail).toHaveBeenCalledWith(password)
    expect(requestMagicLink).toHaveBeenCalledWith(link)
  })

  it.each([
    ['refused', Code.PermissionDenied, 'failed', 'Verification failed. Try again.'],
    [
      'unavailable',
      Code.Unavailable,
      'unavailable',
      'Verification is unavailable right now. Try again in a few minutes.',
    ],
  ])('says when Turnstile verification was %s', async (_kind, code, turnstile, error) => {
    // As the server sends it: every refusal carries an ErrorInfo.
    const refused = new ConnectError('verification failed, try again', code)
    refused.details.push({ type: 'google.rpc.ErrorInfo', value: new Uint8Array() })
    signInWithEmail.mockRejectedValue(refused)
    requestMagicLink.mockRejectedValue(refused)
    const store = createStore()

    await expect(store.set(signInAtom, password)).resolves.toEqual({ ok: false, error, turnstile })
    await expect(store.set(requestMagicLinkAtom, link)).resolves.toEqual({ ok: false, error, turnstile })
  })

  it('says a refused password may belong to an account without one', async () => {
    const refused = new ConnectError('invalid credentials', Code.Unauthenticated)
    const errorInfo = new BinaryWriter().tag(1, WireType.LengthDelimited).string('INVALID_CREDENTIALS').finish()
    refused.details.push({ type: 'google.rpc.ErrorInfo', value: errorInfo })
    signInWithEmail.mockRejectedValue(refused)

    await expect(createStore().set(signInAtom, password)).resolves.toEqual({
      ok: false,
      error: "That email and password don't match. New to Pug, or never set a password? Use an email link instead.",
    })
  })

  it.each([
    ['403', Code.PermissionDenied, 'Sign in failed', 'Could not send the sign-in link'],
    ['503', Code.Unavailable, DOWN, DOWN],
  ])("doesn't blame Turnstile for a proxy's bare %s", async (status, code, signInError, linkError) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const bare = new ConnectError(`HTTP ${status}`, code)
    signInWithEmail.mockRejectedValue(bare)
    requestMagicLink.mockRejectedValue(bare)
    const store = createStore()

    await expect(store.set(signInAtom, password)).resolves.toEqual({ ok: false, error: signInError })
    await expect(store.set(requestMagicLinkAtom, link)).resolves.toEqual({ ok: false, error: linkError })
  })

  it("says a server fault in the app's words, and logs it", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fault = new ConnectError('internal error', Code.Internal)
    signInWithEmail.mockRejectedValue(fault)
    requestMagicLink.mockRejectedValue(fault)
    completeMagicLink.mockRejectedValue(fault)
    const store = createStore()

    await expect(store.set(signInAtom, password)).resolves.toEqual({ ok: false, error: 'Sign in failed' })
    await expect(store.set(requestMagicLinkAtom, link)).resolves.toEqual({
      ok: false,
      error: 'Could not send the sign-in link',
    })
    await expect(store.set(completeMagicLinkAtom, { token: 'link-token' })).resolves.toEqual({
      ok: false,
      error: 'Could not sign you in.',
    })
    expect(logged).toHaveBeenCalledTimes(3)
  })
})

describe('discoverSignInAtom', () => {
  it('answers null from a server without discovery, so sign-in sends the link', async () => {
    discoverSignIn.mockRejectedValue(new ConnectError('not implemented', Code.Unimplemented))

    await expect(createStore().set(discoverSignInAtom, { email: 'bob@acme.com' })).resolves.toBeNull()
  })

  it("fails on any other error rather than skip the domain's SSO", async () => {
    discoverSignIn.mockRejectedValue(new ConnectError('internal error', Code.Internal))

    await expect(createStore().set(discoverSignInAtom, { email: 'bob@acme.com' })).rejects.toThrow('internal error')
  })
})

describe('signOutAtom', () => {
  it('drops an SSO block, so the next sign-in starts at the form', async () => {
    const store = createStore()
    store.set(ssoBlockAtom, { detail: create(SSORequiredSchema, { domain: 'acme.com' }), sessionEnded: true })

    await store.set(signOutAtom)

    expect(store.get(ssoBlockAtom)).toBeNull()
  })
})

describe('saved accounts', () => {
  const token = jwtFor('cust-1')
  const recorded = () => JSON.parse(localStorage.getItem('pug:session-sign-in') ?? 'null')
  const saved = () => JSON.parse(localStorage.getItem('pug:saved-accounts') ?? 'null')
  const signInWithPassword = (store = createStore()) => {
    signInWithEmail.mockResolvedValue({ token, refreshToken: 'refresh' })
    return store.set(signInAtom, { email: 'ana@acme.com', password: 'secret1', turnstileToken: '' })
  }

  // Back to the hoisted answer, after a test that changed it.
  beforeEach(() => getMe.mockReset())

  it.each([
    ['a password', () => signInWithPassword(), { method: 'password' }],
    [
      'an email link',
      () => {
        completeMagicLink.mockResolvedValue({ token, refreshToken: 'refresh', joinedOrgIds: [] })
        return createStore().set(completeMagicLinkAtom, { token: 'link' })
      },
      { method: 'magic_link' },
    ],
    [
      'an invite link',
      () => {
        completeMagicLink.mockResolvedValue({ token, refreshToken: 'refresh', joinedOrgIds: ['org-1'] })
        return createStore().set(completeMagicLinkAtom, { token: 'link' })
      },
      { method: 'magic_link', invite: true },
    ],
    [
      'a provider',
      () => {
        completeOIDCSignIn.mockResolvedValue({ token, refreshToken: 'refresh', joinedOrgIds: [] })
        return createStore().set(completeOIDCAtom, { provider, ...authorization })
      },
      { method: 'oidc', providerId: 'company_sso' },
    ],
    [
      'an SSO connection',
      () => {
        completeOIDCSignIn.mockResolvedValue({ token, refreshToken: 'refresh', joinedOrgIds: [] })
        return createStore().set(completeOIDCAtom, { provider: connection, ...authorization })
      },
      { method: 'oidc', connectionId: 'd3uqa6s1m7j9b2c4e5f0' },
    ],
  ])('records how %s sign-in was made, and asks for the account', async (_kind, signIn, expected) => {
    await expect(signIn()).resolves.toEqual({ ok: true })
    expect(recorded()).toEqual({ customerId: 'cust-1', ...expected, at: expect.any(Number) })
    expect(getMe).toHaveBeenCalledTimes(1)
  })

  it('saves the account once GetMe answers', async () => {
    await signInWithPassword()
    await vi.waitFor(() =>
      expect(saved()).toEqual([
        { customerId: 'cust-1', email: 'ana@acme.com', method: 'password', usedAt: recorded().at },
      ]),
    )
  })

  it('saves the account on a later GetMe when the first one fails', async () => {
    getMe.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
    const store = createStore()
    await signInWithPassword(store)
    await vi.waitFor(() => expect(store.get(meStatusAtom)).toBe('error'))
    expect(saved()).toBeNull()
    await store.set(fetchMeAtom)
    expect(saved()).toEqual([expect.objectContaining({ customerId: 'cust-1', email: 'ana@acme.com' })])
  })

  it('asks for the account once however many screens want it', async () => {
    const store = createStore()
    store.set(jwtAtom, token)
    await Promise.all([store.set(fetchMeAtom), store.set(fetchMeAtom)])
    expect(getMe).toHaveBeenCalledTimes(1)
    await store.set(fetchMeAtom)
    expect(getMe).toHaveBeenCalledTimes(2)
  })

  it('saves nothing for a GetMe about another customer', async () => {
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'cust-1', method: 'password', at: 1 })
    store.set(jwtAtom, jwtFor('cust-2'))
    getMe.mockResolvedValue({ customerId: 'cust-2', email: 'bo@acme.com', emailVerified: true })
    await store.set(fetchMeAtom)
    expect(saved()).toBeNull()
  })

  it('never records the demo, and drops an earlier record', async () => {
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'cust-0', method: 'password', at: 1 })
    demoSignIn.mockResolvedValue({ token: jwtFor('demo-viewer'), refreshToken: 'refresh' })
    await store.set(demoSignInAtom)
    expect(recorded()).toBeNull()
    expect(getMe).not.toHaveBeenCalled()
  })

  it('drops the record at sign-out and keeps the saved account', async () => {
    const row = { customerId: 'cust-1', email: 'ana@acme.com', method: 'password', usedAt: 1 }
    localStorage.setItem('pug:saved-accounts', JSON.stringify([row]))
    const store = createStore()
    store.set(sessionSignInAtom, { customerId: 'cust-1', method: 'password', at: 1 })
    await store.set(signOutAtom)
    expect(recorded()).toBeNull()
    expect(saved()).toEqual([row])
  })

  it('drops the record when a refresh is refused', () => {
    getDefaultStore().set(sessionSignInAtom, { customerId: 'cust-1', method: 'password', at: 1 })
    clearSession()
    expect(recorded()).toBeNull()
  })

  it('signs in when storage refuses the saved-account writes', async () => {
    const setItem = localStorage.setItem.bind(localStorage)
    const refusal = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === 'pug:session-sign-in' || key === 'pug:saved-accounts') {
        throw new DOMException('full', 'QuotaExceededError')
      }
      setItem(key, value)
    })
    onTestFinished(() => refusal.mockRestore())
    const store = createStore()
    await expect(signInWithPassword(store)).resolves.toEqual({ ok: true })
    expect(store.get(jwtAtom)).toBe(token)
    await vi.waitFor(() => expect(store.get(meStatusAtom)).toBe('ready'))
  })
})
