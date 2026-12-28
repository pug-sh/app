import { fromJsonString, toJsonString } from '@bufbuild/protobuf'
import { t } from '@lingui/core/macro'
import { OidcClient, UserManager, type UserManagerSettings, WebStorageStateStore } from 'oidc-client-ts'
import { type AuthProviderConfig, AuthProviderConfigSchema } from '@/api/genproto/public/auth/v1/auth_pb'

const callbackPath = '/oauth/callback'
const consentPath = '/oauth/authorize'
const pendingProviderKey = 'pug.oidc.pending-provider'
const pendingConnectionKey = 'pug.oidc.pending-connection'
const pendingInviteKey = 'pug.oidc.pending-invite'
const pendingReturnKey = 'pug.oidc.pending-return'
const RETURN_MAX_AGE_MS = 10 * 60_000

// Keyed on the issuer, not the id: the id is operator-chosen and can be anything.
export const isGoogleProvider = (provider: AuthProviderConfig) =>
  provider.issuerUrl.startsWith('https://accounts.google.com')

// A connection's id is unset; the prefix keeps its key apart from provider ids.
export const providerKey = (provider: AuthProviderConfig) =>
  provider.connectionId ? `connection:${provider.connectionId}` : provider.id

// Its own path per connection, so a code landing on another provider's path is caught as an OAuth mix-up.
export const connectionRedirectURI = (connectionId: string) =>
  `${window.location.origin}${callbackPath}/${connectionId}`

const redirectURIFor = (provider: AuthProviderConfig) => {
  if (provider.connectionId) return connectionRedirectURI(provider.connectionId)
  return `${window.location.origin}${callbackPath}`
}

// loginHint and domain only steer the provider's account picker; the server checks the token.
// inviteToken rides this one attempt, so a later sign-in in the tab can't carry an old invite.
export type OIDCSignInOptions = { loginHint?: string; domain?: string; inviteToken?: string }

// Annotated: without a target type the object literal gets no excess-property check, so a typo in
// any optional key silently falls back to the library default (scope → "openid", store → local).
const settingsFor = (provider: AuthProviderConfig): UserManagerSettings => ({
  authority: provider.issuerUrl,
  client_id: provider.clientId,
  redirect_uri: redirectURIFor(provider),
  response_type: 'code',
  scope: provider.scopes.join(' '),
  loadUserInfo: false,
  automaticSilentRenew: false,
  requestTimeoutInSeconds: 10,
  stateStore: new WebStorageStateStore({ store: window.sessionStorage, prefix: 'pug.oidc.state.' }),
})

const managerFor = (provider: AuthProviderConfig) => new UserManager(settingsFor(provider))
const clientFor = (provider: AuthProviderConfig) => new OidcClient(settingsFor(provider))

export class UnsafeProviderError extends Error {}

// What a sign-in control says when startOIDCSignIn throws.
export const oidcStartError = ({ displayName }: AuthProviderConfig, error: unknown) => {
  if (error instanceof UnsafeProviderError) {
    return t`${displayName} isn't set up correctly, so sign-in can't start. Ask your administrator.`
  }
  return t`${displayName} sign-in could not be started. Try again.`
}

// The issuer's host controls this URL, and a javascript: one would run here. Read through the
// manager's cache, so signinRedirect navigates to exactly the value checked.
const assertSafeAuthorizationEndpoint = async (manager: UserManager) => {
  const endpoint = await manager.metadataService.getAuthorizationEndpoint()
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
    throw new UnsafeProviderError(`The identity provider advertised an unreadable authorization endpoint: ${endpoint}`)
  }
  const localhost = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && localhost)
  if (!secure) {
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
    throw new UnsafeProviderError(`The identity provider advertised a non-https authorization endpoint: ${endpoint}`)
  }
}

// The consent page signs in where it stands, so the callback returns to it. The SSO screen on the
// callback can start a second sign-in, which keeps the first one's return.
const rememberReturn = () => {
  const { pathname, search } = window.location
  if (pathname === consentPath) {
    sessionStorage.setItem(pendingReturnKey, JSON.stringify({ path: `${pathname}${search}`, savedAt: Date.now() }))
  } else if (pathname !== callbackPath && !pathname.startsWith(`${callbackPath}/`)) {
    sessionStorage.removeItem(pendingReturnKey)
  }
}

export const startOIDCSignIn = async (
  provider: AuthProviderConfig,
  { loginHint, domain, inviteToken }: OIDCSignInOptions = {},
) => {
  rememberReturn()
  // GetAuthConfig doesn't list connections, so the callback can only read one's config from here.
  if (provider.connectionId) {
    sessionStorage.setItem(pendingConnectionKey, toJsonString(AuthProviderConfigSchema, provider))
    sessionStorage.removeItem(pendingProviderKey)
  } else {
    sessionStorage.setItem(pendingProviderKey, provider.id)
    sessionStorage.removeItem(pendingConnectionKey)
  }
  if (inviteToken) sessionStorage.setItem(pendingInviteKey, inviteToken)
  else sessionStorage.removeItem(pendingInviteKey)
  try {
    const manager = managerFor(provider)
    await manager.clearStaleState()
    await assertSafeAuthorizationEndpoint(manager)
    await manager.signinRedirect({
      nonce: crypto.randomUUID(),
      login_hint: loginHint,
      // Google's hosted-domain hint.
      extraQueryParams: domain && isGoogleProvider(provider) ? { hd: domain } : undefined,
    })
  } catch (error) {
    clearPendingOIDCProvider()
    throw error
  }
}

export const pendingOIDCProviderID = () => sessionStorage.getItem(pendingProviderKey) ?? ''

export const pendingOIDCConnection = () => {
  const stored = sessionStorage.getItem(pendingConnectionKey)
  if (!stored) return null
  try {
    return fromJsonString(AuthProviderConfigSchema, stored)
  } catch (error) {
    console.error('Discarding an unreadable pending SSO connection', error)
    return null
  }
}

// Read it before completeOIDCRedirect, which clears it along with the provider.
export const pendingOIDCInviteToken = () => sessionStorage.getItem(pendingInviteKey) ?? ''

export const clearPendingOIDCProvider = () => {
  sessionStorage.removeItem(pendingProviderKey)
  sessionStorage.removeItem(pendingConnectionKey)
  sessionStorage.removeItem(pendingInviteKey)
}

export const pendingOIDCReturn = () => {
  const stored = sessionStorage.getItem(pendingReturnKey)
  if (!stored) return null
  try {
    const { path, savedAt } = JSON.parse(stored)
    const age = Date.now() - savedAt
    if (typeof path === 'string' && path.startsWith(`${consentPath}?`) && age >= 0 && age < RETURN_MAX_AGE_MS) {
      return path
    }
  } catch (error) {
    console.error('Discarding an unreadable sign-in return', error)
  }
  return null
}

export const clearPendingOIDCReturn = () => sessionStorage.removeItem(pendingReturnKey)

export const completeOIDCRedirect = async (provider: AuthProviderConfig) => {
  const expectedRedirectURI = redirectURIFor(provider)
  try {
    const { state, response } = await clientFor(provider).readSigninResponseState(window.location.href, true)
    // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
    if (response.error) throw new Error('The identity provider rejected the sign-in request')
    if (!response.code || !state.code_verifier || !state.nonce) {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      throw new Error('OIDC response did not include the required authorization values')
    }
    // The library reads only the query, so the path the code landed on is checked here.
    const landedOn = `${window.location.origin}${window.location.pathname}`
    if (
      state.authority !== provider.issuerUrl ||
      state.client_id !== provider.clientId ||
      state.redirect_uri !== expectedRedirectURI ||
      landedOn !== expectedRedirectURI
    ) {
      // oxlint-disable-next-line lingui/no-unlocalized-strings -- an error only we see
      throw new Error('OIDC response did not match the original sign-in request')
    }
    return {
      code: response.code,
      codeVerifier: state.code_verifier,
      redirectURI: state.redirect_uri,
      nonce: state.nonce,
    }
  } finally {
    clearPendingOIDCProvider()
  }
}
