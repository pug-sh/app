import { Code, ConnectError } from '@connectrpc/connect'
import { t } from '@lingui/core/macro'
import { atom, type Getter, type Setter } from 'jotai'
import { toast } from 'sonner'
import { trackEvent } from '@/analytics/pug'
import { reportError } from '@/analytics/sentry'
import type { GetMeResponse } from '@/api/genproto/dashboard/customers/v1/customers_pb'
import type { AuthProviderConfig, SSORequired } from '@/api/genproto/public/auth/v1/auth_pb'
import { authRPCAtom, customersRPCAtom } from '@/api/rpc'
import { resetBillingAtom } from '@/data/billing.atoms'
import { openJoinedOrgsAtom, resetWorkspaceAtom } from '@/data/workspace.atoms'
import { affiliateReferral } from '@/lib/affiliate'
import { errorReason, rpcErrorMessage } from '@/lib/rpc-error'
import { browserTimezone } from '@/lib/timezone'
import { isDemoEnabled, isDemoSessionAtom } from './demo'
import { customerIdAtom, jwtAtom, refreshTokenAtom } from './jwt.atoms'
import { mapOAuthConnectError } from './oauth'
import { forgetRequestedLink, rememberRequestedLink } from './requested-link'
import { rememberSignedInAccountAtom, sessionSignInAtom } from './saved-accounts'
import { ssoBlockAtom, ssoRequiredOf } from './sso-required'

// Result shape shared by every auth write atom: `error` is present iff the call failed.
// ssoRequired: refused because the account must sign in through SSO; show its providers, not error.
export type AuthResult =
  { ok: true } | { ok: false; error: string; ssoRequired?: SSORequired; turnstile?: 'failed' | 'unavailable' }

const ssoRefusal = (error: unknown): AuthResult | undefined => {
  const ssoRequired = ssoRequiredOf(error)
  if (!ssoRequired) return
  const { domain } = ssoRequired
  return { ok: false, error: t`${domain} accounts sign in through SSO.`, ssoRequired }
}

// On the two email sign-ins only the Turnstile check answers either code, but a proxy's bare 403/5xx
// maps to them too. The server's own refusal always carries a detail; a status-derived one never does.
const turnstileRefusal = (error: unknown): AuthResult | undefined => {
  if (!(error instanceof ConnectError) || error.details.length === 0) return
  if (error.code === Code.PermissionDenied) {
    return { ok: false, error: t`Verification failed. Try again.`, turnstile: 'failed' }
  }
  if (error.code === Code.Unavailable) {
    return {
      ok: false,
      error: t`Verification is unavailable right now. Try again in a few minutes.`,
      turnstile: 'unavailable',
    }
  }
}

// A ConnectError's own fields survive console serialization; the whole error doesn't.
const connectDetail = (err: unknown) => (err instanceof ConnectError ? { code: err.code, message: err.message } : err)

const loadAuthConfig = async (get: Getter) => {
  try {
    return await get(authRPCAtom).getAuthConfig({})
  } catch (error) {
    // Swallowed so a failed config fetch can't take password or magic-link sign-in down with it.
    console.error('Could not load the auth config', error)
    return null
  }
}

// Suspends the signed-out canvas briefly while the public config loads.
export const authConfigAtom = atom(loadAuthConfig)

// null rather than []: the OAuth callback tells a failed fetch apart from a provider that's gone.
export const authProvidersAtom = atom(async get => (await get(authConfigAtom))?.providers ?? null)

// A write atom, so a reload doesn't suspend the page.
export const reloadAuthConfigAtom = atom(null, loadAuthConfig)

// Build-time gate for the sign-in page's "Explore the live demo" link, not the in-app banner,
// which follows the active demo session (see isDemoSessionAtom).
export const demoEnabledAtom = atom(() => isDemoEnabled())

export const signInAtom = atom(
  null,
  async (
    get,
    set,
    { email, password, turnstileToken }: { email: string; password: string; turnstileToken: string },
  ): Promise<AuthResult> => {
    const authRPC = get(authRPCAtom)
    try {
      const resp = await authRPC.signInWithEmail({ email, password, turnstileToken })
      set(applySessionAtom, { token: resp.token, refreshToken: resp.refreshToken, source: { method: 'password' } })
      return { ok: true }
    } catch (error) {
      const refused = ssoRefusal(error) ?? turnstileRefusal(error)
      if (refused) return refused
      // The server gives one answer for a wrong password, an account without one, and no account at all.
      if (errorReason(error) === 'INVALID_CREDENTIALS') {
        return {
          ok: false,
          error: t`That email and password don't match. New to Pug, or never set a password? Use an email link instead.`,
        }
      }
      console.error('signIn failed', connectDetail(error))
      reportError(error)
      return { ok: false, error: rpcErrorMessage(error, t`Sign in failed`) }
    }
  },
)

export type Me = Pick<GetMeResponse, 'customerId' | 'email' | 'emailVerified' | 'analyticsOptedOut'>
type MeStatus = 'idle' | 'loading' | 'ready' | 'error'

// Current signed-in customer. email is NOT in the JWT, so it must come from GetMe. Keyed by customer
// (the projectsOrgIdAtom pattern) so a switch invalidates both without anyone remembering to; a
// teardown back to the *same* customer still needs the explicit clear.
const meResultAtom = atom<Me | null>(null)
const meStatusRawAtom = atom<MeStatus>('idle')
const meCustomerAtom = atom<string | undefined>(undefined)

const meIsCurrent = (get: Getter) => get(meCustomerAtom) === get(customerIdAtom)

export const meAtom = atom(get => (meIsCurrent(get) ? get(meResultAtom) : null))
export const meStatusAtom = atom(get => (meIsCurrent(get) ? get(meStatusRawAtom) : 'idle'))

const clearMe = (set: Setter) => {
  set(meResultAtom, null)
  set(meStatusRawAtom, 'idle')
  set(meCustomerAtom, undefined)
}

// Connect applies no deadline of its own, so without this a hung call parks the status on 'loading'
// for the life of the page. Surfaces as DeadlineExceeded through the catch below.
const GET_ME_DEADLINE_MS = 10_000

export const fetchMeAtom = atom(null, async (get, set) => {
  // Already on its way: the analytics and chat identities both ask in the commit that finds a session.
  if (get(meStatusAtom) === 'loading') return null
  const customerId = get(customerIdAtom)
  const customersRPC = get(customersRPCAtom)
  // Or the previous account's address stays readable under the new key while the request runs.
  if (get(meCustomerAtom) !== customerId) set(meResultAtom, null)
  set(meCustomerAtom, customerId)
  set(meStatusRawAtom, 'loading')
  // A response outlives its request: switch account mid-flight and committing it would key one
  // customer's email to another.
  const stale = () => get(customerIdAtom) !== customerId

  // Abandoning has to release the key, not just decline to write. 'loading' left standing under a
  // customer nobody is fetching for is invisible (the reads below mask it) right up until the
  // session returns to that customer, and then it unmasks as a state no one owns: too far along to
  // trigger a refetch, never far enough to open the identify gate. Only release what we still hold;
  // a newer call for another customer has its own 'loading' in there.
  const abandon = () => {
    if (get(meCustomerAtom) === customerId) clearMe(set)
    return null
  }

  try {
    const resp = await customersRPC.getMe({}, { timeoutMs: GET_ME_DEADLINE_MS })
    if (stale()) return abandon()
    const me: Me = {
      customerId: resp.customerId,
      email: resp.email,
      emailVerified: resp.emailVerified,
      analyticsOptedOut: resp.analyticsOptedOut,
    }
    set(meResultAtom, me)
    set(meStatusRawAtom, 'ready')
    set(rememberSignedInAccountAtom, me)
    return me
  } catch (err) {
    // Logged whatever the type, unlike the sign-in atoms above: both callers discard the return, so
    // a ConnectError (Unauthenticated from a transient refresh) would otherwise leave no trace.
    console.error('fetchMe failed', connectDetail(err))
    if (stale()) return abandon()
    // Result left as-is: a failed refresh of the same customer keeps the address it already had.
    set(meStatusRawAtom, 'error')
    return null
  }
})

// How the session was obtained, with what a saved account needs to repeat it. Threaded in rather than
// inferred so every path that mints a session has to say which it is: a new one is a type error until it
// answers.
export type SignInSource =
  | { method: 'password' }
  | { method: 'magic_link'; invite: boolean }
  | { method: 'oidc'; provider: AuthProviderConfig }
  | { method: 'demo' }

// The provider or connection an OIDC sign-in went through, and whether an email link came by invite.
const signInFields = (source: Exclude<SignInSource, { method: 'demo' }>) => {
  if (source.method === 'oidc') {
    const { connectionId, id } = source.provider
    return connectionId ? { method: source.method, connectionId } : { method: source.method, providerId: id }
  }
  if (source.method === 'magic_link' && source.invite) return { method: source.method, invite: true }
  return { method: source.method }
}

// Applies a freshly issued session token pair: password sign-in, magic link, OIDC, and the demo
// all funnel here. The token alone decides identity (the server ignores any caller session). Always
// clear the me state: email isn't in the JWT and must be refetched for the new identity.
//
// An account switch resets the workspace in this same pass: sign-in pages navigate into the app in the
// same tick, and a workspace left standing sends the new account to the old one's project.
//
// It also records how the session was made, for the saved account fetchMeAtom writes once GetMe answers, and
// asks for the account itself: the account menu isn't mounted on a phone, where the sidebar is a closed sheet,
// and the analytics identity sync doesn't ask when analytics is off.
const applySessionAtom = atom(
  null,
  (get, set, { token, refreshToken, source }: { token: string; refreshToken: string; source: SignInSource }) => {
    const prior = get(customerIdAtom)
    set(jwtAtom, token)
    set(refreshTokenAtom, refreshToken)
    const customerId = get(customerIdAtom)
    if (prior && prior !== customerId) set(resetWorkspaceAtom)
    clearMe(set)
    // The demo marker is derived from the method and written in the same pass as the token, so a
    // real login clears a prior demo's banner and a demo login sets it. Deriving it (rather than
    // clearing here and letting demoSignInAtom set it true afterwards) removes the window where a
    // demo JWT is live while this still reads false: analytics identity keys off this flag, and
    // identifying the shared demo account would fuse every demo visitor into one profile.
    set(isDemoSessionAtom, source.method === 'demo')
    trackEvent('signin', { method: source.method })

    // The demo's shared viewer is never saved, and a token naming no customer can't be matched to a GetMe.
    if (source.method === 'demo' || !customerId) {
      set(sessionSignInAtom, null)
      return
    }
    set(sessionSignInAtom, { customerId, ...signInFields(source), at: Date.now() })
    void set(fetchMeAtom)
  },
)

export const requestMagicLinkAtom = atom(
  null,
  async (get, _set, { email, turnstileToken }: { email: string; turnstileToken: string }): Promise<AuthResult> => {
    const authRPC = get(authRPCAtom)
    try {
      await authRPC.requestMagicLink({ email, turnstileToken })
      rememberRequestedLink(email)
      return { ok: true }
    } catch (error) {
      const refused = ssoRefusal(error) ?? turnstileRefusal(error)
      if (refused) return refused
      console.error('requestMagicLink failed', connectDetail(error))
      reportError(error)
      return { ok: false, error: rpcErrorMessage(error, t`Could not send the sign-in link`) }
    }
  },
)

// null from a server without discovery, and sign-in then sends the email link.
export const discoverSignInAtom = atom(null, async (get, _set, { email }: { email: string }) => {
  try {
    return await get(authRPCAtom).discoverSignIn({ email })
  } catch (error) {
    if (error instanceof ConnectError && error.code === Code.Unimplemented) return null
    throw error
  }
})

export const invalidLinkError = () => t`This link is invalid or has expired. Request a new one.`

// Magic-link sign-in or sign-up; applySessionAtom handles the session.
export const completeMagicLinkAtom = atom(null, async (get, set, { token }: { token: string }): Promise<AuthResult> => {
  const authRPC = get(authRPCAtom)
  try {
    // Seed the auto-created default project's reporting zone from the browser.
    // Malformed/empty values are coerced to UTC server-side; correct later in settings.
    const resp = await authRPC.completeMagicLink({
      token,
      timezone: browserTimezone(),
      affiliateReferral: affiliateReferral(),
    })
    forgetRequestedLink()
    const source = { method: 'magic_link', invite: resp.joinedOrgIds.length > 0 } as const
    set(applySessionAtom, { token: resp.token, refreshToken: resp.refreshToken, source })
    set(openJoinedOrgsAtom, resp.joinedOrgIds)
    return { ok: true }
  } catch (error) {
    const refused = ssoRefusal(error)
    if (refused) return refused
    if (error instanceof ConnectError && error.code === Code.InvalidArgument) {
      return { ok: false, error: invalidLinkError() }
    }
    console.error('completeMagicLink failed', connectDetail(error))
    reportError(error)
    return { ok: false, error: rpcErrorMessage(error, t`Could not sign you in.`) }
  }
})

export const completeOIDCAtom = atom(
  null,
  async (
    get,
    set,
    {
      provider,
      code,
      codeVerifier,
      redirectURI,
      nonce,
      inviteToken = '',
    }: {
      provider: AuthProviderConfig
      code: string
      codeVerifier: string
      redirectURI: string
      nonce: string
      inviteToken?: string
    },
  ): Promise<AuthResult> => {
    const authRPC = get(authRPCAtom)
    const { displayName } = provider
    try {
      // timezone seeds the auto-created project's reporting zone (parity with completeMagicLink).
      const resp = await authRPC.completeOIDCSignIn({
        // Exactly one of the two must be set, and under explicit presence '' counts as set.
        ...(provider.connectionId ? { connectionId: provider.connectionId } : { providerId: provider.id }),
        code,
        codeVerifier,
        redirectUri: redirectURI,
        nonce,
        timezone: browserTimezone(),
        inviteToken,
        affiliateReferral: affiliateReferral(),
      })
      set(applySessionAtom, {
        token: resp.token,
        refreshToken: resp.refreshToken,
        source: { method: 'oidc', provider },
      })
      set(openJoinedOrgsAtom, resp.joinedOrgIds)
      return { ok: true }
    } catch (error) {
      const refused = ssoRefusal(error)
      if (refused) return refused
      if (error instanceof ConnectError && error.code === Code.PermissionDenied) {
        // With an invite, a connection's refusal reads the same: the invite's address is on its domain.
        if (inviteToken) {
          return {
            ok: false,
            error: t`This invite was sent to another email address. Open it again and sign in with that account.`,
          }
        }
        if (provider.connectionId) {
          return {
            ok: false,
            error: t`${displayName} can't sign in that account to Pug. Use an account on your organization's domain.`,
          }
        }
      }
      const unavailableOrInvalid =
        error instanceof ConnectError && (error.code === Code.Unavailable || error.code === Code.InvalidArgument)
      if (provider.connectionId && unavailableOrInvalid) {
        // Usually the connection's setup, such as its secret or the email claim, which only an admin can fix.
        console.error('SSO connection sign-in failed', connectDetail(error))
        return {
          ok: false,
          error: t`${displayName} couldn't sign you in. If it keeps happening, ask your administrator to check the connection.`,
        }
      }
      return { ok: false, error: mapOAuthConnectError(error, displayName) }
    }
  },
)

// Credential-less sign-in for the public read-only demo viewer (snoop@pug.sh). The minted token is
// an ordinary viewer JWT (the role is never in the JWT, by design); viewer mode follows from the
// account's ORG_ROLE_VIEWER membership, which WorkspaceBootstrap loads into activeOrgAtom and
// currentRoleAtom reads, flipping useCan() read-only. We deliberately ignore the response's
// projectId rather than pinning it as x-project-id: it is the oldest project of the demo's org,
// which is WorkspaceBootstrap's default pick as well (projects[0], in the server's order). The org
// has a second one while the server builds a new demo: the younger of the two until it is finished,
// the older one from then on.
export const demoSignInAtom = atom(null, async (get, set): Promise<AuthResult> => {
  const authRPC = get(authRPCAtom)
  try {
    const resp = await authRPC.demoSignIn({})
    // method: 'demo' is what sets isDemoSessionAtom (see applySessionAtom).
    set(applySessionAtom, { token: resp.token, refreshToken: resp.refreshToken, source: { method: 'demo' } })
    return { ok: true }
  } catch (error) {
    // Unavailable is the server's demo switch (PUG_DEMO_ENABLED off, or no demo account), but a proxy's 502/503
    // arrives as that code too, so every failure is logged.
    console.error('demoSignIn failed', connectDetail(error))
    reportError(error)
    if (error instanceof ConnectError && error.code === Code.Unavailable) {
      return { ok: false, error: t`The live demo isn't available right now.` }
    }
    return { ok: false, error: t`Could not start the demo. Please try again.` }
  }
})

// Authenticated whenever a refresh token is present. The access JWT is short-lived
// (24h) and the transport silently re-mints it, so access-token expiry must NOT gate
// the UI or active users would be bounced to sign-in daily. A failed refresh clears
// the refresh token (clearSession), flipping this to false.
export const isAuthenticatedAtom = atom(get => get(refreshTokenAtom) !== '')

export const signOutAtom = atom(null, async (get, set) => {
  // Ahead of the clear, and of the reset() the identity sync fires once the token is gone: track()
  // stamps the distinct ID at call time, so this is the last moment the event can be attributed to
  // the user who is leaving rather than to a fresh anonymous ID.
  trackEvent('signout')

  // Best-effort server-side revocation of the refresh token's family, so the
  // session can't be refreshed after logout. Clear locally regardless of outcome.
  const refreshToken = get(refreshTokenAtom)
  if (refreshToken) {
    try {
      await get(authRPCAtom).signOut({ refreshToken })
    } catch (err) {
      // Local sign-out still proceeds below, but a failed server revoke means the
      // refresh-token family may stay live; make that observable rather than
      // silently dropping it (matters most on a shared machine).
      console.error('signOut server revocation failed', err)
      if (err instanceof ConnectError && err.code !== Code.Unauthenticated) {
        toast.warning(t`Signed out on this device, but remote sessions may still be active.`)
      }
    }
  }
  set(jwtAtom, '')
  set(refreshTokenAtom, '')
  clearMe(set)
  set(isDemoSessionAtom, false)
  set(sessionSignInAtom, null)
  set(ssoBlockAtom, null)
  set(resetWorkspaceAtom)
  // Only matters when the next account lands on the SAME org: a shared workspace, which is exactly
  // when leaving the previous person's numbers on screen would be worst.
  set(resetBillingAtom)
})
